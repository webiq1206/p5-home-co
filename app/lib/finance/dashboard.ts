import { acceptedCosts, remainingReserve, ownerRole, type AcceptedCosts } from "./accepted-costs.ts";
import {sharedLineSql} from "./qbo/shared-cost.ts";
import {openOrderBalances,type OrderBalances} from "./qbo/lines.ts";
import { currentFinanceAccounts } from "./qbo/balance.ts";
import { laborLine, laborTotals, drawPayroll, type Labor } from "./p5-labor.ts";
/**
 * Loads the figures the dashboard shows and hands them to the pure engine
 * (`position.ts`). Read only: nothing here writes, and every figure comes from
 * the QuickBooks read model, the scope platform or the registry tables, so a
 * page can always say where a number came from.
 */

import { budgetMargin } from "./overhead.ts";
import { costTarget,internalTarget,type CostTarget } from "./cost-target.ts";
import { readTradePlan, type TradePlan } from "./trade-plan.ts";
import { officePlan, officeAllocation, type OfficePlan } from "./office-budget.ts";
import {refreshedJob} from "./project-refresh.ts";
import {projectBooks,type SalesDoc} from "./project-books.ts";
import {projectLink,storedBudget} from "./qbo/project-budget.ts";
import { query, queryOne } from "../db.ts";
import { forecastWeeks, type ForecastItem, type ForecastWeek } from "./aging.ts";
import { roundMoney, taxReserveRequirement } from "./engines.ts";
import {
  companyPosition, healthOf, lineFinancials, liabilityBreakdown, marginWarnings, matchCostToLine,
  OWNER_PAY_ACCOUNT, PAYROLL_ACCOUNT, paymentCoverage, projectFinancials, summarisePnl,
  type CompanyPosition, type CostMatch, type Coverage, type Health, type LiabilityBreakdown,
  type LineProgress, type LineResult, type MarginWarning, type PnlSummary, type ProjectResult,
} from "./position.ts";
import { storedProfitAndLoss } from "./qbo/reports.ts";
import { cashPosition, ytdNetIncomeApprox, type CashPosition } from "./reporting.ts";
import type { FinanceSettings } from "./settings.ts";

const n = (v: unknown): number => Number(v ?? 0);
const today = (): string => new Date().toISOString().slice(0, 10);

// ---------------------------------------------------------------------------
// One project
// ---------------------------------------------------------------------------

export type ProjectHead = {
  receipt?: AcceptedCosts;
  id: number; p5Id: string; name: string; division: string; projectType: string; status: string;
  qboCustomerId: string | null; scopeProjectId: number | null; jobClass: string | null;
  contract: number; originalBudget: number; currentBudget: number; etc: number | null;
  etcUpdatedAt?: string | null; fundingBuffer?: number;
  contractType?:string; targetGrossPct: number | null; targetNetPct: number | null;
  ownerLaborBudget?: number; office?:OfficePlan|null; tradeDraft?:TradePlan|null;
  otherCostRate: number | null; otherCostAmount: number | null;
  plannedStart: string | null; plannedCompletion: string | null;
};

export type CostRow = {
  itemId?:string|null; accountId?:string|null;
  key: string; txnType: string; qboId: string; lineNo: number; date: string | null;
  vendorId: string | null; vendor: string | null; docNumber: string | null;
  description: string | null; itemName: string | null; className: string | null; accountName: string | null;
  amount: number; paid: number; unpaid: number; committed: number;
  match: CostMatch;
};

export type BudgetLineView = LineResult & {
  id: number; sort: number; origin: string; division: string; costCode: string | null; title: string;
  scope: string | null; quantity: number | null; unit: string | null; laborHours: number | null;
  p5Labor?: Labor; internal: boolean; vendorId: string | null; vendorName: string | null;
  startsOn: string | null; endsOn: string | null; progress: LineProgress;
  revisedCost: number | null; projectedEntry: number | null;
  costs: CostRow[];
};

export type DivisionView = {
  code: string; lines: BudgetLineView[];
  price: number; budget: number; actual: number; committed: number; projected: number; variance: number;
  /** Costs QuickBooks places in this division that no single line claims. */
  loose: CostRow[];
};

export type MilestoneView = {
  id: number; seq: number; name: string; requirements: string | null; amount: number;
  invoiceOn: string | null; expectedOn: string | null; qboInvoiceId: string | null; docNumber: string | null;
  invoiceStatus: "not invoiced" | "invoiced" | "part paid" | "paid";
  received: number; open: number;
  expensesToReach: number | null; internalLabor: number | null; projectedProfit: number | null;
  origin: string;
};

export type ChangeOrderView = {
  id: number; number: string; title: string; price: number; cost: number;
  status: "pending" | "approved" | "rejected"; decidedOn: string | null; note: string | null; qboEstimateId: string | null;
};

export type ProjectView = {
  target?:CostTarget;
  head: ProjectHead;
  result: ProjectResult;
  /** A validated QuickBooks projection drives EAC, including matched P5 line adjustments. */
  liveCost?: boolean;
  lines: BudgetLineView[];
  divisions: DivisionView[];
  unassigned: CostRow[];
  costs: CostRow[];
  changeOrders: ChangeOrderView[];
  milestones: MilestoneView[];
  coverage: Coverage;
  warnings: MarginWarning[];
  health: Health;
  laborHours: number;
  /** Lines the scope priced with no internal cost: their budget is unknown until entered. */
  linesWithoutBudget: number;
  labor: ReturnType<typeof laborTotals>;
  allocation: ReturnType<typeof officeAllocation>;
  plan: ReturnType<typeof budgetMargin> | null;
  books?:ReturnType<typeof projectBooks> & {currentLink?:boolean;connected:boolean;projectsEnabled:boolean;stale:boolean;project:string;last:string;mapVersion:string;parentQuotes:ReturnType<typeof projectBooks>["quotes"];budgetId:string};
};

