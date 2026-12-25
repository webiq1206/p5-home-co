/**
 * The daily financial report: one assembled snapshot of the company and
 * every active project, persisted per day so "what changed since yesterday"
 * is a diff of two stored reports, not a re-derivation of history.
 *
 * Accuracy rules (S139, S17 of the report brief):
 *  - every number comes from the synced QBO read model + the P5 registry;
 *  - a number that cannot be computed is reported as missing WITH the
 *    reason, never guessed (e.g. "No budget set");
 *  - overdue AR is never treated as cash;
 *  - when QBO is not connected the report says so instead of mailing
 *    stale figures as fresh.
 *
 * assembleDailyReport does the database work; the diff and health logic are
 * pure and unit-tested.
 */

import { validOffice, officeTotal, rateFor, totalHours, type OfficePlan } from "./office-budget.ts";
import { query, queryOne } from "../db.ts";
import { marginHealth, roundMoney } from "./engines.ts";
import { isQboConnected } from "./qbo/oauth.ts";
import { classifyInflows, openBills, openInvoices, cashPosition } from "./reporting.ts";
import { buildMoneyRun } from "./money-run.ts";
import type { FinanceSettings } from "./settings.ts";

// ---------------------------------------------------------------------------
// Types (persisted as the daily_report payload - keep them JSON-plain)
// ---------------------------------------------------------------------------

export type HealthLabel = "ON TRACK" | "WATCH" | "ACTION REQUIRED";

export type ReportTxn = {
  id: string;         // "Bill:123"
  type: string;
  date: string | null;
  total: number;
  counterparty: string | null;
};

export type ProjectCard = {
  p5Id: string;
  name: string;
  division: string;
  customer: string | null;
  qboCustomerId: string | null;
  status: string;
  contractValue: number;        // original + approved COs
  originalBudget: number;
  currentBudget: number;
  committed: number;            // open PO balances
  actualCost: number;           // bills + purchases on the project
  remainingBudget: number | null;   // null when no budget is set
  budgetUsedPct: number | null;
  invoiced: number;
  paymentsReceived: number;
  customerBalance: number;      // contractValue - paymentsReceived
  outstandingInvoices: number;  // open AR on the project
  outstandingBills: number;     // open AP on the project
  projectedGrossProfit: number;
  projectedMarginPct: number | null;
  p5Labor?:number; // Legacy snapshots included field work.
  officeWork?:{management:number;admin:number;accounting:number;hours:number;rate:number;total:number;draft:boolean};
  officeInBudget?:number|null;
  otherLabor?:number|null;
  overhead?:number|null;
  netTarget?:number; costLimit?:number|null; roomAfterForecast?:number|null; targetBasis?:string; excess?:number|null;
  projectedNet?:number|null;
  netMargin?:number|null;
  targetMarginPct: number;
  health: HealthLabel;
  healthReasons: string[];
  problems: string[];           // data problems: "No budget set", etc.
};

export type AttentionSummary = {
  critical: number;
  urgent: number;
  warning: number;
  items: {
    severity: string;
    title: string;
    amount: number | null;
    dueOn: string | null;
    recommendedAction: string | null;
  }[];
};

export type CompanySnapshot = {
  cash: {
    operating: number;
    taxReserve: number;
    operatingReserve: number;
    undeposited: number;
    total: number;
  };
  safeCash: number;
  safeCashProvisional: boolean;
  ar: { total: number; overdue: number; overdueCount: number; count: number };
  ap: { total: number; dueSoon: number; dueSoonCount: number; count: number };
  activity: {
    today: PeriodActivity;
    mtd: PeriodActivity;
    ytd: PeriodActivity;
  };
};

export type PeriodActivity = {
  invoiced: number;
  collected: number;
  billsEntered: number;
  billsPaid: number;
};

export type UpcomingItem = {
  kind: "bill" | "invoice";
  counterparty: string | null;
  docNumber: string | null;
  dueDate: string | null;
  amount: number;
};

