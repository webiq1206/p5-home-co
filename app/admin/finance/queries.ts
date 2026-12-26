/**
 * Read queries for the finance pages. Server-only, mirroring admin/queries.ts.
 */

import { query, queryOne } from "../../lib/db.ts";

export function money(n: number | string | null | undefined): string {
  const v = Number(n ?? 0);
  return v.toLocaleString("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: 2,
  });
}

// ---------------------------------------------------------------------------
// Attention board (S149)
// ---------------------------------------------------------------------------

export type AttentionRow = {
  id: number;
  kind: string;
  subjectKey?: string;
  lastNote?: string | null;
  severity: "info" | "warning" | "urgent" | "critical";
  title: string;
  detail: string;
  amount: number | null;
  entityUrl: string | null;
  dueOn: string | null;
  recommendedAction: string | null;
};

// Keep comments outside the alert. They can never close or overwrite a source check.
export async function recordAttentionNote(actor:number,id:number,note:unknown){
  if(!Number.isSafeInteger(id)||id<=0||typeof note!=="string"||!note.trim()||note.trim().length>500)return false;
  const saved=await query(
    `INSERT INTO finance_audit(actor_id,action,object_kind,object_id,next,reason)
      SELECT u.id,'attention_note','attention_item',a.id::text,jsonb_build_object('kind',a.kind),$3
        FROM attention_item a,app_user u
       WHERE u.id=$1 AND u.is_active AND u.role IN ('administrator','manager')
         AND a.id=$2 AND a.resolved_at IS NULL
       FOR SHARE OF a,u RETURNING id`,[actor,id,note.trim()]);
  return saved.length===1;
}

export async function openAttention(): Promise<AttentionRow[]> {
  const rows = await query<{
    id: string; kind: string; subject_key:string; last_note:string|null; severity: AttentionRow["severity"];
    title: string; detail: string; amount: string | null;
    entity_url: string | null; due_on: string | null; recommended_action: string | null;
  }>(
    `SELECT id, kind, subject_key, severity, title, detail, amount, entity_url, due_on::text, recommended_action,
       (SELECT a.reason FROM finance_audit a
         WHERE a.object_kind='attention_item' AND a.object_id=i.id::text AND a.action='attention_note'
         ORDER BY a.id DESC LIMIT 1) AS last_note
     FROM attention_item i WHERE resolved_at IS NULL
     ORDER BY CASE severity
       WHEN 'critical' THEN 0 WHEN 'urgent' THEN 1 WHEN 'warning' THEN 2 ELSE 3 END,
       due_on NULLS LAST, created_at`,
  );
  return rows.map((r) => ({
    id: Number(r.id),
    kind: r.kind,
    subjectKey:r.subject_key,
    lastNote:r.last_note,
    severity: r.severity,
    title: r.title,
    detail: r.detail,
    amount: r.amount === null ? null : Number(r.amount),
    entityUrl: r.entity_url,
    dueOn: r.due_on,
    recommendedAction: r.recommended_action,
  }));
}

// ---------------------------------------------------------------------------
// Vendors (S81-S89)
// ---------------------------------------------------------------------------

export type VendorRow = {
  id: number;
  displayName: string;
  vendorType: string;
  complianceStatus: string;
  paymentHold: boolean;
  paymentHoldReason: string | null;
  openBalance: number;
  /** False means the vendor exists only in P5 and cannot be paid yet. */
  inQuickBooks: boolean;
  docs: { docType: string; status: string; expiresOn: string | null }[];
};

export async function vendorBoard(): Promise<VendorRow[]> {
  const vendors = await query<{
    id: string; display_name: string; vendor_type: string;
    compliance_status: string; payment_hold: boolean; payment_hold_reason: string | null;
    balance: string | null; qbo_vendor_id: string | null;
  }>(
    `SELECT p.id, p.display_name, p.vendor_type, p.compliance_status,
            p.payment_hold, p.payment_hold_reason, p.qbo_vendor_id, v.balance
     FROM vendor_profile p
     LEFT JOIN qbo_vendor v ON v.qbo_id = p.qbo_vendor_id
     WHERE p.active
     ORDER BY p.display_name`,
  );
  const docs = await query<{
    vendor_id: string; doc_type: string; status: string; expires_on: string | null;
  }>(
    `SELECT vendor_id, doc_type, status, expires_on::text
     FROM vendor_document ORDER BY doc_type`,
  );
  const byVendor = new Map<string, VendorRow["docs"]>();
  for (const d of docs) {
    const list = byVendor.get(d.vendor_id) ?? [];
    list.push({ docType: d.doc_type, status: d.status, expiresOn: d.expires_on });
    byVendor.set(d.vendor_id, list);
  }
  return vendors.map((v) => ({
    id: Number(v.id),
    displayName: v.display_name,
    vendorType: v.vendor_type,
    complianceStatus: v.compliance_status,
    paymentHold: v.payment_hold,
    paymentHoldReason: v.payment_hold_reason,
    openBalance: Number(v.balance ?? 0),
    inQuickBooks: Boolean(v.qbo_vendor_id),
    docs: byVendor.get(v.id) ?? [],
  }));
}

// ---------------------------------------------------------------------------
// Projects (S150)
// ---------------------------------------------------------------------------

