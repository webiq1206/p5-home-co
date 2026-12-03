/**
 * The project registry keeps itself (owner, 3 December 2026).
 *
 * Until now nothing created a `p5_project` row, so every per-project screen
 * was empty unless someone inserted rows by hand. `ensureProjectsRegistered()`
 * runs after every QuickBooks sync and builds the registry from what already
 * exists, entering nothing twice:
 *
 *   1. A QuickBooks project (or a sub-customer with activity) becomes a
 *      project here, linked by its QuickBooks id.
 *   2. The scope project that created that QuickBooks project is linked.
 *   3. The first accepted estimate is the contract. A later accepted estimate
 *      is an approved change order; one still pending is a pending one.
 *   4. The priced scope the job was sold on becomes the budget, line by line,
 *      with the cost book division, cost code, price and internal cost, and
 *      the gross and net targets the price was built to.
 *   5. Every invoice becomes a payment milestone, or fills the planned
 *      milestone of the same amount.
 *
 * It only ever adds. A contract amount, a budget line or a milestone a person
 * has set is never overwritten, and nothing is written to QuickBooks.
 */

import { query, queryOne, transaction } from "../db.ts";
import { linesReady } from "./qbo/lines.ts";

export const DIVISION_NAMES = [
  "P5 Corporate / Shared", "Boise Construction Co", "Boise Remodeling Co",
  "Boise ADU Co", "Boise Handyman Co", "Boise Cabinet Co",
] as const;

/** The brand a name points at ("Remodeling", a class called "Boise Cabinet Co"). Pure. */
export function divisionFromText(text: string | null | undefined): (typeof DIVISION_NAMES)[number] | null {
  const t = (text ?? "").toLowerCase();
  if (!t) return null;
  if (/\badu\b|accessory dwelling/.test(t)) return "Boise ADU Co";
  if (/cabinet/.test(t)) return "Boise Cabinet Co";
  if (/handyman/.test(t)) return "Boise Handyman Co";
  if (/remodel/.test(t)) return "Boise Remodeling Co";
  if (/construction|new home|custom home/.test(t)) return "Boise Construction Co";
  return null;
}

/** P5-YYYY-#### after the highest number already used that year. Pure. */
export function nextProjectId(existing: string[], year: number): string {
  const prefix = `P5-${year}-`;
  let top = 0;
  for (const id of existing) {
    if (!id.startsWith(prefix)) continue;
    const n = Number(id.slice(prefix.length));
    if (Number.isInteger(n) && n > top) top = n;
  }
  return `${prefix}${String(top + 1).padStart(4, "0")}`;
}

type PricedLine = {
  id?: string; taskId?: string; division?: string; title?: string; description?: string;
  quantity?: number; unit?: string; cost?: number | null; price?: number;
  optional?: boolean; laborHours?: number | null; sku?: string;
};
type Pricing = {
  lines?: PricedLine[];
  totals?: { baseCost?: number | null; basePrice?: number };
  netPricing?: { jobClass?: string; netTarget?: number; grossTarget?: number; otherCostRate?: number; otherCostDollars?: number };
};
type ScopeDoc = { tasks?: { id?: string; costCode?: string | null }[] };

export type BudgetSeed = {
  scopeLineId: string; division: string; costCode: string | null; title: string; scope: string | null;
  quantity: number | null; unit: string | null; price: number; originalCost: number | null;
  laborHours: number | null; internal: boolean;
};

const INTERNAL = /superintend|project manage|administrat|accounting|supervision|general conditions|coordination/i;

/** Budget lines from the priced scope a job was sold on. Optional lines were not sold, so they are left out. Pure. */
export function budgetSeeds(pricing: Pricing | null, doc: ScopeDoc | null): BudgetSeed[] {
  const codes = new Map((doc?.tasks ?? []).map((t) => [t.id ?? "", t.costCode ?? null]));
  const out: BudgetSeed[] = [];
  for (const line of pricing?.lines ?? []) {
    if (line.optional || !line.id) continue;
    const text = (line.description ?? "").trim();
    const title = (line.title ?? text.split("\n")[0] ?? "").trim() || "Scope line";
    out.push({
      scopeLineId: line.id,
      division: /^\d{2}$/.test(line.division ?? "") ? (line.division as string) : "01",
      costCode: codes.get(line.taskId ?? "") ?? null,
      title: title.slice(0, 200),
      scope: text || null,
      quantity: typeof line.quantity === "number" ? line.quantity : null,
      unit: line.unit ?? null,
      price: Number(line.price ?? 0),
      originalCost: typeof line.cost === "number" ? line.cost : null,
      laborHours: typeof line.laborHours === "number" ? line.laborHours : null,
      internal: Boolean(line.sku) || INTERNAL.test(title),
    });
  }
  return out;
}

