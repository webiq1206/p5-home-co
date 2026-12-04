/**
 * QuickBooks for the scope platform. Server only.
 *
 * Built on the existing finance integration: the same OAuth connection
 * (app/lib/finance/qbo/oauth.ts), the same retrying client, and the same
 * idempotent write ledger (qbo_write_intent), so a double tap, a retry after
 * a timeout or two employees pressing Create at once still produce one
 * customer and one estimate. Webhooks already mirror every Estimate change
 * into qbo_txn; the platform reads status from there and refreshes on demand.
 */

import { query, queryOne } from "../db.ts";
import { qboQueryAll, qboRequest } from "../finance/qbo/client.ts";
import { customerPayload } from "../finance/qbo/map.ts";
import { isQboConfigured, isQboConnected } from "../finance/qbo/oauth.ts";
import { EVERY_RECORD, upsertCustomer, type QboRow } from "../finance/qbo/sync.ts";
import { qboWrite } from "../finance/qbo/write.ts";
import { DIVISIONS } from "./divisions.ts";
import { buildEstimatePayload, clientFieldsDiffer, compareEstimate, estimateStatus, qboAddress, type EstimatePayload } from "./estimate.ts";
import type { ItemKey, PricingResult, ScopeDoc, ScopeSettings } from "./types.ts";
import {
  applyEstimateStatus,
  estimateByQboId,
  estimateStatusError,
  getProject,
  insertEstimate,
  latestEstimate,
  logEvent,
  markEstimateDeleted,
  markProjectDeleted,
  mirroredEstimate,
  recordRevision,
  setProjectState,
  type EstimateRow,
  type ProjectRow,
  type VersionRow,
} from "./store.ts";

export const P5_ITEMS: ItemKey[] = [
  "Direct Labor",
  "Subcontractor Work",
  "Project Materials",
  "Equipment and Rentals",
  "Permits and Fees",
  "Freight and Delivery",
  "Other Direct Cost",
  "Design and Preconstruction Services",
  "Handyman Service Work",
  "Cabinet Product",
  "Cabinet Installation",
  "Cabinet Freight and Delivery",
];

export const isSandbox = () => process.env.QBO_ENV === "sandbox";

export type QboState = {
  configured: boolean;
  connected: boolean;
  lastSuccess: Date | null;
  lastAttempt: Date | null;
  error: string | null;
};

export async function qboState(): Promise<QboState> {
  const configured = isQboConfigured();
  const connected = configured ? await isQboConnected().catch(() => false) : false;
  const health = await queryOne<{ last_success_at: Date | null; last_attempt_at: Date | null; last_error: string | null }>(
    `SELECT max(last_success_at) AS last_success_at, max(last_attempt_at) AS last_attempt_at,
            string_agg(last_error, '; ') FILTER (WHERE last_error IS NOT NULL) AS last_error
       FROM integration_health WHERE name IN ('quickbooks','quickbooks-webhooks')`,
  ).catch(() => null);
  return {
    configured,
    connected,
    lastSuccess: health?.last_success_at ?? null,
    lastAttempt: health?.last_attempt_at ?? null,
    error: health?.last_error ?? null,
  };
}

// ---------------------------------------------------------------------------
// Items and the setup check
// ---------------------------------------------------------------------------

export async function syncItems(): Promise<number> {
  const rows = await qboQueryAll<QboRow>("Item");
  for (const r of rows) {
    await query(
      `INSERT INTO qbo_item (qbo_id, name, fully_qualified_name, item_type, active, taxable, parent_qbo_id, raw, synced_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb, now())
       ON CONFLICT (qbo_id) DO UPDATE SET name = EXCLUDED.name, fully_qualified_name = EXCLUDED.fully_qualified_name,
         item_type = EXCLUDED.item_type, active = EXCLUDED.active, taxable = EXCLUDED.taxable,
         parent_qbo_id = EXCLUDED.parent_qbo_id, raw = EXCLUDED.raw, synced_at = now()`,
      [
        r.Id,
        String(r.Name ?? ""),
        typeof r.FullyQualifiedName === "string" ? r.FullyQualifiedName : null,
        typeof r.Type === "string" ? r.Type : null,
        r.Active !== false,
        typeof r.Taxable === "boolean" ? r.Taxable : null,
        (r.ParentRef as { value?: string } | undefined)?.value ?? null,
        JSON.stringify(r),
      ],
    );
  }
  return rows.length;
}