export type DailyReport = {
  coversDate: string;           // ISO date
  generatedAt: string;          // ISO datetime
  qboConnected: boolean;
  lastSyncAt: string | null;
  company: CompanySnapshot | null;
  attention: AttentionSummary;
  projects: ProjectCard[];
  upcoming: UpcomingItem[];
  /** Numbers we could not compute, with reasons - honesty over guessing. */
  limitations: string[];
  /** Raw open/recent transactions, kept so tomorrow's diff needs no history query. */
  txns: ReportTxn[];
};

export type ReportChange = { text: string; amount: number | null };

// ---------------------------------------------------------------------------
// Pure helpers (unit-tested)
// ---------------------------------------------------------------------------

export function projectHealth(
  card: Pick<
    ProjectCard,
    "projectedMarginPct" | "targetMarginPct" | "remainingBudget" | "projectedGrossProfit"
  > & {
    /** False when a data gap (no budget, no QBO link) makes the figures
     *  unreliable. A project we cannot measure is never reported healthy. */
    dataComplete?: boolean;
  },
  settings: FinanceSettings,
): { health: HealthLabel; reasons: string[] } {
  const reasons: string[] = [];

  // Honesty gate (report brief S17): an unmeasurable project must not wear a
  // green label. "ON TRACK" on a project with no budget is worse than no
  // label at all - it is a number nobody checked, presented as reassurance.
  if (card.dataComplete === false) {
    return {
      health: "ACTION REQUIRED",
      reasons: ["Financial health cannot be assessed - see the data notes on this project"],
    };
  }

  const color = marginHealth(card.projectedMarginPct, card.targetMarginPct, settings, {
    projectedLoss: card.projectedGrossProfit < 0,
  });

  if (card.projectedGrossProfit < 0) reasons.push("Projected loss");
  else if (card.projectedMarginPct !== null) {
    const below = card.targetMarginPct - card.projectedMarginPct;
    if (below > settings.marginBands.redBelow) {
      reasons.push(`Margin ${below.toFixed(1)} pts below the ${card.targetMarginPct}% goal`);
    } else if (below > settings.marginBands.yellowBelow) {
      reasons.push(`Margin ${below.toFixed(1)} pts below goal`);
    }
  }

  let overBudget = false;
  if (card.remainingBudget !== null) {
    if (card.remainingBudget < 0) {
      overBudget = true;
      reasons.push("Over budget (including commitments)");
    } else if (card.remainingBudget === 0) {
      reasons.push("Budget fully consumed");
    }
  }

  const health: HealthLabel =
    color === "red" || overBudget ? "ACTION REQUIRED" : color === "yellow" ? "WATCH" : "ON TRACK";
  if (health === "ON TRACK" && reasons.length === 0) reasons.push("Budget and margin within limits");
  return { health, reasons };
}

/**
 * Meaningful changes between yesterday's report and today's. Pure: feeds on
 * two stored payloads. New transactions are detected by id-set difference,
 * so a re-synced (unchanged) transaction can never appear as new.
 */
export function diffReports(previous: DailyReport | null, current: DailyReport): ReportChange[] {
  const changes: ReportChange[] = [];
  if (!previous) return changes;

  const prevIds = new Set(previous.txns.map((t) => t.id));
  const fmtWho = (t: ReportTxn) => (t.counterparty ? ` - ${t.counterparty}` : "");

  for (const t of current.txns) {
    if (prevIds.has(t.id)) continue;
    if (t.type === "Bill") changes.push({ text: `New vendor bill${fmtWho(t)}`, amount: t.total });
    else if (t.type === "Payment")
      changes.push({ text: `Customer payment received${fmtWho(t)}`, amount: t.total });
    else if (t.type === "Invoice")
      changes.push({ text: `Invoice sent${fmtWho(t)}`, amount: t.total });
    else if (t.type === "BillPayment")
      changes.push({ text: `Vendor payment made${fmtWho(t)}`, amount: t.total });
    else if (t.type === "Estimate")
      changes.push({ text: `Estimate created${fmtWho(t)}`, amount: t.total });
  }

  const prevProjects = new Map(previous.projects.map((p) => [p.p5Id, p]));
  for (const p of current.projects) {
    const before = prevProjects.get(p.p5Id);
    if (!before) {
      changes.push({ text: `New project added: ${p.p5Id} ${p.name}`, amount: p.contractValue });
      continue;
    }
    if (before.health !== p.health) {
      changes.push({
        text: `${p.p5Id} ${p.name}: ${before.health} -> ${p.health}`,
        amount: null,
      });
    }
    const spent = p.actualCost - before.actualCost;
    if (Math.abs(spent) >= 0.01) {
      changes.push({
        text: `${p.p5Id} ${p.name}: costs ${spent > 0 ? "+" : ""}${spent.toFixed(2)} since yesterday`,
        amount: null,
      });
    }
    if (before.currentBudget !== p.currentBudget) {
      changes.push({
        text: `${p.p5Id} ${p.name}: budget revised ${before.currentBudget.toFixed(2)} -> ${p.currentBudget.toFixed(2)}`,
        amount: null,
      });
    }
  }

  if (previous.company && current.company) {
    const overdueDelta = current.company.ar.overdue - previous.company.ar.overdue;
    if (overdueDelta > 0.01) {
      changes.push({ text: "Overdue receivables increased", amount: overdueDelta });
    }
  }

  return changes;
}

