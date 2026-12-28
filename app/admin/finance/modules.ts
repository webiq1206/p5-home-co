/**
 * Queries for the finance modules that read QuickBooks rather than P5's own
 * registries: Customers & AR, Bills & Payments, Cash Forecast, Tax Center and
 * Client Funding.
 *
 * Kept out of queries.ts only for size. Same rules apply: every figure is
 * derived from the synced read model, and anything the data cannot support is
 * reported as unknown rather than defaulted to a comfortable number.
 */

import { query } from "../../lib/db.ts";
import { loadPortfolio, type ProjectView } from "../../lib/finance/dashboard.ts";
import { budgetIssue, projectSourceIssue } from "./project-review.ts";
import {
  summariseAging,
  forecastWeeks,
  firstShortfall,
  daysOverdue,
  type AgingSummary,
  type ForecastWeek,
} from "../../lib/finance/aging.ts";
import { backlog, forecastIsStale, projectFunding, roundMoney } from "../../lib/finance/engines.ts";
import {
  cashPosition,
  openBills,
  openInvoices,
  type OpenTxn,
} from "../../lib/finance/reporting.ts";
import { loadFinanceSettings, type FinanceSettings } from "../../lib/finance/settings.ts";
import { wipRow, wipTotals } from "../../lib/finance/wip.ts";

// ---------------------------------------------------------------------------
// Customers & AR
// ---------------------------------------------------------------------------

export type CustomerAr = {
  name: string;
  openBalance: number;
  oldestDays: number;
  invoices: (OpenTxn & { daysOverdue: number })[];
};

export type ArBoard = {
  customers: CustomerAr[];
  aging: AgingSummary;
  asOf: string;
};

export async function arBoard(): Promise<ArBoard> {
  const asOf = new Date();
  const invoices = await openInvoices();

  const byCustomer = new Map<string, CustomerAr>();
  for (const inv of invoices) {
    const name = inv.counterparty ?? "Unassigned";
    const entry = byCustomer.get(name) ?? {
      name,
      openBalance: 0,
      oldestDays: 0,
      invoices: [],
    };
    const days = daysOverdue(inv.dueDate, asOf);
    entry.openBalance = roundMoney(entry.openBalance + inv.openBalance);
    entry.oldestDays = Math.max(entry.oldestDays, days);
    entry.invoices.push({ ...inv, daysOverdue: days });
    byCustomer.set(name, entry);
  }

  return {
    // Worst first: the point of the page is who to chase.
    customers: [...byCustomer.values()].sort((a, b) => b.oldestDays - a.oldestDays),
    aging: summariseAging(invoices, asOf),
    asOf: asOf.toISOString().slice(0, 10),
  };
}

// ---------------------------------------------------------------------------
// Bills & Payments (AP)
// ---------------------------------------------------------------------------

export type VendorAp = {
  name: string;
  openBalance: number;
  oldestDays: number;
  onHold: boolean;
  holdReason: string | null;
  bills: (OpenTxn & { daysOverdue: number })[];
};

export type ApBoard = {
  vendors: VendorAp[];
  aging: AgingSummary;
  heldTotal: number;
  asOf: string;
};

export async function apBoard(): Promise<ApBoard> {
  const asOf = new Date();
  const bills = await openBills();

  // A held vendor's bills are still real AP; they are simply not payable yet.
  // Showing them without the hold would invite someone to pay them.
  const holds = await query<{
    display_name: string;
    payment_hold: boolean;
    compliance_status: string;
    payment_hold_reason: string | null;
  }>(
    `SELECT display_name, payment_hold, compliance_status, payment_hold_reason
       FROM vendor_profile WHERE active`,
  );
  const holdByName = new Map(holds.map((h) => [h.display_name, h]));

  const byVendor = new Map<string, VendorAp>();
  for (const bill of bills) {
    const name = bill.counterparty ?? "Unassigned";
    const hold = holdByName.get(name);
    const onHold = Boolean(hold && (hold.payment_hold || hold.compliance_status === "Payment Hold"));
    const entry = byVendor.get(name) ?? {
      name,
      openBalance: 0,
      oldestDays: 0,
      onHold,
      holdReason: hold?.payment_hold_reason ?? null,
      bills: [],
    };
    const days = daysOverdue(bill.dueDate, asOf);
    entry.openBalance = roundMoney(entry.openBalance + bill.openBalance);
    entry.oldestDays = Math.max(entry.oldestDays, days);
    entry.bills.push({ ...bill, daysOverdue: days });
    byVendor.set(name, entry);
  }

  const vendors = [...byVendor.values()].sort((a, b) => b.oldestDays - a.oldestDays);
  return {
    vendors,
    aging: summariseAging(bills, asOf),
    heldTotal: roundMoney(
      vendors.filter((v) => v.onHold).reduce((sum, v) => sum + v.openBalance, 0),
    ),
    asOf: asOf.toISOString().slice(0, 10),
  };
}