async function itemsFresh(): Promise<boolean> {
  const row = await queryOne<{ n: string; newest: Date | null }>("SELECT count(*) AS n, max(synced_at) AS newest FROM qbo_item");
  return Boolean(row && Number(row.n) > 0 && row.newest && Date.now() - new Date(row.newest).getTime() < 3_600_000);
}

export async function resolveItems(settings: ScopeSettings): Promise<{ ids: Partial<Record<ItemKey, string>>; missing: ItemKey[] }> {
  const rows = await query<{ qbo_id: string; name: string; active: boolean }>("SELECT qbo_id, name, active FROM qbo_item WHERE active");
  const byName = new Map(rows.map((r) => [r.name.trim().toLowerCase(), r.qbo_id]));
  const ids: Partial<Record<ItemKey, string>> = {};
  const missing: ItemKey[] = [];
  for (const item of P5_ITEMS) {
    const id = settings.itemOverrides[item] || byName.get(item.toLowerCase());
    if (id) ids[item] = id;
    else missing.push(item);
  }
  return { ids, missing };
}

export type SetupCheck = {
  state: QboState;
  itemCount: number;
  items: { item: ItemKey; qboId: string | null }[];
  divisionLikeNames: string[];
  divisionComparison: { code: string; name: string; inQuickBooks: string | null }[];
  checkedAt: string;
  error: string | null;
};

/**
 * What the connected QuickBooks company actually contains, compared with what
 * the platform needs. Run by an administrator from Pricing setup.
 */
export async function setupCheck(settings: ScopeSettings): Promise<SetupCheck> {
  const state = await qboState();
  let error: string | null = null;
  if (state.connected) {
    try {
      await syncItems();
    } catch (e) {
      error = (e as Error).message;
    }
  }
  const { ids } = await resolveItems(settings);
  const itemCount = Number((await queryOne<{ n: string }>("SELECT count(*) AS n FROM qbo_item"))?.n ?? 0);
  // Divisions could live as numbered items, categories or classes. Collect any
  // name that starts with a two-digit code so the owner can see what exists.
  const names = await query<{ name: string }>(
    `SELECT name FROM (
       SELECT coalesce(fully_qualified_name, name) AS name FROM qbo_item
       UNION SELECT name FROM qbo_class
     ) n WHERE name ~ '^[0-9]{2}([^0-9]|$)' ORDER BY name`,
  ).catch(() => [] as { name: string }[]);
  const divisionLikeNames = names.map((n) => n.name);
  return {
    state,
    itemCount,
    items: P5_ITEMS.map((item) => ({ item, qboId: ids[item] ?? null })),
    divisionLikeNames,
    divisionComparison: DIVISIONS.map((d) => ({
      ...d,
      inQuickBooks: divisionLikeNames.find((n) => n.startsWith(d.code)) ?? null,
    })),
    checkedAt: new Date().toISOString(),
    error,
  };
}

// ---------------------------------------------------------------------------
// Customers
// ---------------------------------------------------------------------------

export type CustomerCandidate = {
  qboId: string;
  displayName: string;
  email: string | null;
  phone: string | null;
  address: string | null;
  reasons: string[];
};

const digits = (s: string | null | undefined) => (s ?? "").replace(/\D/g, "").slice(-10);

async function refreshCustomersIfStale(): Promise<void> {
  const row = await queryOne<{ newest: Date | null }>("SELECT max(synced_at) AS newest FROM qbo_customer");
  if (row?.newest && Date.now() - new Date(row.newest).getTime() < 15 * 60_000) return;
  const rows = await qboQueryAll<QboRow>("Customer", EVERY_RECORD);
  for (const r of rows) await upsertCustomer(r);
}

