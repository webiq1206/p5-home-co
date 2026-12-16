// Owner-requested P5 onboarding, 15 Dec 2026. This is an explicit, finite
// assignment list, not a rule granting access to new QuickBooks customers.
// No login tokens, mail, file access, contract changes, or provider writes.
import { createHash } from "node:crypto";
import { transaction } from "../db.ts";

const job = "portal_onboarding_20261215";
const sha = (value: string) => createHash("sha256").update(value).digest("hex");
// Commitment to the entire independently reviewed job/recipient/invoice roster.
// No per-recipient hashes or customer data are stored in the repository.
const approved =
  "779d35335ddeeea65d585ab07a846923b6db43271043ac4ec8115ae72c0736be";
type Candidate = {
  id: string;
  project: string;
  customer: string;
  parent: string;
  name: string;
  email: string;
  consistent: boolean;
  invoices: [string, string, boolean][];
};

export function rosterDigest(rows: Candidate[]) {
  if (
    rows.length !== 8 ||
    new Set(rows.map((r) => r.email)).size !== 7 ||
    new Set(rows.map((r) => r.customer)).size !== 8 ||
    rows.some(
      (r) => !r.consistent || !r.name.trim() || !r.email || !r.invoices.length,
    )
  )
    return null;
  return sha(
    JSON.stringify(
      rows.map((r) => [
        r.project,
        r.customer,
        r.parent,
        sha(r.email),
        r.invoices,
      ]),
    ),
  );
}

export function inOnboardingWindow(now: number) {
  return (
    now >= Date.parse("2026-12-16T02:00:00Z") &&
    now < Date.parse("2026-12-17T07:00:00Z")
  );
}

export async function runApprovedOnboarding() {
  if (
    process.env.NODE_ENV !== "production" ||
    process.env.REPLIT_DEPLOYMENT !== "1" ||
    !inOnboardingWindow(Date.now())
  )
    return;
  return transaction(async (c) => {
    await c.query("SET LOCAL lock_timeout = '1500ms'");
    await c.query("SET LOCAL statement_timeout = '5s'");
    await c.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))", [
      job,
    ]);
    // Never reinstate revoked or removed contacts on a subsequent restart.
    const prior = await c.query(
      `SELECT 1 FROM job_run WHERE job_name=$1
      UNION ALL SELECT 1 FROM finance_audit WHERE action=$1 LIMIT 1`,
      [job],
    );
    if (prior.rowCount) return "already recorded";
    await c.query("LOCK TABLE portal_contact IN SHARE ROW EXCLUSIVE MODE");
    await c.query(`LOCK TABLE p5_project, qbo_customer, qbo_txn, portal_publication,
      portal_entry, scope_project, contact IN SHARE MODE`);
    const { rows } = await c.query<Candidate>(`
      WITH candidates AS (
        SELECT p.id,p.p5_id AS project, q.qbo_id AS customer, a.qbo_id AS parent,
               a.display_name AS name, lower(trim(a.raw#>>'{PrimaryEmailAddr,Address}')) AS email,
               lower(trim(q.raw#>>'{PrimaryEmailAddr,Address}')) AS job_email
        FROM p5_project p JOIN qbo_customer q ON q.qbo_id=p.qbo_customer_id
        JOIN qbo_customer a ON a.qbo_id=q.parent_qbo_id
        WHERE p.status='Active' AND q.active AND a.active
          AND EXISTS(SELECT 1 FROM qbo_sync_run sync WHERE sync.status=$1 AND sync.finished_at>now()-interval '36 hours')
          AND NOT EXISTS(SELECT 1 FROM p5_project z WHERE z.id<>p.id AND z.qbo_customer_id=q.qbo_id)
      )
      SELECT r.*, inv.invoices,
        ((NULLIF(r.job_email,'') IS NULL OR r.job_email=r.email) AND inv.consistent
        AND NOT EXISTS (SELECT 1 FROM portal_contact pc
          WHERE pc.project_id=r.id OR lower(trim(pc.email))=r.email)
        AND NOT EXISTS (SELECT 1 FROM portal_entry WHERE project_id=r.id)
        AND NOT EXISTS (SELECT 1 FROM portal_publication WHERE project_id=r.id)
        AND NOT EXISTS (SELECT 1 FROM scope_project s
          LEFT JOIN contact t ON t.hubspot_contact_id=s.hubspot_contact_id
          WHERE s.qbo_project_id=r.customer AND s.deleted_at IS NULL AND s.archived_at IS NULL
          AND (nullif(lower(trim(s.client_email)),'')<>r.email OR nullif(lower(trim(t.email)),'')<>r.email))
        ) AS consistent
      FROM candidates r
      CROSS JOIN LATERAL (
        SELECT jsonb_agg(jsonb_build_array(doc_number,qbo_id,bill IS NOT NULL) ORDER BY doc_number,qbo_id) AS invoices,
               bool_and(bill IS NULL OR bill=r.email) AS consistent
        FROM (SELECT doc_number,qbo_id,nullif(lower(trim(raw#>>'{BillEmail,Address}')),'') AS bill
          FROM qbo_txn WHERE customer_qbo_id=r.customer AND txn_type='Invoice') invoices
      ) inv
      WHERE inv.invoices IS NOT NULL ORDER BY r.project`, ["succeeded"]);
    if (rosterDigest(rows) !== approved) {
      await c.query(
        `INSERT INTO job_run(job_name,status,finished_at,records_skipped,error)
        VALUES ($1,'failed',now(),8,'Roster changed. Review Portal access before activating.')`,
        [job],
      );
      return "review required";
    }
    for (const row of rows) {
      const result = await c.query(
        `INSERT INTO portal_contact (kind,project_id,email,full_name,is_active)
        VALUES ('client',$1,$2,$3,true) RETURNING id`,
        [row.id, row.email, row.name],
      );
      await c.query(
        `INSERT INTO finance_audit(action,object_kind,object_id,next,reason)
        VALUES ($1,'portal_contact',$2,$3::jsonb,'Owner-approved client onboarding, 15 Dec 2026. No invitation sent.')`,
        [
          job,
          result.rows[0].id,
          JSON.stringify({
            kind: "client",
            projectId: row.id,
            active: true,
            roster: approved,
          }),
        ],
      );
    }
    await c.query(
      `INSERT INTO job_run(job_name,status,finished_at,records_processed)
      VALUES ($1,'succeeded',now(),$2)`,
      [job, rows.length],
    );
    return "assigned";
  });
}