// ---------------------------------------------------------------------------
// Cash forecast
// ---------------------------------------------------------------------------

export type CashForecast = {
  weeks: ForecastWeek[];
  openingCash: number;
  shortfallWeek: string | null;
  /** Movements we could not schedule, so the page can admit the gap. */
  undatedInflows: number;
  undatedOutflows: number;
};

export async function cashForecast(weeks = 8): Promise<CashForecast> {
  const asOf = new Date();
  const [cash, invoices, bills] = await Promise.all([
    cashPosition(),
    openInvoices(),
    openBills(),
  ]);

  const inflows = invoices.map((i) => ({
    date: i.dueDate,
    amount: i.openBalance,
    label: `Invoice ${i.docNumber ?? i.qboId}`,
  }));
  const outflows = bills.map((b) => ({
    date: b.dueDate,
    amount: b.openBalance,
    label: `Bill ${b.docNumber ?? b.qboId}`,
  }));

  // Known recurring commitments are real outflows even though QuickBooks has
  // no bill for them yet; leaving them out would flatter the forecast.
  const subs = await query<{ amount: string; cadence: string; next_renewal: string | null }>(
    `SELECT amount, cadence, next_renewal::text FROM subscription_registry WHERE active`,
  );
  for (const s of subs) {
    outflows.push({
      date: s.next_renewal,
      amount: Number(s.amount ?? 0),
      label: "Subscription renewal",
    });
  }
  const policies = await query<{ premium: string; expires_on: string | null }>(
    `SELECT premium, expires_on::text FROM insurance_policy WHERE active`,
  );
  for (const p of policies) {
    outflows.push({
      date: p.expires_on,
      amount: Number(p.premium ?? 0),
      label: "Insurance renewal",
    });
  }

  const openingCash = cash.operating;
  const projected = forecastWeeks(openingCash, inflows, outflows, weeks, asOf);

  return {
    weeks: projected,
    openingCash,
    shortfallWeek: firstShortfall(projected)?.weekStart ?? null,
    undatedInflows: roundMoney(
      inflows.filter((i) => !i.date).reduce((s, i) => s + i.amount, 0),
    ),
    undatedOutflows: roundMoney(
      outflows.filter((o) => !o.date).reduce((s, o) => s + o.amount, 0),
    ),
  };
}

// ---------------------------------------------------------------------------
// Tax Center
// ---------------------------------------------------------------------------

export type Vendor1099Row = {
  name: string;
  paidYtd: number;
  hasW9: boolean;
  reportable: boolean;
};

export type TaxCenter = {
  reserveBalance: number;
  rate: number;
  rateConfirmedByCpa: boolean;
  threshold: number;
  candidates: Vendor1099Row[];
  missingW9Count: number;
  year: number;
};

export async function taxCenter(): Promise<TaxCenter> {
  const year = Number(new Intl.DateTimeFormat("en-US", {year:"numeric", timeZone:"America/Boise"}).format(new Date()));
  const [cash, settings] = await Promise.all([cashPosition(), loadFinanceSettings()]);

  // Payments actually made to each vendor this calendar year. 1099 reporting
  // follows cash paid, not bills posted, which is why this reads payments.
  const paid = await query<{ display_name: string | null; paid: string }>(
    `SELECT v.display_name, SUM(t.total) AS paid
       FROM qbo_txn t
       LEFT JOIN qbo_vendor v ON v.qbo_id = t.vendor_qbo_id
      WHERE t.txn_type IN ('BillPayment','Purchase')
        AND t.txn_date >= make_date($1, 1, 1)
        AND t.txn_date <  make_date($1 + 1, 1, 1)
      GROUP BY v.display_name`,
    [year],
  );

  const w9 = await query<{ display_name: string }>(
    `SELECT p.display_name
       FROM vendor_profile p
       JOIN vendor_document d ON d.vendor_id = p.id
      WHERE d.doc_type = 'W-9' AND d.status IN ('received','verified')`,
  );
  const withW9 = new Set(w9.map((r) => r.display_name));

  const candidates: Vendor1099Row[] = paid
    .filter((r) => r.display_name)
    .map((r) => {
      const paidYtd = roundMoney(Number(r.paid ?? 0));
      return {
        name: r.display_name as string,
        paidYtd,
        hasW9: withW9.has(r.display_name as string),
        // Reportability also depends on tax classification, which is a CPA
        // determination; this flags who to look at, not who to file for.
        reportable: paidYtd >= settings.form1099Threshold,
      };
    })
    .sort((a, b) => b.paidYtd - a.paidYtd);

  return {
    reserveBalance: cash.taxReserve,
    rate: settings.taxReserve.rate,
    rateConfirmedByCpa: settings.taxReserve.rateConfirmedByCpa,
    threshold: settings.form1099Threshold,
    candidates,
    missingW9Count: candidates.filter((c) => c.reportable && !c.hasW9).length,
    year,
  };
}