/** Existing QuickBooks customers that may be this client. Never auto-links. */
export async function findCustomerCandidates(p: ProjectRow): Promise<CustomerCandidate[]> {
  if (await isQboConnected().catch(() => false)) await refreshCustomersIfStale().catch(() => undefined);
  const name = [p.client_first_name, p.client_last_name].filter(Boolean).join(" ").trim();
  const rows = await query<{ qbo_id: string; display_name: string; raw: Record<string, unknown> }>(
    `SELECT qbo_id, display_name, raw FROM qbo_customer
      WHERE active AND NOT is_project AND parent_qbo_id IS NULL
        AND (
          ($1 <> '' AND lower(raw->'PrimaryEmailAddr'->>'Address') = lower($1))
          OR ($2 <> '' AND right(regexp_replace(coalesce(raw->'PrimaryPhone'->>'FreeFormNumber',''), '[^0-9]', '', 'g'), 10) = $2)
          OR ($3 <> '' AND lower(display_name) = lower($3))
          OR ($4 <> '' AND lower(raw->>'FamilyName') = lower($4) AND lower(raw->>'GivenName') = lower($5))
          OR ($6 <> '' AND lower(raw->'BillAddr'->>'Line1') = lower($6))
        )
      LIMIT 10`,
    [p.client_email ?? "", digits(p.client_phone), name, p.client_last_name ?? "", p.client_first_name ?? "", (p.project_address ?? "").split(",")[0].trim()],
  ).catch(() => []);
  return rows.map((r) => {
    const raw = r.raw as { PrimaryEmailAddr?: { Address?: string }; PrimaryPhone?: { FreeFormNumber?: string }; BillAddr?: { Line1?: string; City?: string } };
    const email = raw.PrimaryEmailAddr?.Address ?? null;
    const phone = raw.PrimaryPhone?.FreeFormNumber ?? null;
    const reasons: string[] = [];
    if (email && p.client_email && email.toLowerCase() === p.client_email.toLowerCase()) reasons.push("same email");
    if (phone && digits(phone) === digits(p.client_phone) && digits(phone)) reasons.push("same phone");
    if (r.display_name.toLowerCase() === name.toLowerCase()) reasons.push("same name");
    if (raw.BillAddr?.Line1 && p.project_address?.toLowerCase().startsWith(raw.BillAddr.Line1.toLowerCase())) reasons.push("same address");
    return {
      qboId: r.qbo_id,
      displayName: r.display_name,
      email,
      phone,
      address: [raw.BillAddr?.Line1, raw.BillAddr?.City].filter(Boolean).join(", ") || null,
      reasons: reasons.length ? reasons : ["similar name"],
    };
  });
}

/**
 * QuickBooks requires a display name to be unique across customers, vendors
 * and employees, and only QuickBooks knows all three. On its duplicate-name
 * error (6240) the write is retried once with a distinguishing suffix.
 */
async function writeNamed(naturalKey: string, payload: Record<string, unknown>, suffix: string, userId: number | null) {
  try {
    return await qboWrite({ entity: "Customer", naturalKey, payload, requestedBy: userId });
  } catch (error) {
    if (!/Duplicate Name|6240/i.test((error as Error).message)) throw error;
    return qboWrite({ entity: "Customer", naturalKey, payload: { ...payload, DisplayName: `${String(payload.DisplayName).slice(0, 80)} (${suffix})` }, requestedBy: userId });
  }
}

/** A saved address as the customer fields QuickBooks keeps: street, city, state and ZIP apart. */
function addressInput(text: string | null | undefined) {
  if (!text?.trim()) return { line1: text ?? undefined };
  const a = qboAddress(text);
  return { line1: a.Line1, city: a.City, state: a.CountrySubDivisionCode, postalCode: a.PostalCode };
}

/** Link an existing customer, or create one. Idempotent per project. */
export async function ensureCustomer(
  p: ProjectRow,
  choice: { qboId: string } | { create: true },
  userId: number,
): Promise<{ qboId: string; name: string }> {
  if ("qboId" in choice) {
    const row = await queryOne<{ display_name: string }>("SELECT display_name FROM qbo_customer WHERE qbo_id = $1", [choice.qboId]);
    if (!row) throw new Error("That QuickBooks customer was not found. Refresh and try again.");
    await setProjectState(p.id, { qbo_customer_id: choice.qboId, qbo_customer_name: row.display_name });
    await logEvent(p.id, "qbo-customer-linked", { qboId: choice.qboId }, userId);
    return { qboId: choice.qboId, name: row.display_name };
  }
  const base = [p.client_first_name, p.client_last_name].filter(Boolean).join(" ").trim();
  if (!base) throw new Error("Enter the client's first and last name first.");
  // QuickBooks display names must be unique across customers, vendors and employees.
  const taken = await queryOne("SELECT 1 FROM qbo_customer WHERE lower(display_name) = lower($1)", [base]);
  const street = (p.project_address ?? "").split(",")[0].trim();
  const displayName = taken ? `${base} (${street || `P5 scope ${p.id}`})` : base;
  const payload = {
    ...customerPayload({
      displayName,
      email: p.client_email,
      phone: p.client_phone,
      billingAddress: addressInput(p.billing_address || p.project_address),
    }),
    GivenName: p.client_first_name ?? undefined,
    FamilyName: p.client_last_name ?? undefined,
    ...(p.project_address ? { ShipAddr: qboAddress(p.project_address) } : {}),
  };
  const result = await writeNamed(`scope-platform-customer:${p.id}`, payload, street || `P5 ${p.id}`, userId);
  const name = String(result.raw.DisplayName ?? displayName);
  await setProjectState(p.id, { qbo_customer_id: result.qboId, qbo_customer_name: name });
  await logEvent(p.id, "qbo-customer-created", { qboId: result.qboId, reused: result.reused }, userId);
  return { qboId: result.qboId, name };
}