// A finance-only database can lack the estimating subsystem. In that
// case there is no authoritative version and the existing job terms apply.
async function headCols() {
  const scopes = await queryOne<{available:boolean}>(`SELECT
    to_regclass('scope_version') IS NOT NULL AND to_regclass('scope_estimate') IS NOT NULL AS available`);
  return `id, p5_id, name, division, project_type, contract_type, status, qbo_customer_id, scope_project_id, job_class,
  contract_amount, original_budget, current_budget, etc_amount, etc_updated_at, funding_buffer, target_gp_pct, target_net_pct,
  other_cost_rate, other_cost_amount, planned_start::text, planned_completion::text,
  ${scopes?.available ? `(SELECT v.pricing::text FROM scope_version v WHERE v.id=p5_project.budget_version_id AND v.project_id=p5_project.scope_project_id
    AND v.pricing #>> '{netPricing,costBasis}' = 'direct-owner'
    AND EXISTS (SELECT 1 FROM scope_estimate e WHERE e.version_id=v.id
      AND e.project_id=p5_project.scope_project_id AND e.txn_status IN ('Accepted','Closed')
      AND e.qbo_estimate_id = (SELECT t.qbo_id FROM qbo_txn t
        WHERE t.txn_type='Estimate' AND t.customer_qbo_id=p5_project.qbo_customer_id
          AND t.raw->>'TxnStatus' IN ('Accepted','Closed')
        ORDER BY t.txn_date NULLS LAST,length(t.qbo_id),t.qbo_id LIMIT 1)))` : "NULL::text"} AS accepted_pricing,
  (SELECT s.value::text FROM setting s WHERE s.key = 'finance.tradeDraft.' || p5_project.id::text) AS trade_draft,
  (SELECT s.value::text FROM setting s WHERE s.key = 'finance.officeHours.' || p5_project.id::text) AS office_budget,
  (SELECT s.value->>'amount' FROM setting s WHERE s.key = 'finance.ownerLabor.' || p5_project.id::text) AS owner_labor_budget`;
}

type HeadRow = Record<string, string | null> & { etc_updated_at: Date | null };

function head(r: HeadRow): ProjectHead {
  const receipt=acceptedCosts(r.accepted_pricing);
  return {
    id: n(r.id), p5Id: r.p5_id ?? "", name: r.name ?? "", division: r.division ?? "",
    projectType: r.project_type ?? "", contractType:r.contract_type??"", status: r.status ?? "",
    qboCustomerId: r.qbo_customer_id, scopeProjectId: r.scope_project_id === null ? null : n(r.scope_project_id),
    jobClass: r.job_class, contract: n(r.contract_amount), originalBudget: n(r.original_budget),
    currentBudget: n(r.current_budget), etc: r.etc_updated_at ? n(r.etc_amount) : null,
    etcUpdatedAt:r.etc_updated_at?new Date(r.etc_updated_at).toISOString():null, fundingBuffer:n(r.funding_buffer),
    targetGrossPct: r.target_gp_pct === null ? null : n(r.target_gp_pct),
    targetNetPct: r.target_net_pct === null ? null : n(r.target_net_pct),
    ownerLaborBudget: n(r.owner_labor_budget), office:officePlan(r.office_budget), tradeDraft:readTradePlan(r.trade_draft),
    otherCostRate: r.other_cost_rate === null ? null : n(r.other_cost_rate),
    otherCostAmount: r.other_cost_amount === null ? null : n(r.other_cost_amount),
    plannedStart: r.planned_start, plannedCompletion: r.planned_completion,
    ...(receipt ? {receipt, targetNetPct:receipt.netPct, targetGrossPct:receipt.grossPct, otherCostRate:receipt.rate} : {}),
  };
}

const EXPENSE_TYPES = new Set(["Cost of Goods Sold", "Expense", "Other Expense"]);

async function costRows(customerId: string, laborRate: number, projectId:string,orders:OrderBalances,ownerRate?:number): Promise<{ rows: Omit<CostRow, "match">[]; hours: number }> {
  const lines = await query<{
    txn_type: string; qbo_id: string; line_no: number; txn_date: string | null; description: string | null;
    item_qbo_id:string|null; account_qbo_id:string|null; item_name: string | null; class_name: string | null; account_name: string | null; amount: string;
    vendor_id: string | null; vendor: string | null; doc_number: string | null;
    total: string | null; balance: string | null; po_status: string | null; account_type: string | null;
  }>(
    `SELECT l.txn_type, l.qbo_id, l.line_no, l.txn_date::text, l.description, l.item_qbo_id,l.account_qbo_id,l.item_name, l.class_name,
            COALESCE(l.account_name, a.name) AS account_name, l.amount,
            COALESCE(l.vendor_qbo_id, t.vendor_qbo_id) AS vendor_id, v.display_name AS vendor, t.doc_number,
            t.total, t.balance, t.po_status, a.account_type
       FROM qbo_txn_line l
       JOIN qbo_txn t ON t.txn_type = l.txn_type AND t.qbo_id = l.qbo_id
       LEFT JOIN qbo_vendor v ON v.qbo_id = COALESCE(l.vendor_qbo_id, t.vendor_qbo_id)
       LEFT JOIN qbo_account a ON a.qbo_id = l.account_qbo_id
      WHERE (l.customer_qbo_id = $1 OR (l.customer_qbo_id IS NULL AND $2::text<>'' AND
        t.raw->'Line'->(l.line_no::int-1)->'ProjectRef'->>'value'=$2 AND
        NOT EXISTS (SELECT 1 FROM jsonb_array_elements(t.raw->'Line') q
                     WHERE q->>'DetailType' IN ('SubTotalLineDetail','GroupLineDetail','DescriptionOnly'))))
        AND l.txn_type IN ('Bill','Purchase','VendorCredit','PurchaseOrder','JournalEntry')
      ORDER BY l.txn_date NULLS LAST, l.qbo_id, l.line_no`,
    [customerId,projectId],
  );
  const rows: Omit<CostRow, "match">[] = [];
  for (const l of lines) {
    const order=l.txn_type==="PurchaseOrder"?orders.get(l.qbo_id+":"+l.line_no):undefined;
    const amount = order?.amount??n(l.amount);
    if (!amount) continue;
    let paid = 0, unpaid = 0, committed = 0;
    if (l.txn_type === "PurchaseOrder") {
      if (l.po_status !== "Open") continue;
      committed = amount;
    } else if (l.txn_type === "JournalEntry") {
      // Only the expense side of an entry is a job cost; the other side is its balancing account.
      if (!EXPENSE_TYPES.has(l.account_type ?? "")) continue;
      paid = amount;
    } else if (l.txn_type === "Bill") {
      const total = n(l.total);
      const share = total > 0 ? Math.min(1, Math.max(0, n(l.balance) / total)) : 0;
      unpaid = roundMoney(amount * share);
      paid = roundMoney(amount - unpaid);
    } else {
      paid = amount;
    }
    rows.push({
      itemId:l.item_qbo_id,accountId:l.account_qbo_id,
      key: `${l.txn_type}:${l.qbo_id}:${l.line_no}`, txnType: l.txn_type, qboId: l.qbo_id, lineNo: l.line_no,
      date: l.txn_date, vendorId: l.vendor_id, vendor: l.vendor, docNumber: l.doc_number,
      description: l.description, itemName: l.item_name, className: l.class_name, accountName: l.account_name,
      amount, paid, unpaid, committed,
    });
  }
  let hours = 0;
  const time = await query<{
    qbo_id: string; txn_date: string | null; worker_name: string | null; item_name: string | null; service_id: string | null;
    class_name: string | null; hours: string; cost_rate: string | null; description: string | null;
  }>(
    `SELECT qbo_id, txn_date::text, worker_name, item_name, class_name, hours, cost_rate, description, raw #>> '{ItemRef,value}' AS service_id
       FROM qbo_time_activity WHERE customer_qbo_id = $1 ORDER BY txn_date NULLS LAST, qbo_id`,
    [customerId],
  ).catch(() => []);
  for (const t of time) {
    const h = n(t.hours);
    hours += h;
    const office = ownerRole(t.service_id,t.item_name);
    const fallback = office ? ownerRate ?? laborRate : laborRate;
    const cost = roundMoney(h * (t.cost_rate === null ? fallback : n(t.cost_rate)));
    if (!cost) continue;
    rows.push({
      ...(ownerRate ? {itemId:t.service_id} : {}),
      key: `TimeActivity:${t.qbo_id}:1`, txnType: "TimeActivity", qboId: t.qbo_id, lineNo: 1, date: t.txn_date,
      vendorId: null, vendor: t.worker_name, docNumber: null,
      description: [`${h} hours`, t.description].filter(Boolean).join(": "),
      itemName: t.item_name, className: t.class_name, accountName: "Internal labor",
      amount: cost, paid: cost, unpaid: 0, committed: 0,
    });
  }
  return { rows, hours: roundMoney(hours) };
}