// ---------------------------------------------------------------------------
// Client funding, per project
// ---------------------------------------------------------------------------

// Keep the same signed-job scope for current funding and work in progress.
// Proposals remain available in the planning view. They cannot support a draw.
const currentJob = ({head}: ProjectView) =>
  ["Deposit Pending", "Ready to Start", "Active", "On Hold", "Substantial Completion", "Closeout"].includes(head.status);

function staleForecast(v: ProjectView, settings: FinanceSettings, today: Date): boolean {
  if (v.liveCost || v.result.hasBudgetLines || v.head.etc === null) return false;
  const when = v.head.etcUpdatedAt && new Date(v.head.etcUpdatedAt);
  return !when || !Number.isFinite(when.getTime()) || forecastIsStale(when, today, settings);
}

export function fundingRows(views: ProjectView[], settings: FinanceSettings, today: Date) {
  const rows = views.filter(currentJob).map(v => {
    const {head:h, result:r} = v;
    const issue = projectSourceIssue(v);
    const unrecorded: string[] = [];
    const check = budgetIssue(v, today.getTime());
    if (check) unrecorded.push(check);
    if (staleForecast(v, settings, today)) unrecorded.push("Review the remaining cost estimate.");
    const buffer = h.fundingBuffer ?? 0;
    // Do not treat a bill as paid or an open invoice as still billable.
    // A full-job budget is not a payment schedule. Show its remaining cost
    // separately from recorded obligations without counting commitments twice.
    const funding = projectFunding({
      clearedClientPayments: r.collected,
      clearedProjectOutflows: r.paidCost,
      commitmentsDueInHorizon: r.committed,
      plannedUncommittedPurchases: 0,
      expectedLabor: 0,
      otherKnownOutflows: r.unpaidCost,
      etcInHorizonNotCommitted: 0,
      requiredProjectBuffer: buffer,
      desiredPostDrawBuffer: buffer ? 0 : settings.defaultPostDrawBuffer,
      remainingContractBillable: Math.min(r.remainingToBill, r.remainingToCollect),
    });
    return {
      id: h.id, p5Id: h.p5Id, name: h.name,
      status: issue ? "review" as const : funding.status,
      collected: r.collected, consumed: r.paidCost,
      available: funding.projectCashHeld,
      nearTermRequirement: funding.nearTermRequirement,
      remainingCost: check ? null : roundMoney(r.remainingCost + r.unpaidCost),
      recommendedDraw: issue ? null : funding.recommendedDraw,
      contractStructureReview: !issue && funding.contractStructureReview,
      issue, unrecorded,
    };
  });
  const rank = { red: 0, review: 1, yellow: 2, green: 3 } as const;
  return rows.sort((a, b) => rank[a.status] - rank[b.status]);
}

export type FundingRow = ReturnType<typeof fundingRows>[number];

export async function fundingBoard(today = new Date()): Promise<FundingRow[]> {
  const settings = await loadFinanceSettings();
  return fundingRows(await loadPortfolio(settings), settings, today);
}

// ---------------------------------------------------------------------------
// Subcontracts
// ---------------------------------------------------------------------------

export type SubcontractRow = {
  id: number;
  reference: string;
  scope: string;
  projectLabel: string;
  vendorName: string;
  vendorOnHold: boolean;
  originalAmount: number;
  approvedChanges: number;
  revisedAmount: number;
  retainagePct: number;
  status: string;
  executedOn: string | null;
};