/**
 * Find the QuickBooks customer for a project a website made, or create one,
 * with no person choosing. Only a match on email or phone links
 * automatically: a shared name or street is not enough to put one family's
 * estimate on another family's account. Used by every estimate that arrives
 * from a website (the guided estimator and site estimates), so they all link
 * a customer by the same rule.
 */
export async function linkOrCreateCustomer(projectId: number): Promise<{ qboId: string; name: string | null; how: "created" | "matched" | null }> {
  const project = await getProject(projectId);
  if (!project) throw new Error("The scope project for this estimate is missing.");
  // Already linked by an earlier pass: how it was linked is not known here.
  if (project.qbo_customer_id) return { qboId: project.qbo_customer_id, name: null, how: null };
  const candidates = await findCustomerCandidates(project);
  const match = candidates.find((c) => c.reasons.includes("same email")) ?? candidates.find((c) => c.reasons.includes("same phone"));
  // A customer submission has no employee behind it; the actor columns are nullable.
  const linked = await ensureCustomer(project, match ? { qboId: match.qboId } : { create: true }, null as unknown as number);
  return { qboId: linked.qboId, name: linked.name || null, how: match ? "matched" : "created" };
}

// ---------------------------------------------------------------------------
// Estimates
// ---------------------------------------------------------------------------

export function privateNote(p: ProjectRow, v: VersionRow): string {
  return `Created by the P5 scope platform. Project ${p.id}, scope version ${v.version_no}. Internal costs and margins are kept in the platform, not on this estimate.`;
}

export async function buildPayloadFor(
  p: ProjectRow,
  v: VersionRow,
  pricing: PricingResult,
  doc: ScopeDoc,
  settings: ScopeSettings,
): Promise<{ payload: EstimatePayload | null; missingItems: ItemKey[] }> {
  if (!(await itemsFresh())) await syncItems().catch(() => undefined);
  const { ids, missing } = await resolveItems(settings);
  const needed = [...new Set(pricing.lines.filter((l) => !l.optional).map((l) => l.item))];
  const missingItems = needed.filter((i) => missing.includes(i));
  if (missingItems.length || !p.qbo_customer_id) return { payload: null, missingItems };
  return {
    payload: buildEstimatePayload({
      // Under the QuickBooks project when one is already linked, so project
      // reporting includes it; otherwise under the customer.
      customerId: p.qbo_project_id ?? p.qbo_customer_id,
      pricing,
      itemIds: ids as Record<ItemKey, string>,
      taxable: settings.taxableItems,
      email: p.client_email,
      billingAddress: p.billing_address,
      projectAddress: p.project_address,
      exclusions: doc.exclusions,
      privateNote: privateNote(p, v),
    }),
    missingItems,
  };
}

/**
 * Who a revised estimate belongs to. It stays where QuickBooks has it, unless
 * it sits on the customer and this job's project (a child of that customer)
 * is linked and is what the new payload names: then it moves under the
 * project, so the job's costs and payments are reported together. Any other
 * difference is left alone, and shows as a difference.
 */
export function revisionCustomerRef(
  live: { value: string } | undefined,
  wanted: { value: string },
  p: Pick<ProjectRow, "qbo_customer_id" | "qbo_project_id">,
): { value: string } {
  if (!live?.value) return wanted;
  const underCustomer = Boolean(p.qbo_customer_id) && live.value === p.qbo_customer_id;
  const toProject = Boolean(p.qbo_project_id) && wanted.value === p.qbo_project_id;
  return underCustomer && toProject ? { value: wanted.value } : live;
}