// ---------------------------------------------------------------------------
// Assembly (database)
// ---------------------------------------------------------------------------

async function periodActivity(from: string, to: string): Promise<PeriodActivity> {
  const row = await queryOne<{
    invoiced: string;
    collected: string;
    bills_entered: string;
    bills_paid: string;
  }>(
    `SELECT
       COALESCE(SUM(total) FILTER (WHERE txn_type = 'Invoice'), 0)     AS invoiced,
       COALESCE(SUM(total) FILTER (WHERE txn_type = 'Payment'), 0)     AS collected,
       COALESCE(SUM(total) FILTER (WHERE txn_type = 'Bill'), 0)        AS bills_entered,
       COALESCE(SUM(total) FILTER (WHERE txn_type = 'BillPayment'), 0) AS bills_paid
     FROM qbo_txn WHERE txn_date >= $1::date AND txn_date <= $2::date`,
    [from, to],
  );
  return {
    invoiced: Number(row?.invoiced ?? 0),
    collected: Number(row?.collected ?? 0),
    billsEntered: Number(row?.bills_entered ?? 0),
    billsPaid: Number(row?.bills_paid ?? 0),
  };
}

async function recentTxns(sinceDays: number, today: Date): Promise<ReportTxn[]> {
  const since = new Date(today.getTime() - sinceDays * 86_400_000)
    .toISOString()
    .slice(0, 10);
  const rows = await query<{
    txn_type: string;
    qbo_id: string;
    txn_date: string | null;
    total: string | null;
    customer: string | null;
    vendor: string | null;
  }>(
    `SELECT t.txn_type, t.qbo_id, t.txn_date::text, t.total,
            c.display_name AS customer, v.display_name AS vendor
     FROM qbo_txn t
     LEFT JOIN qbo_customer c ON c.qbo_id = t.customer_qbo_id
     LEFT JOIN qbo_vendor v   ON v.qbo_id = t.vendor_qbo_id
     WHERE t.txn_date >= $1::date
       AND t.txn_type IN ('Invoice','Payment','Bill','BillPayment','Estimate')`,
    [since],
  );
  return rows.map((r) => ({
    id: `${r.txn_type}:${r.qbo_id}`,
    type: r.txn_type,
    date: r.txn_date,
    total: Number(r.total ?? 0),
    counterparty: r.customer ?? r.vendor,
  }));
}

// Office credit is the part already inside direct costs. The rest of the
// labor tags may include field crews. Never add those amounts to owner pay.
export function dailyLabor(officeCredit:number|null, labor:{amount:number;covered:number}, plan?:OfficePlan|null) {
  return {
    officeWork:validOffice(plan) ? {
      management:plan.management,admin:plan.admin,accounting:plan.accounting,
      hours:totalHours(plan),rate:rateFor(plan),total:officeTotal(plan),draft:plan.draft
    } : undefined,
    officeInBudget:officeCredit,
    otherLabor:officeCredit===null ? null :
      roundMoney(Math.max(0,labor.amount-Math.min(officeCredit,labor.covered)))
  };
}