export async function subcontractBoard(): Promise<SubcontractRow[]> {
  const rows = await query<{
    id: string; reference: string; scope: string; status: string;
    original_amount: string; approved_changes: string; retainage_pct: string;
    executed_on: string | null; p5_id: string; project_name: string;
    vendor_name: string; payment_hold: boolean; compliance_status: string;
  }>(
    `SELECT s.id, s.reference, s.scope, s.status, s.original_amount,
            s.approved_changes, s.retainage_pct, s.executed_on::text,
            p.p5_id, p.name AS project_name,
            v.display_name AS vendor_name, v.payment_hold, v.compliance_status
       FROM subcontract s
       JOIN p5_project p ON p.id = s.project_id
       JOIN vendor_profile v ON v.id = s.vendor_id
      ORDER BY p.p5_id, s.reference`,
  );
  return rows.map((r) => {
    const original = Number(r.original_amount ?? 0);
    const changes = Number(r.approved_changes ?? 0);
    return {
      id: Number(r.id),
      reference: r.reference,
      scope: r.scope,
      projectLabel: `${r.p5_id} · ${r.project_name}`,
      vendorName: r.vendor_name,
      vendorOnHold: r.payment_hold || r.compliance_status === "Payment Hold",
      originalAmount: roundMoney(original),
      approvedChanges: roundMoney(changes),
      revisedAmount: roundMoney(original + changes),
      retainagePct: Number(r.retainage_pct ?? 0),
      status: r.status,
      executedOn: r.executed_on,
    };
  });
}

// ---------------------------------------------------------------------------
// Assets, vehicles and debt
// ---------------------------------------------------------------------------

export type AssetRow = {
  id: number;
  name: string;
  category: string;
  cost: number;
  acquiredOn: string | null;
  plate: string | null;
  registrationExpires: string | null;
  /** Negative means already expired. */
  registrationDays: number | null;
  depreciationMethod: string | null;
};

export type DebtRow = {
  id: number;
  lender: string;
  kind: string;
  currentBalance: number;
  interestRate: number | null;
  scheduledPayment: number | null;
  nextPaymentOn: string | null;
  maturityOn: string | null;
  securedBy: string | null;
};

export async function assetBoard(): Promise<{
  assets: AssetRow[];
  totalCost: number;
  expiringRegistrations: number;
}> {
  const rows = await query<{
    id: string; name: string; category: string; cost: string;
    acquired_on: string | null; plate: string | null;
    registration_expires: string | null; depreciation_method: string | null;
    reg_days: string | null;
  }>(
    `SELECT id, name, category, cost, acquired_on::text, plate,
            registration_expires::text, depreciation_method,
            (registration_expires - CURRENT_DATE) AS reg_days
       FROM fixed_asset WHERE active ORDER BY category, name`,
  );
  const assets = rows.map((r) => ({
    id: Number(r.id),
    name: r.name,
    category: r.category,
    cost: roundMoney(Number(r.cost ?? 0)),
    acquiredOn: r.acquired_on,
    plate: r.plate,
    registrationExpires: r.registration_expires,
    registrationDays: r.reg_days === null ? null : Number(r.reg_days),
    depreciationMethod: r.depreciation_method,
  }));
  return {
    assets,
    totalCost: roundMoney(assets.reduce((s, a) => s + a.cost, 0)),
    expiringRegistrations: assets.filter(
      (a) => a.registrationDays !== null && a.registrationDays <= 45,
    ).length,
  };
}

export async function debtBoard(): Promise<{ debts: DebtRow[]; totalBalance: number }> {
  const rows = await query<{
    id: string; lender: string; kind: string; current_balance: string;
    interest_rate: string | null; scheduled_payment: string | null;
    next_payment_on: string | null; maturity_on: string | null;
    secured_by: string | null;
  }>(
    `SELECT d.id, d.lender, d.kind, d.current_balance, d.interest_rate,
            d.scheduled_payment, d.next_payment_on::text, d.maturity_on::text,
            a.name AS secured_by
       FROM debt_instrument d
       LEFT JOIN fixed_asset a ON a.id = d.secured_by_asset_id
      WHERE d.active
      ORDER BY d.next_payment_on NULLS LAST`,
  );
  const debts = rows.map((r) => ({
    id: Number(r.id),
    lender: r.lender,
    kind: r.kind,
    currentBalance: roundMoney(Number(r.current_balance ?? 0)),
    interestRate: r.interest_rate === null ? null : Number(r.interest_rate),
    scheduledPayment:
      r.scheduled_payment === null ? null : roundMoney(Number(r.scheduled_payment)),
    nextPaymentOn: r.next_payment_on,
    maturityOn: r.maturity_on,
    securedBy: r.secured_by,
  }));
  return {
    debts,
    totalBalance: roundMoney(debts.reduce((s, d) => s + d.currentBalance, 0)),
  };
}