/**
 * Create the project's estimate, or revise it to the current scope version.
 * One QuickBooks estimate per project; the create is keyed by project, so no
 * number of taps or retries can make a second one.
 */
export async function createOrReviseEstimate(input: {
  project: ProjectRow;
  version: VersionRow;
  payload: EstimatePayload;
  userId: number;
  overwriteQuickBooksChanges?: boolean;
}): Promise<{ estimateId: number; qboId: string; revised: boolean; reused: boolean }> {
  const { project: p, version: v } = input;
  const existing = await latestEstimate(p.id);
  const replaced = existing?.txn_status === "Deleted";
  if (!existing || !existing.qbo_estimate_id || replaced) {
    // One estimate per project. Only when QuickBooks confirms the earlier one
    // was deleted does a new key (and so a new estimate) become possible.
    const generation = replaced ? `:after-${existing!.qbo_estimate_id}` : "";
    const result = await qboWrite({ entity: "Estimate", naturalKey: `scope-platform-estimate:${p.id}${generation}`, payload: input.payload, requestedBy: input.userId });
    const estimateId = await insertEstimate({ projectId: p.id, versionId: v.id, qboId: result.qboId, payload: input.payload, userId: input.userId });
    await applyEstimateStatus(estimateId, { raw: result.raw, source: "create", drift: compareEstimate(input.payload, result.raw as { Line?: unknown; TotalAmt?: number }) });
    await logEvent(p.id, "qbo-estimate-created", { qboId: result.qboId, version: v.version_no, reused: result.reused }, input.userId);
    return { estimateId, qboId: result.qboId, revised: false, reused: result.reused };
  }

  // Revision: read QuickBooks first so a change made there is never overwritten silently.
  const live = await fetchEstimate(existing.qbo_estimate_id).catch(async (error: Error) => {
    if (isGone(error)) await markEstimateDeleted(existing.id);
    throw isGone(error) ? new Error("This estimate was deleted in QuickBooks. Refresh, then create a new one.") : error;
  });
  const status = estimateStatus(live as never, true);
  if (status === "accepted" || status === "converted" || status === "closed" || status === "declined") {
    throw new Error("This estimate is no longer open in QuickBooks. Record further changes as a change order or a new estimate in QuickBooks.");
  }
  const drift = compareEstimate(existing.sent_payload as { Line: unknown }, live);
  if (drift.changed && !input.overwriteQuickBooksChanges) {
    await applyEstimateStatus(existing.id, { raw: live, source: "pre-revision", drift });
    throw new Error("The estimate was changed in QuickBooks since it was sent. Review the differences, then confirm to replace them.");
  }
  if (existing.version_id === v.id && !drift.changed && !clientFieldsDiffer(existing.sent_payload as never, input.payload as never)) {
    // Same scope version, same client details, nothing changed in QuickBooks: a repeat tap, not a revision.
    await applyEstimateStatus(existing.id, { raw: live, source: "refresh", drift });
    return { estimateId: existing.id, qboId: existing.qbo_estimate_id, revised: false, reused: true };
  }
  // Sparse update: the lines given replace all lines, and every field not sent
  // (estimate number, dates, terms, anything set in QuickBooks) is left alone.
  // The customer and the sent / not sent flag stay whatever QuickBooks has,
  // with one exception: a draft a website filed under the customer moves to
  // the job's own project once that project is linked (`revisionCustomerRef`).
  const { EmailStatus: _email, CustomerRef: _customer, ...changes } = input.payload;
  void _email;
  const payload = {
    ...changes,
    CustomerRef: revisionCustomerRef(live.CustomerRef as { value: string } | undefined, _customer, p),
    Id: existing.qbo_estimate_id,
    SyncToken: String(live.SyncToken ?? ""),
    sparse: true as const,
  };
  const result = await qboWrite({
    entity: "Estimate",
    operation: "update",
    naturalKey: `scope-platform-estimate:${p.id}:revision:${v.id}:${String(live.SyncToken ?? "")}`,
    payload,
    requestedBy: input.userId,
  });
  await recordRevision(existing.id, v.id, input.payload);
  await applyEstimateStatus(existing.id, { raw: result.raw, source: "revision", drift: compareEstimate(input.payload, result.raw as { Line?: unknown; TotalAmt?: number }) });
  await logEvent(p.id, "qbo-estimate-revised", { qboId: existing.qbo_estimate_id, version: v.version_no }, input.userId);
  return { estimateId: existing.id, qboId: existing.qbo_estimate_id, revised: true, reused: result.reused };
}