export function snapshotCurrent(connected:boolean,last:Date|null,status:string|null,today:Date) {
  if (!connected || !last || status!=="succeeded") return false;
  const age=today.getTime()-last.getTime();
  return age>=0 && age<36*3600000;
}

async function projectCards(settings:FinanceSettings, limitations:string[], synced=true): Promise<ProjectCard[]> {
  const {loadPortfolio}=await import("./dashboard.ts");
  const projects=(await loadPortfolio(settings)).filter(p=>["Active","Ready to Start","On Hold","Substantial Completion","Closeout"].includes(p.head.status));
  const customers=await query<{qbo_id:string;display_name:string}>(
    "SELECT qbo_id, display_name FROM qbo_customer WHERE qbo_id = ANY($1::text[])",
    [projects.map(v=>v.head.qboCustomerId).filter(Boolean)]);
  return projects.sort((a,b)=>a.head.p5Id.localeCompare(b.head.p5Id)).map(v=>{
    const {head:h,result:r}=v;
    const issues:string[]=[];
    const budget=r.revisedBudget>0 && v.linesWithoutBudget===0;
    if(!h.qboCustomerId)issues.push("No QuickBooks project link");
    if(!synced)issues.push("Cached amounts only. QuickBooks sync unavailable.");
    if(!budget)issues.push(r.revisedBudget>0?"Budget lines incomplete":"No budget set");
    if(!v.plan && budget)issues.push("Review the three office hour estimates and included payroll on Costs.");
    if(v.labor.review)issues.push("Review P5 labor against posted costs.");
    if(v.unassigned.length)issues.push("Review unmatched costs in P5.");
    const conflict=!!v.books?.complete && v.books.budget!==Math.round(r.revisedBudget*100);
    if(conflict)issues.push("Compare the QuickBooks and P5 cost budgets before using this margin.");
    const ready=!!h.qboCustomerId && synced && budget && !conflict && !v.target?.conflict &&
      r.revisedContract>0 && v.target?.basis==="Net contract";
    const net=ready && v.plan ? r.projectedNetProfit : null;
    const netMargin=net===null ? null : Math.round(net*10000/r.revisedContract)/100;
    const base={
      projectedMarginPct:ready?r.projectedGrossPct:null,targetMarginPct:h.targetGrossPct??0,
      remainingBudget:budget?Math.round((r.budgetRemaining-r.committed)*100)/100:null,
      projectedGrossProfit:r.projectedGrossProfit,dataComplete:ready&&net!==null
    };
    const netTarget=v.target?.pct??20;
    const status=projectHealth({...base,projectedMarginPct:netMargin,targetMarginPct:netTarget,projectedGrossProfit:net??0},settings);
    if(v.target?.excess)issues.push("Costs above the "+netTarget+"% target limit by $"+v.target.excess.toFixed(2)+".");
    if(v.target?.conflict)issues.push("Review the contract against the planning worksheet.");
    const bad=v.warnings.filter(w=>w.level==="bad").map(w=>w.text);
    const health:HealthLabel=bad.length?"ACTION REQUIRED":issues.length&&status.health==="ON TRACK"?"WATCH":status.health;
    const healthReasons=[...bad,...status.reasons.filter(x=>health==="ON TRACK"||x!=="Budget and margin within limits")];
    if(issues.length)limitations.push(h.p5Id+" · "+issues.join(". "));
    return {
      p5Id:h.p5Id,name:h.name,division:h.division,customer:customers.find(c=>c.qbo_id===h.qboCustomerId)?.display_name??null,
      qboCustomerId:h.qboCustomerId,status:h.status,contractValue:r.revisedContract,
      originalBudget:r.originalBudget,currentBudget:r.revisedBudget,committed:r.committed,actualCost:r.actualCost,
      budgetUsedPct:budget?((r.actualCost+r.committed)/r.revisedBudget)*100:null,
      invoiced:r.invoiced,paymentsReceived:r.collected,customerBalance:r.remainingToCollect,
      outstandingInvoices:r.outstanding,outstandingBills:r.unpaidCost,
      ...base,health,healthReasons,problems:issues,
      ...dailyLabor(net===null ? null : v.allocation?.credit??null,v.labor,h.office),
      netTarget,costLimit:v.target?.limit,roomAfterForecast:v.target?.variance,targetBasis:v.target?.basis,excess:v.target?.excess,
      overhead:net===null?null:r.companyCost,projectedNet:net,netMargin
    };
  });
}