// ---------------------------------------------------------------------------
// Reports
// ---------------------------------------------------------------------------

export function workInProgress(views: ProjectView[], settings: FinanceSettings, today: Date) {
  const review: { id: number; name: string; issue: string }[] = [];
  const rows = views.filter(currentJob).flatMap(v => {
    const {head:h, result:r} = v;
    const issue = projectSourceIssue(v) || budgetIssue(v, today.getTime()) ||
      (r.estimateAtCompletion <= 0 ? "Check the projected cost." : "");
    if (issue) {
      review.push({id:h.id, name:h.name, issue});
      return [];
    }
    // The project view already reconciles current prices, approved changes,
    // split bills, commitments and the remaining budget. Do not replay them.
    const row = wipRow({
      revisedContract: r.revisedContract,
      costToDate: r.actualCost,
      estimateToComplete: r.remainingCost,
      billedToDate: r.invoiced,
    });
    return [{
      id: h.id, p5Id: h.p5Id, name: h.name, division: h.division, ...row,
      forecastStale: staleForecast(v, settings, today),
    }];
  });
  return {
    rows, review, totals: wipTotals(rows),
    backlogValue: backlog(rows.map(r => ({revisedContract:r.revisedContract, earnedToDate:r.earnedRevenue}))),
    staleCount: rows.filter(r => r.forecastStale).length,
  };
}

export type WipScheduleRow = ReturnType<typeof workInProgress>["rows"][number];

export async function wipSchedule() {
  const settings = await loadFinanceSettings();
  return workInProgress(await loadPortfolio(settings), settings, new Date());
}

export type ScheduledReportStatus = {
  name: string;
  cadence: string;
  lastRun: string | null;
  status: string;
  detail: string;
};

/** What the scheduler has actually produced, rather than what it should. */
export async function scheduledReportStatus(): Promise<ScheduledReportStatus[]> {
  const [dailyJob, moneyRuns, snapshot] = await Promise.all([
    query<{ started_at: Date; status: string; error: string | null }>(
      `SELECT started_at, status, error FROM job_run
        WHERE job_name = 'finance_daily' ORDER BY started_at DESC LIMIT 1`,
    ),
    query<{ kind: string; covers_date: string; created_at: Date }>(
      `SELECT run_kind AS kind, covers_date::text, created_at FROM money_run
        ORDER BY created_at DESC LIMIT 5`,
    ),
    query<{ covers_date: string }>(
      `SELECT covers_date::text FROM finance_snapshot ORDER BY covers_date DESC LIMIT 1`,
    ),
  ]);

  const daily = dailyJob[0];
  const prelim = moneyRuns.find((m) => m.kind === "preliminary");
  const final = moneyRuns.find((m) => m.kind === "final");

  return [
    {
      name: "Daily finance pass",
      cadence: "Daily, 6am Mountain",
      lastRun: daily ? new Date(daily.started_at).toLocaleString() : null,
      status: daily?.status ?? "never run",
      detail: daily?.error ?? "Sync, attention scan, Money Run, snapshot, daily report.",
    },
    {
      name: "Preliminary Money Run",
      cadence: "Wednesdays",
      lastRun: prelim ? new Date(prelim.created_at).toLocaleString() : null,
      status: prelim ? "recorded" : "never run",
      detail: prelim ? `Covers ${prelim.covers_date}.` : "Produced by the Wednesday pass.",
    },
    {
      name: "Final Money Run",
      cadence: "Fridays",
      lastRun: final ? new Date(final.created_at).toLocaleString() : null,
      status: final ? "recorded" : "never run",
      detail: final ? `Covers ${final.covers_date}.` : "Produced by the Friday pass.",
    },
    {
      name: "Daily trend snapshot",
      cadence: "Daily",
      lastRun: snapshot[0]?.covers_date ?? null,
      status: snapshot.length ? "recorded" : "never run",
      detail: "Feeds trend comparisons in the daily report.",
    },
  ];
}