async function fetchEstimate(qboId: string): Promise<Record<string, unknown> & { SyncToken?: string; Line?: unknown; TotalAmt?: number }> {
  const res = await qboRequest<{ Estimate?: Record<string, unknown> }>(`/estimate/${encodeURIComponent(qboId)}`);
  if (!res.Estimate) throw new Error("QuickBooks returned no estimate.");
  return res.Estimate as Record<string, unknown> & { SyncToken?: string };
}

/** QuickBooks answers a deleted or never-existing object with error 610, "Object Not Found". */
function isGone(error: Error): boolean {
  return /QBO 400/.test(error.message) && /Object Not Found|"code":"610"/i.test(error.message);
}

/** Live refresh from QuickBooks. Failure is recorded and shown, never hidden. */
export async function refreshEstimate(e: EstimateRow): Promise<void> {
  if (!e.qbo_estimate_id || e.txn_status === "Deleted") return;
  try {
    const raw = await fetchEstimate(e.qbo_estimate_id);
    await applyEstimateStatus(e.id, { raw, source: "refresh", drift: compareEstimate(e.sent_payload as { Line: unknown }, raw) });
    await settleAccepted(e.project_id);
  } catch (error) {
    if (isGone(error as Error)) {
      await markEstimateDeleted(e.id);
      await carryEstimateDeletion(e.project_id);
      return;
    }
    await estimateStatusError(e.id, (error as Error).message);
    throw error;
  }
}

/**
 * Fold in what the webhook already delivered. Cheap (no QuickBooks call), so
 * it runs on every page view; this is how changes made in QuickBooks show up
 * without anyone pressing refresh.
 */
export async function applyMirroredStatus(e: EstimateRow): Promise<boolean> {
  if (!e.qbo_estimate_id || e.txn_status === "Deleted") return false;
  const mirror = await mirroredEstimate(e.qbo_estimate_id).catch(() => null);
  if (!mirror) return false;
  const token = String((mirror.raw as { SyncToken?: string }).SyncToken ?? "");
  if (token && token === e.sync_token) return false;
  if (e.last_synced_at && new Date(mirror.synced_at) <= new Date(e.last_synced_at)) return false;
  await applyEstimateStatus(e.id, { raw: mirror.raw, source: "webhook", drift: compareEstimate(e.sent_payload as { Line: unknown }, mirror.raw) });
  await settleAccepted(e.project_id);
  return true;
}

/**
 * Called when QuickBooks reports a change to an estimate (webhook or daily
 * sync), so an acceptance is acted on even when nobody has the project open.
 */
export async function onEstimateChanged(qboId: string): Promise<void> {
  const e = await estimateByQboId(qboId);
  if (e) await applyMirroredStatus(e);
}

/**
 * An accepted estimate gets its QuickBooks project without anyone asking.
 * Safe to call any number of times: it does nothing unless the estimate is
 * accepted (or already invoiced), a customer is linked and no project is yet.
 * A failure is recorded on the project and tried again at the next change.
 */
export async function settleAccepted(projectId: number): Promise<void> {
  const [p, e] = await Promise.all([getProject(projectId), latestEstimate(projectId)]);
  if (!p || !e || p.qbo_project_id || !p.qbo_customer_id) return;
  const status = estimateStatus(e.qbo_snapshot as never, true);
  if (status !== "accepted" && status !== "converted") return;
  try {
    const made = await createProjectInQbo(p, null);
    await logEvent(p.id, "qbo-project-auto", { qboId: made.qboId, because: status }, null);
    // The internal pricing PDF moves onto the new project (loaded on demand: that module reads this one).
    await import("./estimatePdfSync.ts").then((m) => m.attachEstimatePdfs(p.id, null)).catch(() => undefined);
  } catch (error) {
    await logEvent(p.id, "qbo-project-auto-failed", { error: (error as Error).message.slice(0, 300) }, null).catch(() => undefined);
  }
}

/** QuickBooks reported the estimate deleted (webhook). Note it on the project. */
export async function onEstimateDeleted(qboId: string): Promise<void> {
  const e = await estimateByQboId(qboId);
  if (!e || e.txn_status === "Deleted") return;
  await markEstimateDeleted(e.id);
  await logEvent(e.project_id, "estimate-deleted-in-quickbooks", { docNumber: e.doc_number }, null);
  await carryEstimateDeletion(e.project_id);
}