export type ProjectRow = {
  id: number;
  p5Id: string;
  name: string;
  division: string;
  projectType: string;
  status: string;
  contractAmount: number;
  approvedCos: number;
  currentBudget: number;
  etcAmount: number;
  etcUpdatedAt: string | null;
  targetGpPct: number;
  qboCustomerId: string | null;
};

export async function projectBoard(): Promise<ProjectRow[]> {
  const rows = await query<{
    id: string; p5_id: string; name: string; division: string; project_type: string;
    status: string; contract_amount: string; approved_change_orders: string;
    current_budget: string; etc_amount: string; etc_updated_at: Date | null;
    target_gp_pct: string; qbo_customer_id: string | null;
  }>(
    `SELECT id, p5_id, name, division, project_type, status, contract_amount,
            approved_change_orders, current_budget, etc_amount, etc_updated_at,
            target_gp_pct, qbo_customer_id
     FROM p5_project
     ORDER BY (status = 'Active') DESC, p5_id`,
  );
  return rows.map((r) => ({
    id: Number(r.id),
    p5Id: r.p5_id,
    name: r.name,
    division: r.division,
    projectType: r.project_type,
    status: r.status,
    contractAmount: Number(r.contract_amount),
    approvedCos: Number(r.approved_change_orders),
    currentBudget: Number(r.current_budget),
    etcAmount: Number(r.etc_amount),
    etcUpdatedAt: r.etc_updated_at ? new Date(r.etc_updated_at).toISOString() : null,
    targetGpPct: Number(r.target_gp_pct),
    qboCustomerId: r.qbo_customer_id,
  }));
}

// ---------------------------------------------------------------------------
// Registries (S127, S130, S135)
// ---------------------------------------------------------------------------

export async function registryBoard() {
  const subscriptions = await query<{
    id: string; vendor_name: string; product: string; amount: string;
    cadence: string; next_renewal: string | null; auto_renew: boolean;
  }>(
    `SELECT id, vendor_name, product, amount, cadence, next_renewal::text, auto_renew
     FROM subscription_registry WHERE active ORDER BY next_renewal NULLS LAST`,
  );
  const insurance = await query<{
    id: string; policy_type: string; carrier: string; expires_on: string; premium: string | null;
  }>(
    `SELECT id, policy_type, carrier, expires_on::text, premium
     FROM insurance_policy WHERE active ORDER BY expires_on`,
  );
  const obligations = await query<{
    id: string; name: string; category: string; due_on: string; recurrence: string;
  }>(
    `SELECT id, name, category, due_on::text, recurrence
     FROM corporate_obligation WHERE completed_at IS NULL ORDER BY due_on`,
  );
  return { subscriptions, insurance, obligations };
}

// ---------------------------------------------------------------------------
// Owners (S193)
// ---------------------------------------------------------------------------

export async function ownerBoard() {
  const owners = await query<{
    id: string; label: string; ownership_pct: string; distribution_pct: string;
    voting_pct: string; weekly_compensation: string; effective_from: string;
  }>(
    `SELECT id, label, ownership_pct, distribution_pct, voting_pct,
            weekly_compensation, effective_from::text
     FROM owner_record WHERE effective_to IS NULL ORDER BY id`,
  );
  const reimbursements = await query<{
    id: string; owner_label: string; vendor_name: string; amount: string;
    status: string; spent_on: string;
  }>(
    `SELECT r.id, o.label AS owner_label, r.vendor_name, r.amount, r.status, r.spent_on::text
     FROM owner_reimbursement r JOIN owner_record o ON o.id = r.owner_id
     WHERE r.status NOT IN ('paid','rejected')
     ORDER BY r.created_at DESC`,
  );
  return { owners, reimbursements };
}

// ---------------------------------------------------------------------------
// Health (S176)
// ---------------------------------------------------------------------------

export async function healthBoard() {
  const integrations = await query<{
    name: string; state: string; last_success_at: Date | null;
    last_attempt_at: Date | null; last_error: string | null; records_processed: number;
  }>(`SELECT * FROM integration_health ORDER BY name`);
  const syncRuns = await query<{
    id: string; started_at: Date; finished_at: Date | null; status: string;
    trigger: string; error: string | null;
  }>(
    `SELECT id, started_at, finished_at, status, trigger, error
     FROM qbo_sync_run ORDER BY started_at DESC LIMIT 10`,
  );
  const connection = await queryOne<{ realm_id: string; refresh_expires_at: Date }>(
    `SELECT realm_id, refresh_expires_at FROM qbo_connection WHERE id = 1`,
  );
  // Writes that never resolved. 'needs_review' is the dangerous one: a record
  // may or may not exist in QuickBooks, so retrying blindly could duplicate
  // money. These must never be invisible (S176).
  const writeConflicts = await query<{
    id: string; entity: string; operation: string; status: string;
    last_error: string | null; created_at: Date; attempts: number;
  }>(
    `SELECT id, entity, operation, status, last_error, created_at, attempts
       FROM qbo_write_intent
      WHERE status IN ('needs_review','failed')
      ORDER BY created_at DESC LIMIT 25`,
  );
  return { integrations, syncRuns, connection, writeConflicts };
}