export async function assembleDailyReport(
  settings: FinanceSettings,
  today: Date = new Date(),
): Promise<DailyReport> {
  const coversDate = today.toISOString().slice(0, 10);
  const limitations: string[] = [];

  const qboConnected = await isQboConnected().catch(() => false);
  // The scheduler captures today before it runs the sync. Compare the
  // completed sync to the database clock at read time, not the job start.
  const lastSync = await queryOne<{ finished_at: Date | null; latest_status: string | null; observed_at: Date }>(
    `SELECT now() AS observed_at, max(finished_at) FILTER (WHERE status='succeeded') AS finished_at,
       (SELECT status FROM qbo_sync_run ORDER BY started_at DESC, id DESC LIMIT 1) AS latest_status
     FROM qbo_sync_run`,
  ).catch(() => null);
  const lastSyncAt = lastSync?.finished_at
    ? new Date(lastSync.finished_at).toISOString()
    : null;

  // Attention summary always assembles - it does not depend on QBO.
  const attentionRows = await query<{
    severity: string;
    title: string;
    amount: string | null;
    due_on: string | null;
    recommended_action: string | null;
  }>(
    `SELECT severity, title, amount, due_on::text, recommended_action
     FROM attention_item WHERE resolved_at IS NULL
     ORDER BY CASE severity
       WHEN 'critical' THEN 0 WHEN 'urgent' THEN 1 WHEN 'warning' THEN 2 ELSE 3 END,
       due_on NULLS LAST LIMIT 12`,
  ).catch(() => []);
  const countRow = await queryOne<{ c: string; u: string; w: string }>(
    `SELECT
       COUNT(*) FILTER (WHERE severity = 'critical')::text AS c,
       COUNT(*) FILTER (WHERE severity = 'urgent')::text   AS u,
       COUNT(*) FILTER (WHERE severity = 'warning')::text  AS w
     FROM attention_item WHERE resolved_at IS NULL`,
  ).catch(() => null);
  const attention: AttentionSummary = {
    critical: Number(countRow?.c ?? 0),
    urgent: Number(countRow?.u ?? 0),
    warning: Number(countRow?.w ?? 0),
    items: attentionRows.map((r) => ({
      severity: r.severity,
      title: r.title,
      amount: r.amount === null ? null : Number(r.amount),
      dueOn: r.due_on,
      recommendedAction: r.recommended_action,
    })),
  };

  const synced = snapshotCurrent(qboConnected,lastSync?.finished_at??null,lastSync?.latest_status??null,lastSync?.observed_at??today);
  if (!qboConnected) {
    limitations.push("QuickBooks is not connected - no financial figures are available.");
  } else if (!synced) {
    limitations.push(lastSyncAt ? "QuickBooks refresh is incomplete or over 36 hours old. Refresh before using these figures." :
      "QuickBooks has not completed a sync yet. Figures will appear after the first sync.");
  }

  let company: CompanySnapshot | null = null;
  let projects: ProjectCard[] = [];
  let upcoming: UpcomingItem[] = [];
  let txns: ReportTxn[] = [];

  if (synced) {
    const [cash, invoices, bills, run] = await Promise.all([
      cashPosition(),
      openInvoices(),
      openBills(),
      buildMoneyRun(settings, today),
    ]);
    const inflows = classifyInflows(invoices, today, settings);
    const overdueCount = invoices.filter(
      (i) => i.dueDate && new Date(i.dueDate).getTime() < today.getTime(),
    ).length;

    const horizon = today.getTime() + 7 * 86_400_000;
    const dueSoonBills = bills.filter(
      (b) => b.dueDate && new Date(b.dueDate).getTime() <= horizon,
    );

    const monthStart = `${coversDate.slice(0, 7)}-01`;
    const yearStart = `${coversDate.slice(0, 4)}-01-01`;
    const [todayAct, mtd, ytd] = await Promise.all([
      periodActivity(coversDate, coversDate),
      periodActivity(monthStart, coversDate),
      periodActivity(yearStart, coversDate),
    ]);

    company = {
      cash: {
        operating: cash.operating,
        taxReserve: cash.taxReserve,
        operatingReserve: cash.operatingReserve,
        undeposited: cash.undeposited,
        total: roundMoney(cash.operating + cash.taxReserve + cash.operatingReserve),
      },
      safeCash: run.safeCash.safeCashAvailable,
      safeCashProvisional: run.safeCash.provisional,
      ar: {
        total: invoices.reduce((s, i) => s + i.openBalance, 0),
        overdue: inflows.overdue,
        overdueCount,
        count: invoices.length,
      },
      ap: {
        total: bills.reduce((s, b) => s + b.openBalance, 0),
        dueSoon: dueSoonBills.reduce((s, b) => s + b.openBalance, 0),
        dueSoonCount: dueSoonBills.length,
        count: bills.length,
      },
      activity: { today: todayAct, mtd, ytd },
    };

    if (run.safeCash.provisional) {
      limitations.push(
        "Safe Cash is provisional: the operating reserve and/or tax rate are not yet confirmed.",
      );
    }

    projects = await projectCards(settings, limitations, qboConnected);

    const fourteenDays = today.getTime() + 14 * 86_400_000;
    upcoming = [
      ...bills
        .filter((b) => b.dueDate && new Date(b.dueDate).getTime() <= fourteenDays)
        .map((b): UpcomingItem => ({
          kind: "bill",
          counterparty: b.counterparty,
          docNumber: b.docNumber,
          dueDate: b.dueDate,
          amount: b.openBalance,
        })),
      ...invoices
        .filter((i) => i.dueDate && new Date(i.dueDate).getTime() <= fourteenDays)
        .map((i): UpcomingItem => ({
          kind: "invoice",
          counterparty: i.counterparty,
          docNumber: i.docNumber,
          dueDate: i.dueDate,
          amount: i.openBalance,
        })),
    ].sort((a, b) => (a.dueDate ?? "").localeCompare(b.dueDate ?? ""));

    txns = await recentTxns(45, today);
  } else {
    // Registry-only project list so the report still names active work.
    projects = await projectCards(settings, limitations, false).catch(() => []);
  }

  return {
    coversDate,
    generatedAt: (lastSync?.observed_at??today).toISOString(),
    qboConnected,
    lastSyncAt,
    company,
    attention,
    projects,
    upcoming,
    limitations,
    txns,
  };
}