export type RegistrySummary = { created: number; linked: number; budgeted: number; changeOrders: number; milestones: number };

const ACCEPTED = ["Accepted", "Closed"];

async function createMissingProjects(): Promise<number> {
  return transaction(async (client) => {
    await client.query(`SELECT pg_advisory_xact_lock(hashtext('p5_project_registry'))`);
    const missing = await client.query<{
      qbo_id: string; display_name: string; active: boolean; parent_name: string | null; class_name: string | null;
    }>(
      `SELECT c.qbo_id, c.display_name, c.active, p.display_name AS parent_name,
              (SELECT l.class_name FROM qbo_txn_line l
                WHERE l.customer_qbo_id = c.qbo_id AND l.class_name IS NOT NULL
                GROUP BY l.class_name ORDER BY count(*) DESC LIMIT 1) AS class_name
         FROM qbo_customer c
         LEFT JOIN qbo_customer p ON p.qbo_id = c.parent_qbo_id
        WHERE NOT EXISTS (SELECT 1 FROM p5_project x WHERE x.qbo_customer_id = c.qbo_id)
          AND (c.is_project
               OR (c.parent_qbo_id IS NOT NULL AND (
                    EXISTS (SELECT 1 FROM qbo_txn_line l WHERE l.customer_qbo_id = c.qbo_id)
                    OR EXISTS (SELECT 1 FROM qbo_txn t WHERE t.customer_qbo_id = c.qbo_id))))
        ORDER BY length(c.qbo_id), c.qbo_id`,
    );
    if (!missing.rows.length) return 0;
    const ids = (await client.query<{ p5_id: string }>(`SELECT p5_id FROM p5_project`)).rows.map((r) => r.p5_id);
    const year = new Date().getFullYear();
    for (const c of missing.rows) {
      const p5Id = nextProjectId(ids, year);
      ids.push(p5Id);
      const division =
        divisionFromText(c.class_name) ?? divisionFromText(c.display_name) ?? "P5 Corporate / Shared";
      const name = c.parent_name && !c.display_name.includes(c.parent_name)
        ? `${c.parent_name}: ${c.display_name}`
        : c.display_name;
      await client.query(
        `INSERT INTO p5_project (p5_id, name, qbo_customer_id, division, project_type, contract_type, status, origin)
         VALUES ($1,$2,$3,$4,'Not set','Fixed Price',$5,'quickbooks')`,
        [p5Id, name, c.qbo_id, division, c.active ? "Active" : "Closed"],
      );
    }
    return missing.rows.length;
  });
}

async function linkScopeProjects(): Promise<number> {
  const rows = await query(
    `UPDATE p5_project p SET scope_project_id = s.id, updated_at = now()
       FROM scope_project s
      WHERE p.scope_project_id IS NULL AND p.qbo_customer_id IS NOT NULL
        AND s.qbo_project_id = p.qbo_customer_id AND s.archived_at IS NULL
      RETURNING p.id`,
  );
  return rows.length;
}