async function revenue(customerId: string): Promise<{ invoiced: number; collected: number }> {
  const row = await queryOne<{ invoiced: string; open: string; credits: string; unapplied: string }>(
    `SELECT COALESCE(SUM(total)   FILTER (WHERE txn_type='Invoice'), 0) AS invoiced,
            COALESCE(SUM(balance) FILTER (WHERE txn_type='Invoice'), 0) AS open,
            COALESCE(SUM(total)   FILTER (WHERE txn_type='CreditMemo'), 0) AS credits,
            COALESCE(SUM((raw->>'UnappliedAmt')::numeric) FILTER (WHERE txn_type='Payment'), 0) AS unapplied
       FROM qbo_txn WHERE customer_qbo_id = $1`,
    [customerId],
  );
  const invoiced = roundMoney(n(row?.invoiced) - n(row?.credits));
  // Paid on invoices, plus money received and not yet applied to one (a deposit taken before the invoice).
  const collected = roundMoney(n(row?.invoiced) - n(row?.open) + n(row?.unapplied));
  return { invoiced, collected };
}

export async function buildProject(h: ProjectHead, settings: FinanceSettings,orders?:OrderBalances): Promise<ProjectView> {
  const balances=orders??await openOrderBalances();
  const laborRate = settings.internalLabor?.costRatePerHour ?? 0;
  const identity=h.qboCustomerId?await projectLink(h.qboCustomerId):null;
  const [budgetRows, assignments, cos, ms, cost, rev] = await Promise.all([
    query<Record<string, string | null> & { internal: boolean; id: string }>(
      `SELECT id, sort, origin, division, cost_code, title, scope, quantity, unit, price, original_cost, revised_cost,
              projected_cost, labor_hours, internal, vendor_qbo_id, vendor_name, starts_on::text, ends_on::text, progress,
              (SELECT (s.value -> project_budget_line.id::text)::text FROM setting s
                WHERE s.key='finance.laborLines.' || project_budget_line.project_id::text) AS p5_split
         FROM project_budget_line WHERE project_id = $1 ORDER BY division, sort, id`, [h.id]),
    query<{ txn_type: string; qbo_id: string; line_no: number; budget_line_id: string }>(
      `SELECT a.txn_type, a.qbo_id, a.line_no, a.budget_line_id FROM project_cost_assignment a
         JOIN project_budget_line b ON b.id = a.budget_line_id WHERE b.project_id = $1`, [h.id]),
    query<Record<string, string | null>>(
      `SELECT id, number, title, price, cost, status, decided_on::text, note, qbo_estimate_id
         FROM project_change_order WHERE project_id = $1 ORDER BY created_at, id`, [h.id]),
    query<Record<string, string | null>>(
      `SELECT m.id, m.seq, m.name, m.requirements, m.amount, m.invoice_on::text, m.expected_on::text, m.qbo_invoice_id,
              m.expenses_to_reach, m.internal_labor, m.origin, t.doc_number, t.total, t.balance, t.due_date::text AS due_date
         FROM project_milestone m
         LEFT JOIN qbo_txn t ON t.txn_type = 'Invoice' AND t.qbo_id = m.qbo_invoice_id
        WHERE m.project_id = $1
        ORDER BY COALESCE(m.expected_on, m.invoice_on) NULLS LAST, m.seq, m.id`, [h.id]),
    h.qboCustomerId ? costRows(h.qboCustomerId, laborRate,identity?.project??"",balances,h.receipt?.ownerUnitCost) : Promise.resolve({ rows: [], hours: 0 }),
    h.qboCustomerId ? revenue(h.qboCustomerId) : Promise.resolve({ invoiced: 0, collected: 0 }),
  ]);

  const matchLines = budgetRows.map((b) => ({
    id: n(b.id), title: b.title, costCode: b.cost_code, division: b.division ?? "01", vendorId: b.vendor_qbo_id,
  }));
  const chosen = new Map(assignments.map((a) => [`${a.txn_type}:${a.qbo_id}:${a.line_no}`, n(a.budget_line_id)]));
  const costs: CostRow[] = cost.rows.map((c) => ({ ...c, match: matchCostToLine(c, matchLines, chosen.get(c.key),
    h.receipt && c.txnType==="TimeActivity" ? ownerRole(c.itemId,c.itemName) : undefined) }));

  const byLine = new Map<number, CostRow[]>();
  const unassigned: CostRow[] = [];
  for (const c of costs) {
    if (c.match.lineId) byLine.set(c.match.lineId, [...(byLine.get(c.match.lineId) ?? []), c]);
    else unassigned.push(c);
  }
  const total = (list: CostRow[], pick: (c: CostRow) => number): number => roundMoney(list.reduce((a, c) => a + pick(c), 0));

  const lines: BudgetLineView[] = budgetRows.map((b) => {
    const mine = byLine.get(n(b.id)) ?? [];
    const progress = (b.progress as LineProgress) ?? "upcoming";
    const result = lineFinancials({
      price: n(b.price),
      originalCost: b.original_cost === null ? null : n(b.original_cost),
      revisedCost: b.revised_cost === null ? null : n(b.revised_cost),
      projectedCost: b.projected_cost === null ? null : n(b.projected_cost),
      paid: total(mine, (c) => c.paid), unpaid: total(mine, (c) => c.unpaid), committed: total(mine, (c) => c.committed),
      // Money spent on a line nobody has marked started means it has started.
      progress: progress === "upcoming" && mine.some((c) => c.paid || c.unpaid) ? "in_progress" : progress,
    });
    const p5Labor = laborLine({
      title:b.title??"", code:b.cost_code, tagged:b.origin==="manual" && b.internal,
      vendor:!!(b.vendor_name || b.vendor_qbo_id), budget:result.budget,
      remaining:result.remaining, committed:result.committed, time:total(mine.filter(c=>c.txnType==="TimeActivity"),c=>c.paid+c.unpaid),
      saved:b.p5_split ? JSON.parse(b.p5_split) : null,
    });
    return {
      ...result, p5Labor,
      id: n(b.id), sort: n(b.sort), origin: b.origin ?? "manual", division: b.division ?? "01", costCode: b.cost_code,
      title: b.title ?? "", scope: b.scope, quantity: b.quantity === null ? null : n(b.quantity), unit: b.unit,
      laborHours: b.labor_hours === null ? null : n(b.labor_hours), internal: p5Labor.internal,
      vendorId: b.vendor_qbo_id, vendorName: b.vendor_name, startsOn: b.starts_on, endsOn: b.ends_on, progress,
      revisedCost: b.revised_cost === null ? null : n(b.revised_cost),
      projectedEntry: b.projected_cost === null ? null : n(b.projected_cost),
      costs: mine,
    };
  });

  const codes = [...new Set([...lines.map((l) => l.division), ...unassigned.map((c) => c.match.division).filter((d): d is string => !!d)])].sort();
  const divisions: DivisionView[] = codes.map((code) => {
    const own = lines.filter((l) => l.division === code);
    const loose = unassigned.filter((c) => c.match.division === code);
    const s = (pick: (l: BudgetLineView) => number): number => roundMoney(own.reduce((a, l) => a + pick(l), 0));
    const looseCost = total(loose, (c) => c.paid + c.unpaid);
    const looseCommitted = total(loose, (c) => c.committed);
    const budget = s((l) => l.budget ?? 0);
    const projected = roundMoney(s((l) => l.projected) + looseCost + looseCommitted);
    return {
      code, lines: own, loose, price: s((l) => l.price), budget,
      actual: roundMoney(s((l) => l.actual) + looseCost), committed: roundMoney(s((l) => l.committed) + looseCommitted),
      projected, variance: roundMoney(budget - projected),
    };
  });

  let changeOrders: ChangeOrderView[] = cos.map((c) => ({
    id: n(c.id), number: c.number ?? "", title: c.title ?? "", price: n(c.price), cost: n(c.cost),
    status: (c.status as ChangeOrderView["status"]) ?? "pending", decidedOn: c.decided_on, note: c.note, qboEstimateId: c.qbo_estimate_id,
  }));
  let refreshed:ReturnType<typeof refreshedJob>|undefined;

  // Read the same transaction snapshot used for the project. Parent-only estimates
  // are candidates for review, never contracts for every sibling project.
  let books:ProjectView["books"];
  if(h.qboCustomerId&&identity){
    const link=identity;
    const [sales,native,stamp,mapping]=await Promise.all([
      query<SalesDoc & {customer_qbo_id:string}>(`SELECT txn_type,qbo_id,doc_number,customer_qbo_id,total,balance,raw
        FROM qbo_txn WHERE (customer_qbo_id=$1 AND txn_type IN ('Estimate','Invoice','CreditMemo','Payment'))
        OR (customer_qbo_id=$2 AND txn_type='Payment')
        OR (customer_qbo_id=$2 AND txn_type='Estimate' AND raw->>'TxnStatus'='Pending' AND raw#>>'{ProjectRef,value}' IS NULL)
        ORDER BY txn_date, qbo_id`,[h.qboCustomerId,link.parent||null]),
      storedBudget(link),
      queryOne<{last:string}>(`SELECT max(stamp) AS last FROM (
         SELECT finished_at AS stamp FROM qbo_sync_run WHERE status='succeeded'
         UNION ALL SELECT synced_at FROM qbo_report WHERE report_key=$1) checks`,["project-check:"+link.realm+":"+link.customer]),
      queryOne<{id:string;next:Record<string,string>}>(`SELECT id::text,next FROM finance_audit
        WHERE object_kind='job_line_matches' AND object_id=$1 ORDER BY id DESC LIMIT 1`,
        [[link.realm,link.customer,h.id].join(":")])
    ]);
    const own=sales.filter(d=>d.customer_qbo_id===h.qboCustomerId);
    const parent=sales.filter(d=>d.customer_qbo_id!==h.qboCustomerId);
    const parentPayments=parent.filter(x=>x.txn_type==="Payment").map(x=>({...x,
        raw:{...x.raw,UnappliedAmt:0},total:String(Number(x.total)-Number(x.raw.UnappliedAmt??0))}));
    const last=stamp?.last?new Date(stamp.last).toISOString():"";
    const stale=!link.connected||!last||Date.now()-Date.parse(last)>36*3600000;
    const docs=[...own,...parentPayments];
    const load=(providerCosts:boolean)=>projectBooks(docs,costs,lines,native,h.status==="Closed",mapping?.next??{},providerCosts);
    const source=load(true);
    refreshed=refreshedJob(h,changeOrders,link,stale,own,source);
    changeOrders=refreshed.changes;
    books={...(refreshed.cost||!lines.length?source:load(false)),mapVersion:mapping?.id??"0",
      currentLink:!!(link.currentSync&&link.uniqueLeaf&&!link.budgetFailures),
      connected:link.connected,projectsEnabled:!!link.projectsEnabled,project:link.project,budgetId:native?.id||link.budget||"",last,stale:stale||!!link.budgetFailures,
      parentQuotes:projectBooks(parent,[],[]).quotes};
    rev.collected=(books.received+books.unapplied)/100;
  }
  const approved = changeOrders.filter((c) => c.status === "approved");
  const pending = changeOrders.filter((c) => c.status === "pending");
  const approvedPrice = roundMoney(approved.reduce((a, c) => a + c.price, 0));
  const labor = laborTotals(lines.map(l=>l.p5Labor!),h.ownerLaborBudget);
  const receipt=h.receipt;
  const allocation = receipt
    ? {basis:"Owner cost in direct lines",hours:receipt.ownerHours,total:receipt.ownerCost,credit:receipt.ownerCost,adjustment:0}
    : officeAllocation(h.office,labor.salary);
  const imported=refreshed?.cost;
  const liveCost=imported?.projected!=null&&!books?.stale&&(lines.length>0||h.etc===null);
  const result = projectFinancials({
    contract: refreshed?.contract??h.contract,
    quickBooksCost: imported,
    approvedChangePrice: approvedPrice,
    pendingChangePrice: roundMoney(pending.reduce((a, c) => a + c.price, 0)),
    fallbackOriginalBudget: h.originalBudget||h.currentBudget||imported?.budget||0,
    // Without budget lines an approved change order's cost still belongs in the budget.
    fallbackCurrentBudget: lines.length ? h.currentBudget : roundMoney((h.currentBudget || h.originalBudget) + approved.reduce((a, c) => a + c.cost, 0)),
    lines,
    unassigned: {
      paid: total(unassigned, (c) => c.paid), unpaid: total(unassigned, (c) => c.unpaid), committed: total(unassigned, (c) => c.committed),
    },
    estimateToComplete: h.etc,
    invoiced: rev.invoiced, collected: rev.collected,
    otherCostRate: receipt?.rate ?? 0, otherCostAmount: receipt ? 0 : h.otherCostAmount ?? 0,
    ...(receipt ? {receipt, closed:h.status==="Closed"} : {officeAdjustment:allocation?.adjustment ?? null}),
    targetGrossPct: receipt?.grossPct ?? null, targetNetPct: receipt?.netPct ?? internalTarget(h.targetNetPct),
  });

  if(books)result.outstanding=books.outstanding/100;
  const milestones: MilestoneView[] = ms.map((m) => {
    const invoiced = m.qbo_invoice_id !== null && m.total !== null;
    const open = invoiced ? n(m.balance) : n(m.amount);
    const amount = invoiced ? n(m.total) : n(m.amount);
    const expenses = m.expenses_to_reach === null ? null : n(m.expenses_to_reach);
    const labor = m.internal_labor === null ? null : n(m.internal_labor);
    return {
      id: n(m.id), seq: n(m.seq), name: m.name ?? "", requirements: m.requirements, amount,
      invoiceOn: m.invoice_on, expectedOn: m.expected_on ?? m.due_date, qboInvoiceId: m.qbo_invoice_id, docNumber: m.doc_number,
      invoiceStatus: !invoiced ? "not invoiced" : open <= 0 ? "paid" : open < amount ? "part paid" : "invoiced",
      received: invoiced ? roundMoney(amount - open) : 0, open,
      expensesToReach: expenses, internalLabor: labor,
      projectedProfit: expenses === null ? null : roundMoney(amount - expenses - (labor ?? 0)),
      origin: m.origin ?? "manual",
    };
  });

  // The next money in: the earliest milestone not fully paid. With no schedule, whatever is left to collect.
  const nextMs = milestones.find((m) => m.invoiceStatus !== "paid" && m.open > 0);
  const next = nextMs
    ? { amount: nextMs.open, expectedOn: nextMs.expectedOn }
    : result.remainingToCollect > 0 ? { amount: result.remainingToCollect, expectedOn: null } : null;
  const dated = lines.filter((l) => l.startsOn && l.progress !== "complete");
  const scheduled = next?.expectedOn && dated.length
    ? roundMoney(dated.filter((l) => (l.startsOn as string) <= (next.expectedOn as string)).reduce((a, l) => a + l.remaining, 0))
    : null;
  const coverage = paymentCoverage({
    jobCash: result.jobCash, unpaidBills: result.unpaidCost, remainingCost: result.remainingCost,
    remainingToBill: result.remainingToCollect, next,
    entered: nextMs?.expensesToReach ?? null, scheduled,
  });

  const invalidLabor = labor.invalid || labor.salary > result.revisedBudget || (allocation?.credit ?? 0) > result.estimateAtCompletion;
  const separateReview = receipt && receipt.floorPct < 15 && approved.length>0;
  const expenseConflict = !!receipt && (h.otherCostAmount??0)!==0;
  const unmatchedTime = !!receipt && unassigned.some(c=>c.txnType==="TimeActivity");
  const officeTimePaid = receipt ? total(costs.filter(c=>c.txnType==="TimeActivity" &&
    lines.some(l=>l.id===c.match.lineId && l.p5Labor?.covered)),c=>c.paid+c.unpaid) : 0;
  const budgetReserve=receipt && h.status!=="Closed"
    ? remainingReserve(receipt,result.revisedBudget,false) : 0;
  const target=costTarget({
    contract:result.revisedContract,contractType:h.contractType,target:h.targetNetPct,office:h.office,
    receipt,reserve:result.remainingReserve,draft:h.tradeDraft,fixed:receipt?result.companyCost:h.otherCostAmount??0,
    posted:roundMoney(result.actualCost-Math.min(receipt?.ownerCost??0,officeTimePaid)),committed:result.committed,
    forecast:separateReview||unmatchedTime||expenseConflict||imported?.projected===null||invalidLabor||result.projectedNetPct===null||(!liveCost&&lines.some(l=>l.budget===null))?null:
      roundMoney(result.estimateAtCompletion+result.companyCost+(result.remainingReserve??0)),
    baseline:roundMoney(result.revisedBudget+result.companyCost+budgetReserve)
  });
  if (target.forecast===null) result.projectedNetPct = null;
  const plan = result.projectedNetPct === null ? null : budgetMargin(result.revisedContract, roundMoney(result.revisedBudget+budgetReserve), result.companyCost);
  const warnings = marginWarnings(result,receipt?.floorPct);
  if(costs.some(c=>c.txnType==="PurchaseOrder"&&balances.get(c.qboId+":"+c.lineNo)?.review))
    warnings.push({level:"watch",text:"Check open purchase orders against the linked bills. Unverified amounts remain reserved."});
  if (!receipt && (!allocation || invalidLabor)) warnings.unshift({level:"watch", text:h.office?.draft?"Office hours are in draft. Check the three internal lines on Costs.":"Review hours and payroll already in the budget on Costs before using the job margin."});
  if(separateReview) warnings.unshift({level:"watch",text:"Review approved changes separately. The original cabinet terms cover supply only."});
  if(unmatchedTime) warnings.unshift({level:"watch",text:"Match the unassigned time to the correct budget line before using this margin."});
  if(expenseConflict) warnings.unshift({level:"watch",text:"Review the separate company charge against the approved allocation before using this margin."});
  if(receipt && invalidLabor) warnings.unshift({level:"watch",text:"Reconcile the included labor lines with the accepted budget before relying on the margin."});
  if (labor.review) warnings.push({level:"watch",text:"Check P5 labor on Costs. Mixed charges or new spending may require a revised split."});
  if (costs.some(c => c.match.how === "QuickBooks division (review)"))
    warnings.push({level:"watch", text:"Check provisional QuickBooks division matches on Costs. Split bills still need a trade breakdown."});
  if (lines.length && unassigned.length) warnings.push({level:"watch", text:"The forecast adds unmatched costs to line estimates. Check for overlap on Costs."});
  for(const text of refreshed?.review??[])warnings.unshift({level:"watch",text});
  if(imported){
    const saved=lines.length?roundMoney(lines.reduce((n,l)=>n+(l.budget??0),0)):h.currentBudget||h.originalBudget;
    if(saved&&saved!==imported.budget)warnings.unshift({level:"watch",text:"Using the current QuickBooks budget. Check scheduled costs against the saved P5 plan."});
    if(!lines.length&&h.etc!==null)warnings.unshift({level:"watch",text:"The budget follows QuickBooks. A manual estimate controls remaining costs."});
  }
  if(books?.complete&&!imported&&result.revisedBudget!==books.budget/100)
    warnings.unshift({level:"watch",text:"P5 budget differs from QuickBooks. Review the job budget before using margins."});
  if(books&&!liveCost&&(!result.revisedBudget||lines.some(l=>l.budget===null))){
    warnings.unshift({level:"watch",text:"Cost budget incomplete. Review QuickBooks line items before using margins."});
  }
  if(books?.native&&Date.now()-Date.parse(books.native.updated)>36*3600000)warnings.unshift({level:"watch",text:"QuickBooks project budget is over 36 hours old. Refresh the linked budget."});
  if (target.conflict) warnings.unshift({level:"watch",text:"Contract and worksheet prices differ. Review approved changes before relying on the margin."});
  if (target.excess) warnings.unshift({level:target.variance!==null && (result.projectedNetPct??100)<(receipt?.floorPct??15)?"bad":"watch",
    text:(target.variance!==null?"Forecast costs":"Known costs with planned office hours")+" exceed the "+target.pct+"% target limit by "+
      target.excess.toLocaleString("en-US",{style:"currency",currency:"USD"})+"."});
  if (coverage.short && result.remainingCost + result.unpaidCost > 0) {
    warnings.push({ level: "watch", text: "This job does not have the cash to reach its next customer payment." });
  }
  return {
    head: h, result, books, lines, divisions, unassigned, costs, changeOrders, milestones, coverage,
    liveCost,
    warnings, health: healthOf(warnings), laborHours: cost.hours,
    linesWithoutBudget: lines.filter((l) => l.budget === null).length,
    target, allocation, labor, plan,
  };
}