/**
 * A person deleted this estimate in QuickBooks (this is never reached for a
 * deletion made from here: that marks the estimate deleted first). Deletions
 * carry across to HubSpot (owner, 17 November 2026); the rules are in
 * leads/removed-everywhere.ts. A problem there never fails the caller.
 */
async function carryEstimateDeletion(projectId: number): Promise<void> {
  try {
    const everywhere = await import("../leads/removed-everywhere.ts");
    await everywhere.onQuickBooksEstimateRemoved(projectId);
  } catch (error) {
    console.error("[scopes] the estimate deletion was not carried to HubSpot:", (error as Error).message);
  }
}

/** Why a project cannot be deleted from QuickBooks, or null when it can. */
export function deleteBlocker(status: string): string | null {
  if (status === "converted" || status === "paid") {
    return "This job has been invoiced in QuickBooks. Invoices are accounting records and are never deleted from here; archive the project instead.";
  }
  return null;
}

/**
 * Delete a project and everything it put in QuickBooks except the customer:
 * the estimate, the files it attached, and the project it created (QuickBooks
 * cannot delete a project or customer, so it is made inactive). A project that
 * was linked by hand, rather than created here, is left alone.
 * Each step is recorded; a step QuickBooks refuses stops the delete so nothing
 * is left half removed without the reason being shown.
 */
