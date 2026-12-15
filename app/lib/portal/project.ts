import { query, queryOne } from "../db.ts";
import { clientPortalData } from "./queries.ts";
import { confirmed, digest, paymentRows } from "./policy.ts";
import { decryptSecret } from "../finance/crypto.ts";

export type Change = {
  id: string;
  title: string;
  price: string;
  status: string;
  version: string;
};
export type Entry = {
  id: string;
  body: string;
  kind: "progress" | "message" | "change" | "milestone";
  event_on: string | null;
  posted: string;
  client: boolean;
  change_id: string | null;
  change_version: string | null;
  decision: string | null;
  decided: string | null;
  price: string | null;
};
export async function changes(id: number) {
  const rows = await query<{
    id: string;
    title: string;
    price: string;
    status: string;
    stamp: string;
  }>(
    `SELECT id,title,price,status,updated_at::text stamp FROM project_change_order WHERE project_id=$1 ORDER BY id`,
    [id],
  );
  return rows.map((r) => ({
    ...r,
    version: digest(r.id, r.title, r.price, r.status, r.stamp),
  }));
}
export async function projectInfo(id: number) {
  const base = await clientPortalData(id);
  if (!base) return null;
  const [data, orders, entries, dates] = await Promise.all([
    queryOne<{
      division: string;
      synced: string | null;
      contract_version: string | null;
      drive_root: string | null;
      cabinet_cipher: string | null;
      customer: string | null;
      actual: string | null;
    }>(
      `SELECT p.division,p.qbo_customer_id actual, pub.contract_version,pub.drive_root,pub.cabinet_cipher,
       CASE WHEN nullif(trim(p.qbo_customer_id),'') IS NOT NULL AND NOT EXISTS (SELECT 1 FROM p5_project t WHERE t.qbo_customer_id=p.qbo_customer_id AND t.id<>p.id) THEN p.qbo_customer_id END customer,
       (SELECT max(finished_at)::text FROM qbo_sync_run sync WHERE sync.status=$2) synced
       FROM p5_project p LEFT JOIN portal_publication pub ON pub.project_id=p.id WHERE p.id=$1`,
      [id, "succeeded"],
    ),
    changes(id),
    query<Entry>(
      `SELECT id,body,kind,event_on::text,created_at::text posted,contact_id IS NOT NULL client,change_id,change_version,decision,decided_at::text decided,price FROM portal_entry WHERE project_id=$1 AND withdrawn_at IS NULL ORDER BY id DESC`,
      [id],
    ),
    query<{ date: string }>(
      `SELECT DISTINCT invoice_on::text date FROM project_milestone WHERE project_id=$1 AND origin='manual' AND invoice_on IS NOT NULL AND invoice_on>=current_date AND qbo_invoice_id IS NULL ORDER BY date`,
      [id],
    ),
  ]);
  if (!data) return null;
  const p = base.project;
  const version = digest(
    p.p5Id,
    data.actual,
    p.contractAmount,
    p.approvedChangeOrders,
    orders.filter((o) => o.status === "approved").map((o) => o.version),
  );
  const verified = confirmed(
    p.contractAmount,
    p.approvedChangeOrders,
    p.invoicedToDate,
    version === data.contract_version,
  );
  const fresh =
    !!data.synced && Date.now() - Date.parse(data.synced) < 36 * 3600000;
  const visible = entries.filter(
    (e) =>
      e.kind !== "change" ||
      !!e.decision ||
      orders.some(
        (o) =>
          o.id === e.change_id &&
          o.version === e.change_version &&
          o.status === "pending",
      ),
  );
  return {
    ...base,
    ...data,
    orders,
    version,
    verified,
    fresh,
    entries: visible,
    dates,
  };
}
export async function contactSource(id: number) {
  const rows = await query<{
    folder: string | null;
    scope_email: string | null;
    name: string;
    crm: string | null;
    email: string | null;
    phone: string | null;
    qb_email: string | null;
  }>(
    `
  SELECT d.folder_id folder,s.client_email scope_email,concat_ws(' ',s.client_first_name,s.client_last_name) name,
    s.hubspot_contact_id crm,c.email,c.phone,coalesce(q.raw#>>'{PrimaryEmailAddr,Address}',parent.raw#>>'{PrimaryEmailAddr,Address}') qb_email
    FROM p5_project p
    LEFT JOIN scope_project s ON s.qbo_project_id=p.qbo_customer_id AND s.deleted_at IS NULL AND s.archived_at IS NULL
    LEFT JOIN scope_drive_folder d ON d.project_id=s.id
    LEFT JOIN contact c ON c.hubspot_contact_id=s.hubspot_contact_id
    LEFT JOIN qbo_customer q ON q.qbo_id=p.qbo_customer_id
    LEFT JOIN qbo_customer parent ON parent.qbo_id=q.parent_qbo_id
    WHERE p.id=$1 AND NULLIF(trim(p.qbo_customer_id),'') IS NOT NULL AND NOT EXISTS
    (SELECT 1 FROM p5_project t WHERE t.qbo_customer_id=p.qbo_customer_id AND t.id<>p.id) LIMIT 2`,
    [id],
  );
  if (rows.length !== 1) return null;
  const r = rows[0];
  const crm = await crmLookup(r.crm, r.scope_email || r.qb_email);
  const emails = new Set(
    [r.email, r.scope_email, r.qb_email, crm?.email]
      .map((e) => e?.trim().toLowerCase())
      .filter(Boolean),
  );
  return {
    name: r.name || [crm?.firstname, crm?.lastname].filter(Boolean).join(" "),
    email: emails.size === 1 ? [...emails][0] : null,
    conflict: emails.size > 1,
    folder: r.folder,
    crm: !!crm,
    phone: crm?.phone || r.phone,
  };
}
export async function allocations(
  customer: string | null,
  invoices: { ref: string; number: string }[],
) {
  if (!customer || !invoices.length) return [];
  const allowed = new Set(invoices.map((i) => i.ref));
  const rows = await query<{ date: string; lines: unknown; ref: string }>(
    `SELECT qbo_id ref,txn_date::text date,raw->'Line' lines FROM qbo_txn WHERE txn_type='Payment' AND customer_qbo_id=$1 AND txn_date IS NOT NULL ORDER BY txn_date DESC`,
    [customer],
  );
  return rows.flatMap((row) =>
    paymentRows(row.lines, allowed).map((line, index) => ({
      key: digest(customer, row.ref, line.invoice, line.amount, index),
      date: row.date,
      number: invoices.find((i) => i.ref === line.invoice)!.number,
      amount: line.amount,
    })),
  );
}
export type Cabinet = {
  stage: string | null;
  rows: { category: string; value: string; status: string }[];
  install: string | null;
  delivery: string | null;
};
export async function cabinet(
  p5: string,
  cipher: string,
): Promise<Cabinet | null> {
  try {
    const res = await fetch("https://boisecabinet.co/api/p5-project", {
      method: "POST",
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(5000),
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer " + decryptSecret(cipher),
      },
      body: JSON.stringify({ p5 }),
    });
    if (!res.ok) return null;
    const data = await res.json();
    if (
      data.p5 !== p5 ||
      !Array.isArray(data.rows) ||
      !data.rows.every(
        (r: Cabinet["rows"][number]) =>
          typeof r.category === "string" && typeof r.value === "string",
      )
    )
      return null;
    return data;
  } catch {
    return null;
  }
}

// Staff suggestion only. A CRM match cannot add or edit a portal assignment.
async function crmLookup(id: string | null, email: string | null) {
  const token = process.env.HUBSPOT_TOKEN;
  if (!token || (!id && !email)) return null;
  try {
    const path =
      "https://api.hubapi.com/crm/v3/objects/contacts/" +
      encodeURIComponent(id || email!) +
      "?properties=email,firstname,lastname,phone" +
      (id ? "" : "&idProperty=email");
    const res = await fetch(path, {
      headers: { Authorization: "Bearer " + token },
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(3500),
    });
    if (!res.ok) return null;
    const record = await res.json();
    if (
      record.archived ||
      !record.properties?.email ||
      (id && record.id !== id)
    )
      return null;
    return record.properties as {
      email: string;
      firstname?: string;
      lastname?: string;
      phone?: string;
    };
  } catch {
    return null;
  }
}