export async function loadProject(id: number, settings: FinanceSettings): Promise<ProjectView | null> {
  const row = await queryOne<HeadRow>(`SELECT ${await headCols()} FROM p5_project WHERE id = $1`, [id]);
  if (!row) return null;
  return buildProject(head(row), settings);
}

const OPEN_STATUSES = ["Draft", "Proposal", "Contract Pending", "Deposit Pending", "Ready to Start", "Active", "On Hold", "Substantial Completion", "Closeout"];

export async function loadPortfolio(settings: FinanceSettings, opts: { all?: boolean;orders?:OrderBalances } = {}): Promise<ProjectView[]> {
  const orders=opts.orders??await openOrderBalances();
  const rows = await query<HeadRow>(
    `SELECT ${await headCols()} FROM p5_project ${opts.all ? "" : "WHERE status = ANY($1)"}
      ORDER BY (status = 'Active') DESC, p5_id DESC`,
    opts.all ? [] : [OPEN_STATUSES],
  );
  const out: ProjectView[] = [];
  for (const r of rows) out.push(await buildProject(head(r), settings, orders));
  return out;
}

// ---------------------------------------------------------------------------
// The company
// ---------------------------------------------------------------------------

export async function loadPnl(): Promise<{ summary: PnlSummary; syncedAt: Date; accounts: { group: string; name: string; id: string | null; total: number; monthly: number }[] } | null> {
  const stored = await storedProfitAndLoss();
  if (!stored || !stored.report.periods.length) return null;
  const r = stored.report;
  const zero = r.periods.map(() => 0);
  const add = (test: RegExp): number[] =>
    r.accounts.filter((a) => a.group === "Expenses" && test.test(a.name))
      .reduce((acc, a) => acc.map((v, i) => v + (a.amounts[i] ?? 0)), zero);
  const summary = summarisePnl({
    periods: r.periods,
    income: r.totals.Income ?? zero,
    cogs: r.totals.COGS ?? zero,
    expenses: r.totals.Expenses ?? zero,
    netIncome: r.totals.NetIncome ?? zero,
    ownerPay: add(OWNER_PAY_ACCOUNT),
    payroll: add(PAYROLL_ACCOUNT),
  });
  const full = Math.max(1, summary.trailing.months);
  const accounts = r.accounts.map((a) => {
    // The same months the averages use: every full month from the first with activity.
    const slice = a.amounts.slice(Math.max(0, r.periods.length - 1 - summary.trailing.months), r.periods.length - 1);
    const total = roundMoney(slice.reduce((x, y) => x + y, 0));
    return { group: a.group, name: a.name, id: a.id, total, monthly: roundMoney(total / full) };
  }).filter((a) => a.total !== 0).sort((x, y) => Math.abs(y.total) - Math.abs(x.total));
  return { summary, syncedAt: stored.syncedAt, accounts };
}