/** Contract from the first accepted estimate; later ones are change orders. */
async function contractsAndChangeOrders(): Promise<number> {
  const projects = await query<{ id: string; qbo_customer_id: string; contract_amount: string; status: string }>(
    `SELECT id, qbo_customer_id, contract_amount, status FROM p5_project
      WHERE qbo_customer_id IS NOT NULL AND status NOT IN ('Closed','Cancelled')`,
  );
  let changes = 0;
  for (const p of projects) {
    const estimates = await query<{ qbo_id: string; doc_number: string | null; total: string | null; status: string | null; txn_date: string | null }>(
      `SELECT qbo_id, doc_number, total, raw->>'TxnStatus' AS status, txn_date::text
         FROM qbo_txn WHERE txn_type = 'Estimate' AND customer_qbo_id = $1
        ORDER BY txn_date NULLS LAST, length(qbo_id), qbo_id`,
      [p.qbo_customer_id],
    );
    const accepted = estimates.filter((e) => ACCEPTED.includes(e.status ?? ""));
    if (!accepted.length) continue;
    const contract = accepted[0];
    if (Number(p.contract_amount) === 0 && Number(contract.total ?? 0) > 0) {
      await query(
        `UPDATE p5_project SET contract_amount = $2, updated_at = now() WHERE id = $1 AND contract_amount = 0`,
        [p.id, contract.total],
      );
    }
    for (const e of estimates) {
      if (e.qbo_id === contract.qbo_id) continue;
      const approved = ACCEPTED.includes(e.status ?? "");
      if (!approved && e.status !== "Pending") continue;
      // Only an estimate dated on or after the contract is a change to it.
      if (e.txn_date && contract.txn_date && e.txn_date < contract.txn_date) continue;
      const added = await query(
        `INSERT INTO project_change_order (project_id, number, title, price, status, decided_on, qbo_estimate_id, note)
         SELECT $1, $2, $3, $4, $5, $6, $7, 'From a QuickBooks estimate on this project.'
          WHERE NOT EXISTS (SELECT 1 FROM project_change_order WHERE project_id = $1 AND qbo_estimate_id = $7)
         ON CONFLICT (project_id, number) DO NOTHING
         RETURNING id`,
        [p.id, `QB-${e.doc_number ?? e.qbo_id}`, `Estimate ${e.doc_number ?? e.qbo_id}`, e.total ?? 0,
          approved ? "approved" : "pending", approved ? e.txn_date : null, e.qbo_id],
      );
      changes += added.length;
      // A pending estimate that has since been accepted or rejected in QuickBooks follows it.
      await query(
        `UPDATE project_change_order SET status = $3, decided_on = COALESCE(decided_on, $4), price = $5, updated_at = now()
          WHERE project_id = $1 AND qbo_estimate_id = $2 AND status = 'pending' AND $3 <> 'pending'`,
        [p.id, e.qbo_id, approved ? "approved" : "pending", e.txn_date, e.total ?? 0],
      );
    }
    await query(
      `UPDATE p5_project SET approved_change_orders =
              COALESCE((SELECT sum(price) FROM project_change_order WHERE project_id = $1 AND status = $2), 0)
        WHERE id = $1`,
      [p.id, "approved"],
    );
  }
  return changes;
}

async function seedBudgets(): Promise<number> {
  const projects = await query<{ id: string; scope_project_id: string }>(
    `SELECT p.id, p.scope_project_id FROM p5_project p
      WHERE p.scope_project_id IS NOT NULL AND p.budget_version_id IS NULL
        AND NOT EXISTS (SELECT 1 FROM project_budget_line b WHERE b.project_id = p.id)`,
  );
  let seeded = 0;
  for (const p of projects) {
    // The version the customer accepted; never a later draft of the scope.
    const version = await queryOne<{ id: string; pricing: Pricing | null; doc: ScopeDoc | null }>(
      `SELECT v.id, v.pricing, v.doc
         FROM scope_estimate e JOIN scope_version v ON v.id = e.version_id
        WHERE e.project_id = $1 AND e.txn_status = ANY($2)
        ORDER BY e.created_at LIMIT 1`,
      [p.scope_project_id, ACCEPTED],
    );
    if (!version?.pricing) continue;
    const seeds = budgetSeeds(version.pricing, version.doc);
    if (!seeds.length) continue;
    const net = version.pricing.netPricing;
    await transaction(async (client) => {
      let sort = 0;
      for (const s of seeds) {
        sort += 10;
        await client.query(
          `INSERT INTO project_budget_line (project_id, sort, origin, scope_line_id, division, cost_code, title, scope,
                                            quantity, unit, price, original_cost, labor_hours, internal)
           VALUES ($1,$2,'scope',$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)
           ON CONFLICT (project_id, scope_line_id) WHERE scope_line_id IS NOT NULL DO NOTHING`,
          [p.id, sort, s.scopeLineId, s.division, s.costCode, s.title, s.scope, s.quantity, s.unit,
            s.price, s.originalCost, s.laborHours, s.internal],
        );
      }
      const budget = seeds.reduce((a, s) => a + (s.originalCost ?? 0), 0);
      await client.query(
        `UPDATE p5_project SET
            budget_version_id = $2,
            original_budget = CASE WHEN original_budget = 0 THEN $3 ELSE original_budget END,
            current_budget  = CASE WHEN current_budget  = 0 THEN $3 ELSE current_budget  END,
            job_class = COALESCE(job_class, $4),
            target_net_pct = COALESCE(target_net_pct, $5),
            target_gp_pct = CASE WHEN $6::numeric IS NULL THEN target_gp_pct ELSE $6 END,
            other_cost_rate = COALESCE(other_cost_rate, $7),
            other_cost_amount = COALESCE(other_cost_amount, $8),
            updated_at = now()
          WHERE id = $1`,
        [p.id, version.id, Math.round(budget * 100) / 100, net?.jobClass ?? null,
          net?.netTarget === undefined ? null : Math.round(net.netTarget * 10000) / 100,
          net?.grossTarget === undefined ? null : Math.round(net.grossTarget * 10000) / 100,
          net?.otherCostRate ?? null, net?.otherCostDollars ?? null],
      );
    });
    seeded += 1;
  }
  return seeded;
}