export async function deleteProjectEverywhere(p: ProjectRow, userId: number): Promise<{ removed: string[] }> {
  const removed: string[] = [];
  const e = await latestEstimate(p.id);
  const connected = await isQboConnected().catch(() => false);
  const hasQbo = Boolean((e?.qbo_estimate_id && e.txn_status !== "Deleted") || p.qbo_project_id);
  if (hasQbo && !connected) throw new Error("QuickBooks is not connected, so the estimate there cannot be removed. Connect QuickBooks and try again.");

  if (e?.qbo_estimate_id && e.txn_status !== "Deleted") {
    await refreshEstimate(e).catch(() => undefined);
    const live = (await latestEstimate(p.id)) ?? e;
    if (live.txn_status !== "Deleted") {
      const blocker = deleteBlocker(estimateStatus(live.qbo_snapshot as never, true));
      if (blocker) throw new Error(blocker);
      try {
        const current = await fetchEstimate(live.qbo_estimate_id!);
        await qboRequest("/estimate?operation=delete", { method: "POST", body: JSON.stringify({ Id: live.qbo_estimate_id, SyncToken: current.SyncToken }) });
      } catch (error) {
        if (!isGone(error as Error)) throw new Error(`QuickBooks would not delete the estimate: ${(error as Error).message.slice(0, 200)}`);
      }
      await markEstimateDeleted(live.id);
      removed.push(`estimate${live.doc_number ? ` #${live.doc_number}` : ""}`);
    }
  }

  // Files this platform attached in QuickBooks.
  const { listAssetSync, saveAssetSync } = await import("./store.ts");
  const { qboRemoveAttachment } = await import("./filesync.ts");
  let files = 0;
  for (const row of await listAssetSync(p.id)) {
    if (row.target !== "quickbooks" || row.status !== "sent" || !row.remote_id) continue;
    await qboRemoveAttachment(row.remote_id).catch(() => undefined);
    await saveAssetSync(row.asset_id, "quickbooks", { status: "removed" });
    files++;
  }
  if (files) removed.push(`${files} attached file${files === 1 ? "" : "s"}`);

  // The QuickBooks project, only when this platform created it.
  if (p.qbo_project_id) {
    const created = await queryOne<{ n: number }>(
      "SELECT count(*)::int AS n FROM scope_event WHERE project_id = $1 AND kind = 'qbo-project-created' AND detail->>'qboId' = $2",
      [p.id, p.qbo_project_id],
    );
    if (created?.n) {
      try {
        const current = await qboRequest<{ Customer?: { Id: string; SyncToken: string } }>(`/customer/${encodeURIComponent(p.qbo_project_id)}`);
        if (current.Customer) {
          await qboRequest("/customer", { method: "POST", body: JSON.stringify({ Id: current.Customer.Id, SyncToken: current.Customer.SyncToken, sparse: true, Active: false }) });
          removed.push("project (made inactive)");
        }
      } catch (error) {
        if (!isGone(error as Error)) throw new Error(`QuickBooks would not remove the project: ${(error as Error).message.slice(0, 200)}`);
      }
    }
  }

  await logEvent(p.id, "project-deleted", { removed }, userId);
  await markProjectDeleted(p.id, userId, removed.length ? `Removed from QuickBooks: ${removed.join(", ")}` : "Nothing was in QuickBooks");
  return { removed };
}

/**
 * Email the estimate to the client through QuickBooks, exactly as QuickBooks
 * would from its own Send button. The address must be the one on the project.
 */
export async function sendEstimate(p: ProjectRow, e: EstimateRow, userId: number): Promise<string> {
  if (!e.qbo_estimate_id || e.txn_status === "Deleted") throw new Error("There is no estimate in QuickBooks to send.");
  const email = (p.client_email ?? "").trim();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new Error("Save the client's email address first.");
  const res = await qboRequest<{ Estimate?: Record<string, unknown> }>(
    `/estimate/${encodeURIComponent(e.qbo_estimate_id)}/send?sendTo=${encodeURIComponent(email)}`,
    { method: "POST", headers: { "Content-Type": "application/octet-stream" } },
  );
  if (res.Estimate) {
    await applyEstimateStatus(e.id, { raw: res.Estimate, source: "send", drift: compareEstimate(e.sent_payload as { Line: unknown }, res.Estimate) });
  }
  await logEvent(p.id, "estimate-sent", { to: email, docNumber: e.doc_number }, userId);
  return email;
}

// ---------------------------------------------------------------------------
// QuickBooks projects
// ---------------------------------------------------------------------------

export async function customerProjects(customerId: string, refresh: boolean): Promise<{ qboId: string; name: string; isProject: boolean }[]> {
  if (refresh) {
    const rows = await qboQueryAll<QboRow>("Customer", EVERY_RECORD);
    for (const r of rows) await upsertCustomer(r);
  }
  const rows = await query<{ qbo_id: string; display_name: string; is_project: boolean }>(
    "SELECT qbo_id, display_name, is_project FROM qbo_customer WHERE parent_qbo_id = $1 AND active ORDER BY display_name",
    [customerId],
  );
  return rows.map((r) => ({ qboId: r.qbo_id, name: r.display_name, isProject: r.is_project }));
}

export async function linkProject(p: ProjectRow, qboId: string, userId: number): Promise<void> {
  const row = await queryOne<{ display_name: string; parent_qbo_id: string | null }>(
    "SELECT display_name, parent_qbo_id FROM qbo_customer WHERE qbo_id = $1",
    [qboId],
  );
  if (!row || row.parent_qbo_id !== p.qbo_customer_id) throw new Error("That QuickBooks project does not belong to this customer.");
  await setProjectState(p.id, { qbo_project_id: qboId, qbo_project_name: row.display_name, qbo_project_linked_by: userId });
  await logEvent(p.id, "qbo-project-linked", { qboId }, userId);
}

/**
 * Ask QuickBooks to create the project. The accounting API models a project as
 * a sub-customer; whether QuickBooks treats it as a Project is read back from
 * its IsProject flag and reported truthfully.
 */
export async function createProjectInQbo(p: ProjectRow, userId: number | null): Promise<{ qboId: string; isProject: boolean }> {
  if (!p.qbo_customer_id) throw new Error("Link the QuickBooks customer first.");
  const name = (p.title || p.project_address || `Project ${p.id}`).slice(0, 90);
  const result = await writeNamed(
    `scope-platform-project:${p.id}`,
    customerPayload({ displayName: name, parentQboId: p.qbo_customer_id, isProject: true, billingAddress: addressInput(p.project_address) }),
    p.client_last_name || `P5 ${p.id}`,
    userId,
  );
  const isProject = result.raw.IsProject === true;
  await setProjectState(p.id, { qbo_project_id: result.qboId, qbo_project_name: String(result.raw.DisplayName ?? name), qbo_project_linked_by: userId });
  await logEvent(p.id, "qbo-project-created", { qboId: result.qboId, isProject }, userId);
  return { qboId: result.qboId, isProject };
}

export async function projectIsProject(qboId: string | null): Promise<boolean | null> {
  if (!qboId) return null;
  const row = await queryOne<{ is_project: boolean }>("SELECT is_project FROM qbo_customer WHERE qbo_id = $1", [qboId]);
  return row ? row.is_project : null;
}