export type Outlook = {
  weeks: ForecastWeek[];
  at30: number; at60: number; at90: number;
  lowest: { weekStart: string; closing: number };
  inflows: (ForecastItem & { source: string })[];
  outflows: (ForecastItem & { source: string })[];
  /** What the forecast could not date, and so left out, in words. */
  assumptions: string[];
};

export type CompanyView = {
  orderBalances?:OrderBalances;
  cash: CashPosition;
  liabilities: LiabilityBreakdown;
  position: CompanyPosition;
  pnl: Awaited<ReturnType<typeof loadPnl>>;
  projects: ProjectView[];
  openInvoices: number; overdueInvoices: number; openBills: number; overdueBills: number;
  ownerWeeklyPay: number; monthlyOwnerPay: number;
  taxReserveRequired: number; taxBasis: "report" | "cash approximation"; ytdNetIncome: number;
  outlook: Outlook;
  lastSync: { at: Date | null; status: string | null };
  /** What the figures cannot yet be trusted on, in words. */
  gaps: string[];
};

const addDays = (iso: string, days: number): string => {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};

export async function loadCompany(settings: FinanceSettings, options: { forecast?: boolean } = {}): Promise<CompanyView> {
  const [cash, pnl, balances, ar, ap, owners, sync, openInv, openBill, counts] = await Promise.all([
    cashPosition(),
    loadPnl(),
    currentFinanceAccounts(),
    queryOne<{ open: string; overdue: string }>(
      `SELECT COALESCE(SUM(balance),0) AS open, COALESCE(SUM(balance) FILTER (WHERE due_date < CURRENT_DATE),0) AS overdue
         FROM qbo_txn WHERE txn_type='Invoice' AND COALESCE(balance,0) > 0`),
    queryOne<{ open: string; overdue: string }>(
      `SELECT COALESCE(SUM(balance),0) AS open, COALESCE(SUM(balance) FILTER (WHERE due_date < CURRENT_DATE),0) AS overdue
         FROM qbo_txn WHERE txn_type='Bill' AND COALESCE(balance,0) > 0`),
    queryOne<{ weekly: string }>(`SELECT COALESCE(SUM(weekly_compensation),0) AS weekly FROM owner_record WHERE effective_to IS NULL`),
    queryOne<{ finished_at: Date | null; status: string }>(
      `SELECT finished_at, status FROM qbo_sync_run ORDER BY started_at DESC LIMIT 1`),
    query<{ qbo_id: string; doc_number: string | null; due_date: string | null; balance: string; name: string | null }>(
      `SELECT t.qbo_id, t.doc_number, t.due_date::text, t.balance, c.display_name AS name FROM qbo_txn t
         LEFT JOIN qbo_customer c ON c.qbo_id = t.customer_qbo_id
        WHERE t.txn_type='Invoice' AND COALESCE(t.balance,0) > 0`),
    query<{ qbo_id: string; doc_number: string | null; due_date: string | null; balance: string; name: string | null }>(
      `SELECT t.qbo_id, t.doc_number, t.due_date::text, t.balance, v.display_name AS name FROM qbo_txn t
         LEFT JOIN qbo_vendor v ON v.qbo_id = t.vendor_qbo_id
        WHERE t.txn_type='Bill' AND COALESCE(t.balance,0) > 0`),
    queryOne<{ unplaced: string; owners: string }>(
      `SELECT (SELECT count(*) FROM qbo_txn_line l
                  LEFT JOIN qbo_txn t ON t.txn_type=l.txn_type AND t.qbo_id=l.qbo_id
                  WHERE l.txn_type IN ('Bill','Purchase') AND l.amount<>0 AND l.customer_qbo_id IS NULL
                  AND l.account_qbo_id IN (SELECT qbo_id FROM qbo_account WHERE account_type = 'Cost of Goods Sold')
                  AND NOT ${sharedLineSql}) AS unplaced,
              (SELECT count(*) FROM owner_record WHERE effective_to IS NULL) AS owners`).catch(() => null),
  ]);

  const orders=await openOrderBalances();
  const portfolio = await loadPortfolio(settings, {all: options.forecast,orders});
  // Closed jobs retain real payable and receivable attribution. Keep historic
  // budgets out of the existing company position and overhead calculation.
  const projects = options.forecast ? portfolio.filter(p=>OPEN_STATUSES.includes(p.head.status)) : portfolio;
  const liabilities = liabilityBreakdown(balances.accounts.filter(a => a.liability).map((a) => ({
    qboId: a.qbo_id, name: a.name, accountType: a.account_type, subType: a.sub_type, balance: n(a.current_balance),
  })));

  const now = new Date();
  const year = now.getUTCFullYear();
  let ytdNetIncome: number;
  let taxBasis: CompanyView["taxBasis"] = "report";
  if (pnl) {
    ytdNetIncome = roundMoney(pnl.summary.months.filter((m) => m.label.includes(String(year))).reduce((a, m) => a + m.netIncome, 0));
  } else {
    ytdNetIncome = await ytdNetIncomeApprox(year);
    taxBasis = "cash approximation";
  }
  const taxReserveRequired = taxReserveRequirement(ytdNetIncome, settings);

  const ownerWeeklyPay = n(owners?.weekly);
  const monthlyOwnerPay = roundMoney((ownerWeeklyPay * 52) / 12);
  const inOverhead = pnl?.summary.monthlyOwnerPayInOverhead ?? 0;
  const position = companyPosition({
    cash,
    liabilities: liabilities.byGroup,
    openBills: n(ap?.open), openInvoices: n(ar?.open),
    projects: projects.map((p) => ({
      customerMoneyHeld: p.result.customerMoneyHeld, coverageSurplus: p.coverage.surplus,
      remainingCost: p.result.remainingCost, unpaidCost: p.result.unpaidCost, remainingToCollect: p.result.remainingToCollect,
    })),
    taxReserveRequired,
    minimumOperatingReserve: settings.reserves.minimumOperatingReserve,
    otherProtectedReserves: settings.reserves.otherProtectedReserves,
    monthlyOverhead: pnl?.summary.monthlyOverhead ?? 0,
    monthlyOwnerPayOutsideOverhead: Math.max(0, roundMoney(monthlyOwnerPay - inOverhead)),
    monthlyOwnerPay: Math.max(monthlyOwnerPay, inOverhead),
  });

  // Thirteen weeks: what is dated moves on its date; what is not is spread or left out, and said so.
  const start = today();
  const inflows: Outlook["inflows"] = openInv.map((i) => ({
    date: i.due_date ?? start, amount: n(i.balance), label: `Invoice ${i.doc_number ?? i.qbo_id}${i.name ? `, ${i.name}` : ""}`, source: "Open invoice",
  }));
  const outflows: Outlook["outflows"] = openBill.map((b) => ({
    date: b.due_date ?? start, amount: n(b.balance), label: `Bill ${b.doc_number ?? b.qbo_id}${b.name ? `, ${b.name}` : ""}`, source: "Open bill",
  }));
  const assumptions: string[] = [];
  let undatedMilestones = 0;
  let spreadJobs = 0;
  const weeklyPay = Math.min(position.monthlyBurn,Math.max(inOverhead,monthlyOwnerPay))*12/52;
  const payroll = Array.from({length:13},(_,w)=>({date:addDays(start,w*7),amount:roundMoney(weeklyPay)}));
  let salaryIncluded = 0;
  for (const p of projects) {
    for (const m of p.milestones) {
      if (m.invoiceStatus !== "not invoiced" || m.amount <= 0) continue;
      if (!m.expectedOn) { undatedMilestones += 1; continue; }
      inflows.push({ date: m.expectedOn, amount: m.amount, label: `${p.head.name}: ${m.name}`, source: "Planned milestone" });
    }
    const overlap = drawPayroll(payroll, p.head.plannedStart && p.head.plannedStart>start ? p.head.plannedStart : start,
      p.head.plannedCompletion || addDays(start,91), Math.min(p.labor.salaryOpen,Math.max(0,p.result.remainingCost-p.result.committed)));
    salaryIncluded += overlap;
    let offset=overlap;
    const toCome = roundMoney(p.result.remainingCost-overlap);
    if (toCome <= 0) continue;
    const dated = p.lines.filter((l) => l.startsOn && l.remaining > 0);
    let placed = 0;
    for (const l of dated) {
      const covered = Math.min(offset,l.p5Labor?.salaryOpen??0);
      offset=roundMoney(offset-covered);
      const amount=roundMoney(l.remaining-covered);
      if(amount>0)outflows.push({ date:l.startsOn, amount, label:`${p.head.name}: ${l.title}`, source:"Scheduled work" });
      placed += amount;
    }
    const rest = roundMoney(toCome - placed);
    if (rest > 0) {
      // Undated work is spread evenly to the planned completion, or over thirteen weeks when there is none.
      const end = p.head.plannedCompletion && p.head.plannedCompletion > start ? p.head.plannedCompletion : addDays(start, 91);
      const weeks = Math.max(1, Math.min(13, Math.ceil((Date.parse(end) - Date.parse(start)) / (7 * 86_400_000))));
      const total = Math.ceil((Date.parse(end) - Date.parse(start)) / (7 * 86_400_000));
      const each = roundMoney(rest / Math.max(1, total));
      for (let w = 0; w < weeks; w++) {
        outflows.push({ date: addDays(start, w * 7), amount: each, label: `${p.head.name}: remaining work`, source: "Spread evenly" });
      }
      spreadJobs += 1;
    }
  }
  if (salaryIncluded>0) assumptions.push("$"+roundMoney(salaryIncluded).toLocaleString("en-US")+" of budgeted P5 labor is included in scheduled owner pay.");
  const weeklyBurn = roundMoney((position.monthlyBurn * 12) / 52);
  if (weeklyBurn > 0) {
    for (let w = 0; w < 13; w++) {
      outflows.push({ date: addDays(start, w * 7), amount: weeklyBurn, label: "Overhead and owner pay", source: "Average of the last months" });
    }
  } else {
    assumptions.push("No overhead is in the forecast yet: the profit and loss report has not been read from QuickBooks.");
  }
  if (undatedMilestones) assumptions.push(`${undatedMilestones} planned payment${undatedMilestones === 1 ? " has" : "s have"} no expected date and ${undatedMilestones === 1 ? "is" : "are"} left out.`);
  if (spreadJobs) assumptions.push(`Remaining work on ${spreadJobs} job${spreadJobs === 1 ? "" : "s"} has no dates on its lines, so it is spread evenly to the planned completion (or over thirteen weeks).`);
  const unbilled = roundMoney(projects.reduce((a, p) => a + Math.max(0, p.result.remainingToBill - p.milestones.filter((m) => m.invoiceStatus === "not invoiced").reduce((x, m) => x + m.amount, 0)), 0));
  if (unbilled > 0) assumptions.push(`${unbilled.toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 })} of contract value is not on any payment schedule yet, so it is not counted as money coming in.`);

  const weeks = forecastWeeks(position.totalCash, inflows, outflows, 13, now);
  const lowest = weeks.reduce((a, w) => (w.closing < a.closing ? w : a), weeks[0]);
  const outlook: Outlook = {
    weeks, at30: weeks[3]?.closing ?? position.totalCash, at60: weeks[7]?.closing ?? position.totalCash,
    at90: weeks[12]?.closing ?? position.totalCash,
    lowest: { weekStart: lowest.weekStart, closing: lowest.closing },
    inflows, outflows, assumptions,
  };

  const gaps: string[] = [];
  if (!pnl) gaps.push("Profit and overhead have not been read from QuickBooks yet. Tap Update now.");
  if (!options.forecast && !projects.length) gaps.push("No open jobs yet. They appear by themselves from QuickBooks projects.");
  const noBudget = projects.filter((p) => p.result.revisedBudget === 0 && p.result.revisedContract > 0).length;
  if (!options.forecast && noBudget) gaps.push(`${noBudget} job${noBudget === 1 ? " has" : "s have"} no budget, so ${noBudget === 1 ? "its" : "their"} profit cannot be worked out. Open ${noBudget === 1 ? "it" : "each"} and set one.`);
  const noContract = projects.filter((p) => p.result.revisedContract === 0).length;
  if (!options.forecast && noContract) gaps.push(`${noContract} job${noContract === 1 ? " has" : "s have"} no contract amount. Mark the estimate accepted in QuickBooks, or enter it on the job.`);
  if (n(counts?.unplaced) > 0) gaps.push(`${n(counts?.unplaced)} cost ${n(counts?.unplaced) === 1 ? "line has" : "lines have"} no job or shared expense decision. Check the receipt before choosing a job or marking it shared.`);
  if (!counts) gaps.push("We couldn’t check missing jobs or owner records. Refresh before relying on these totals.");
  else if (n(counts.owners) === 0) gaps.push("Owner pay has not been entered yet (Company, then Owners).");
  if (!settings.reserves.minimumOperatingReserveConfirmed) gaps.push("The safety cushion has not been set, so it counts as zero.");
  if (!settings.taxReserve.rateConfirmedByCpa) gaps.push(`The tax set-aside uses ${Math.round(settings.taxReserve.rate * 100)}% of profit until the CPA confirms the rate.`);

  return {
    cash, liabilities, position, pnl, projects:portfolio,
    ...(options.forecast?{orderBalances:orders}:{}),
    openInvoices: n(ar?.open), overdueInvoices: n(ar?.overdue), openBills: n(ap?.open), overdueBills: n(ap?.overdue),
    ownerWeeklyPay, monthlyOwnerPay, taxReserveRequired, taxBasis, ytdNetIncome, outlook,
    lastSync: { at: sync?.finished_at ?? null, status: sync?.status ?? null },
    gaps,
  };
}

/** Where a QuickBooks record opens. */
export function qboLink(txnType: string, qboId: string): string | null {
  const page: Record<string, string> = {
    Bill: "bill", Purchase: "expense", PurchaseOrder: "purchaseorder", VendorCredit: "vendorcredit",
    Invoice: "invoice", Estimate: "estimate", JournalEntry: "journal", Payment: "recvpayment", CreditMemo: "creditmemo",
  };
  return page[txnType] ? `https://qbo.intuit.com/app/${page[txnType]}?txnId=${encodeURIComponent(qboId)}` : null;
}