async function milestonesFromInvoices(): Promise<number> {
  const invoices = await query<{ project_id: string; qbo_id: string; doc_number: string | null; total: string | null; txn_date: string | null; due_date: string | null }>(
    `SELECT p.id AS project_id, t.qbo_id, t.doc_number, t.total, t.txn_date::text, t.due_date::text
       FROM qbo_txn t JOIN p5_project p ON p.qbo_customer_id = t.customer_qbo_id
      WHERE t.txn_type = 'Invoice'
        AND NOT EXISTS (SELECT 1 FROM project_milestone m WHERE m.project_id = p.id AND m.qbo_invoice_id = t.qbo_id)
      ORDER BY t.txn_date NULLS LAST, length(t.qbo_id), t.qbo_id`,
  );
  let added = 0;
  for (const inv of invoices) {
    // A planned milestone of the same amount is the one this invoice bills.
    const planned = await query(
      `UPDATE project_milestone SET qbo_invoice_id = $2, invoice_on = COALESCE(invoice_on, $4::date),
              expected_on = COALESCE(expected_on, $5::date), updated_at = now()
        WHERE id = (SELECT id FROM project_milestone
                     WHERE project_id = $1 AND qbo_invoice_id IS NULL AND amount = $3
                     ORDER BY seq, id LIMIT 1)
        RETURNING id`,
      [inv.project_id, inv.qbo_id, inv.total ?? 0, inv.txn_date, inv.due_date],
    );
    if (planned.length) continue;
    const row = await query(
      `INSERT INTO project_milestone (project_id, seq, name, amount, invoice_on, expected_on, qbo_invoice_id, origin)
       SELECT $1, COALESCE((SELECT max(seq) FROM project_milestone WHERE project_id = $1), 0) + 10,
              $2, $3, $4::date, $5::date, $6, 'invoice'
       ON CONFLICT (project_id, qbo_invoice_id) WHERE qbo_invoice_id IS NOT NULL DO NOTHING
       RETURNING id`,
      [inv.project_id, `Invoice ${inv.doc_number ?? inv.qbo_id}`, inv.total ?? 0, inv.txn_date, inv.due_date, inv.qbo_id],
    );
    added += row.length;
  }
  return added;
}

let lastRun = 0;

/**
 * Bring the registry up to date. Safe to call often: `maxAgeMs` skips a pass
 * when one ran that recently in this process. Never throws.
 */
export async function ensureProjectsRegistered(maxAgeMs = 0): Promise<RegistrySummary> {
  const none: RegistrySummary = { created: 0, linked: 0, budgeted: 0, changeOrders: 0, milestones: 0 };
  if (maxAgeMs && Date.now() - lastRun < maxAgeMs) return none;
  try {
    if (!(await linesReady())) return none;
    lastRun = Date.now();
    const created = await createMissingProjects();
    const linked = await linkScopeProjects();
    const changeOrders = await contractsAndChangeOrders();
    const budgeted = await seedBudgets();
    const milestones = await milestonesFromInvoices();
    return { created, linked, budgeted, changeOrders, milestones };
  } catch (error) {
    console.error("[finance] the project registry was not brought up to date:", (error as Error).message);
    return none;
  }
}