// ---------------------------------------------------------------------------
// Persistence
// ---------------------------------------------------------------------------

export async function loadReport(coversDate: string): Promise<DailyReport | null> {
  const row = await queryOne<{ payload: DailyReport }>(
    `SELECT payload FROM daily_report WHERE covers_date = $1`,
    [coversDate],
  );
  return row?.payload ?? null;
}

export async function loadPreviousReport(before: string): Promise<DailyReport | null> {
  const row = await queryOne<{ payload: DailyReport }>(
    `SELECT payload FROM daily_report WHERE covers_date < $1
     ORDER BY covers_date DESC LIMIT 1`,
    [before],
  );
  return row?.payload ?? null;
}

export async function persistReport(
  report: DailyReport,
  emailedTo: string[] | null,
  emailStatus: string | null,
): Promise<void> {
  await query(
    `INSERT INTO daily_report (covers_date, payload, emailed_to, email_status)
     VALUES ($1, $2::jsonb, $3, $4)
     ON CONFLICT (covers_date) DO UPDATE SET
       payload = EXCLUDED.payload,
       emailed_to = COALESCE(EXCLUDED.emailed_to, daily_report.emailed_to),
       email_status = COALESCE(EXCLUDED.email_status, daily_report.email_status)`,
    [report.coversDate, JSON.stringify(report), emailedTo, emailStatus],
  );
}
