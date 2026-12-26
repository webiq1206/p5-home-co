/**
 * Financial and project dashboard (owner, 3 December 2026).
 *
 * The rules as pure functions first: what a liability is, which budget line a
 * QuickBooks cost belongs to, a line, a project, the 15% net floor, whether a
 * job reaches its next payment, and what is free to run the company. Then the
 * whole path against TEST_DATABASE_URL: a bill whose project sits on its LINE
 * is carried by that project (the defect that made every job read as costing
 * nothing), and the registry builds a project, its contract, budget, change
 * order and milestone from QuickBooks and the scope platform, once.
 */
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";

import { csv } from "../app/lib/finance/csv.ts";
import {
  classifyLiability, companyPosition, healthOf, lineFinancials, liabilityBreakdown, marginWarnings, matchCostToLine,
  paymentCoverage, projectFinancials, summarisePnl, type LiabilityGroup, type LineResult,
} from "../app/lib/finance/position.ts";
import { budgetSeeds, divisionFromText, nextProjectId } from "../app/lib/finance/project-registry.ts";
import { explodeLines } from "../app/lib/finance/qbo/lines.ts";
import { parseProfitAndLoss, pnlWindow } from "../app/lib/finance/qbo/reports.ts";

const TEST_DB = process.env.TEST_DATABASE_URL;

// ---------------------------------------------------------------------------
// Liabilities
// ---------------------------------------------------------------------------

test("a liability account is named for what it is", () => {
  const is = (name: string, accountType: string, subType: string | null = null): LiabilityGroup =>
    classifyLiability({ name, accountType, subType });
  assert.equal(is("Accounts Payable (A/P)", "Accounts Payable"), "accounts_payable");
  assert.equal(is("Chase Ink 4411", "Credit Card"), "credit_cards");
  assert.equal(is("Customer Deposits", "Other Current Liability"), "customer_deposits");
  assert.equal(is("Unearned Revenue", "Other Current Liability"), "customer_deposits");
  assert.equal(is("Client funds", "Other Current Liability", "TrustAccountsLiabilities"), "customer_deposits");
  assert.equal(is("Payroll Liabilities", "Other Current Liability", "PayrollTaxPayable"), "payroll");
  assert.equal(is("Idaho Sales Tax Payable", "Other Current Liability", "SalesTaxPayable"), "taxes");
  assert.equal(is("Truck loan", "Long Term Liability"), "loans");
  assert.equal(is("Line of Credit", "Other Current Liability", "LineOfCredit"), "loans");
  assert.equal(is("Loan from owner", "Long Term Liability"), "owner");
  assert.equal(is("Suspense", "Other Current Liability"), "other");
});

test("the breakdown adds up to the balance sheet and leaves out empty accounts", () => {
  const b = liabilityBreakdown([
    { qboId: "1", name: "Customer Deposits", accountType: "Other Current Liability", subType: null, balance: 180_000 },
    { qboId: "2", name: "Accounts Payable (A/P)", accountType: "Accounts Payable", subType: null, balance: 52_400.55 },
    { qboId: "3", name: "Amex", accountType: "Credit Card", subType: null, balance: 18_300 },
    { qboId: "4", name: "Old card", accountType: "Credit Card", subType: null, balance: 0 },
    { qboId: "5", name: "Payroll Liabilities", accountType: "Other Current Liability", subType: null, balance: 9_100 },
    { qboId: "6", name: "Truck loan", accountType: "Long Term Liability", subType: null, balance: 31_000 },
  ]);
  assert.equal(b.total, 290_800.55);
  assert.equal(b.groups[0].group, "customer_deposits");
  assert.equal(b.byGroup.credit_cards, 18_300);
  assert.equal(b.groups.find((g) => g.group === "credit_cards")?.accounts.length, 1);
  assert.ok(b.groups.every((g) => g.meaning.length > 20), "every group says what it is");
});

// ---------------------------------------------------------------------------
// Transaction lines
// ---------------------------------------------------------------------------

test("a bill's project is read from each line, not the header", () => {
  const lines = explodeLines("Bill", {
    VendorRef: { value: "V1" },
    Line: [
      { Amount: 4000, Description: "06-10-10 framing lumber", DetailType: "ItemBasedExpenseLineDetail",
        ItemBasedExpenseLineDetail: { ItemRef: { value: "9", name: "Materials" }, CustomerRef: { value: "P1" }, ClassRef: { value: "3", name: "Boise Remodeling Co" }, Qty: 2, BillableStatus: "NotBillable" } },
      { Amount: 1000, DetailType: "AccountBasedExpenseLineDetail",
        AccountBasedExpenseLineDetail: { AccountRef: { value: "80", name: "Job Materials" }, CustomerRef: { value: "P2" } } },
      { Amount: 250, DetailType: "AccountBasedExpenseLineDetail", AccountBasedExpenseLineDetail: { AccountRef: { value: "90", name: "Office" } } },
    ],
  });
  assert.deepEqual(lines.map((l) => [l.lineNo, l.customerId, l.amount]), [[1, "P1", 4000], [2, "P2", 1000], [3, null, 250]]);
  assert.equal(lines[0].itemName, "Materials");
  assert.equal(lines[0].className, "Boise Remodeling Co");
  assert.equal(lines[1].accountName, "Job Materials");
});

test("credits, refunds and journal entries carry their sign; sales lines take the header customer", () => {
  const credit = explodeLines("VendorCredit", { Line: [{ Amount: 300, DetailType: "AccountBasedExpenseLineDetail", AccountBasedExpenseLineDetail: { CustomerRef: { value: "P1" } } }] });
  assert.equal(credit[0].amount, -300);
  const refund = explodeLines("Purchase", { Credit: true, Line: [{ Amount: 80, DetailType: "AccountBasedExpenseLineDetail", AccountBasedExpenseLineDetail: { CustomerRef: { value: "P1" } } }] });
  assert.equal(refund[0].amount, -80);
  const journal = explodeLines("JournalEntry", { Line: [
    { Amount: 500, DetailType: "JournalEntryLineDetail", JournalEntryLineDetail: { PostingType: "Debit", AccountRef: { value: "70" }, Entity: { Type: "Customer", EntityRef: { value: "P1" } } } },
    { Amount: 500, DetailType: "JournalEntryLineDetail", JournalEntryLineDetail: { PostingType: "Credit", AccountRef: { value: "20" } } },
  ] });
  assert.deepEqual(journal.map((l) => [l.customerId, l.amount]), [["P1", 500], [null, -500]]);
  const invoice = explodeLines("Invoice", { CustomerRef: { value: "P1" }, Line: [
    { Amount: 7500, DetailType: "SalesItemLineDetail", SalesItemLineDetail: { ItemRef: { value: "4", name: "Div 06 Wood" } } },
    { Amount: 7500, DetailType: "SubTotalLineDetail", SubTotalLineDetail: {} },
    { Amount: 100, DetailType: "DiscountLineDetail", DiscountLineDetail: {} },
  ] });
  assert.deepEqual(invoice.map((l) => [l.customerId, l.amount]), [["P1", 7500], ["P1", -100]]);
  assert.deepEqual(explodeLines("Payment", { Line: [{ Amount: 5 }] }), [], "a payment's lines only link other transactions");
});

test("the presence of a bill link alone cannot close a purchase order line", () => {
  const po = explodeLines("PurchaseOrder", { Line: [
    { Amount: 1500, DetailType: "ItemBasedExpenseLineDetail", ItemBasedExpenseLineDetail: { CustomerRef: { value: "P1" } } },
    { Amount: 900, DetailType: "ItemBasedExpenseLineDetail", ItemBasedExpenseLineDetail: { CustomerRef: { value: "P1" } }, LinkedTxn: [{ TxnType: "Bill", TxnId: "8" }] },
  ] });
  assert.deepEqual(po.map((l) => l.closed), [false, false]);
});

// ---------------------------------------------------------------------------
// Matching a cost to its budget line
// ---------------------------------------------------------------------------

test("a cost goes to a line only when the evidence names one line", () => {
  const lines = [
    { id: 1, costCode: "06-10-10", division: "06", vendorId: null },
    { id: 2, costCode: "06-20-26", division: "06", vendorId: "V7" },
    { id: 3, costCode: "09-91-23", division: "09", vendorId: null },
  ];
  const cost = (description: string | null, extra: Partial<Parameters<typeof matchCostToLine>[0]> = {}) =>
    matchCostToLine({ description, itemName: null, className: null, accountName: null, vendorId: null, ...extra }, lines);
  assert.deepEqual(cost("06-10-10 framing lumber"), { lineId: 1, division: "06", how: "cost code" });
  assert.deepEqual(cost("trim package", { vendorId: "V7" }), { lineId: 2, division: "06", how: "vendor" });
  assert.deepEqual(cost("paint", { itemName: "Div 09 Finishes" }), { lineId: 3, division: "09", how: "division" });
  assert.deepEqual(cost("nails", { itemName: "Div 06 Wood" }), { lineId: null, division: "06", how: "division" }, "two lines in the division: not guessed");
  assert.deepEqual(cost("fuel"), { lineId: null, division: null, how: "none" });
  assert.equal(matchCostToLine({ description: "fuel", itemName: null, className: null, accountName: null, vendorId: null }, lines, 3).how, "person");
  assert.equal(matchCostToLine({ description: "06-10-10", itemName: null, className: null, accountName: null, vendorId: null }, lines, 3).lineId, 3, "a person's choice wins");
});

// ---------------------------------------------------------------------------
// Lines and projects
// ---------------------------------------------------------------------------

const line = (over: Partial<Parameters<typeof lineFinancials>[0]> = {}): LineResult =>
  lineFinancials({ price: 10_000, originalCost: 6_000, revisedCost: null, projectedCost: null, paid: 0, unpaid: 0, committed: 0, progress: "upcoming", ...over });

test("a line is never projected below what is spent or committed, and a finished line costs what it cost", () => {
  assert.equal(line().projected, 6_000);
  assert.deepEqual(line().flags, ["upcoming"]);
  const over = line({ paid: 5_000, unpaid: 1_000, committed: 800, progress: "in_progress" });
  assert.equal(over.actual, 6_000);
  assert.equal(over.projected, 6_800);
  assert.equal(over.variance, -800);
  assert.equal(over.variancePct, -13.3);
  assert.ok(over.flags.includes("over budget"));
  const risk = line({ paid: 5_500, progress: "in_progress" });
  assert.ok(risk.flags.includes("at risk"), "over 90% of the budget spent with work left");
  const done = line({ paid: 5_200, progress: "complete" });
  assert.equal(done.projected, 5_200);
  assert.equal(done.variance, 800);
  assert.equal(done.actualProfit, 4_800);
  assert.equal(done.actualMarginPct, 48);
  assert.deepEqual(done.flags, ["complete", "under budget"]);
  assert.equal(line({ projectedCost: 7_000 }).projected, 7_000, "a person's forecast is used");
  assert.equal(line({ projectedCost: 1_000, paid: 2_000 }).projected, 2_000, "and never below what is spent");
  assert.equal(line({ revisedCost: 6_500 }).budget, 6_500);
  assert.equal(line({ originalCost: null }).variance, null, "no budget, no variance");
});

function project(over: Partial<Parameters<typeof projectFinancials>[0]> = {}) {
  return projectFinancials({
    contract: 100_000, approvedChangePrice: 5_000, pendingChangePrice: 3_000,
    fallbackOriginalBudget: 0, fallbackCurrentBudget: 0,
    lines: [
      line({ price: 60_000, originalCost: 40_000, paid: 20_000, unpaid: 5_000, progress: "in_progress" }),
      line({ price: 45_000, originalCost: 30_000, committed: 10_000 }),
    ],
    unassigned: { paid: 1_000, unpaid: 0, committed: 0 },
    estimateToComplete: null, invoiced: 50_000, collected: 45_000,
    otherCostRate: 0.1, otherCostAmount: 0, targetGrossPct: 32, targetNetPct: 18,
    ...over,
  });
}

test("a project adds its lines up and earns revenue as it spends", () => {
  const p = project();
  assert.equal(p.revisedContract, 105_000);
  assert.equal(p.pendingChanges, 3_000, "a pending change order is not in the contract");
  assert.equal(p.originalBudget, 70_000);
  assert.equal(p.actualCost, 26_000);
  assert.equal(p.paidCost, 21_000);
  assert.equal(p.unpaidCost, 5_000);
  assert.equal(p.committed, 10_000);
  assert.equal(p.estimateAtCompletion, 71_000, "the two budgets plus the cost no line claimed");
  assert.equal(p.remainingCost, 45_000);
  assert.equal(p.budgetVariance, -1_000);
  assert.equal(p.percentComplete, 0.366);
  assert.equal(p.earned, 38_450.7);
  assert.equal(p.overbilled, 11_549.3);
  assert.equal(p.customerMoneyHeld, 6_549.3, "collected ahead of earned work is held for the job");
  assert.equal(p.jobCash, 24_000);
  assert.equal(p.outstanding, 5_000);
  assert.equal(p.projectedGrossProfit, 34_000);
  assert.equal(p.projectedGrossPct, 32.4);
  assert.equal(p.companyCost, 10_500);
  assert.equal(p.projectedNetProfit, 23_500);
  assert.equal(p.projectedNetPct, 22.4);
});

test("with no budget lines the project falls back to its total budget and a person's estimate to complete", () => {
  const p = project({ lines: [], fallbackOriginalBudget: 70_000, fallbackCurrentBudget: 72_000, unassigned: { paid: 30_000, unpaid: 2_000, committed: 5_000 } });
  assert.equal(p.revisedBudget, 72_000);
  assert.equal(p.estimateAtCompletion, 72_000);
  const told = project({ lines: [], fallbackOriginalBudget: 70_000, fallbackCurrentBudget: 72_000, unassigned: { paid: 30_000, unpaid: 2_000, committed: 5_000 }, estimateToComplete: 50_000 });
  assert.equal(told.estimateAtCompletion, 87_000);
  const empty = project({ lines: [], unassigned: { paid: 0, unpaid: 0, committed: 0 } });
  assert.equal(empty.percentComplete, 0, "no cost and no budget claims no progress");
  assert.equal(empty.customerMoneyHeld, 45_000, "and every dollar collected is still the customer's");
});

test("warnings fire below target, near the 15% floor, under it and at a loss", () => {
  const at = (net: number, gross = 35) => marginWarnings({
    projectedNetPct: net, projectedGrossPct: gross, targetNetPct: 18, targetGrossPct: 32,
    projectedGrossProfit: 1, budgetVariance: 0, revisedBudget: 100,
  });
  assert.deepEqual(at(20), []);
  assert.equal(healthOf(at(20)), "good");
  assert.match(at(17.5)[0].text, /within 3 points of the 15% floor/);
  assert.ok(at(17.5).some((w) => /below the internal target of 18\.0%/.test(w.text)));
  assert.equal(healthOf(at(17.5)), "watch");
  assert.match(at(14.9)[0].text, /under the 15% floor/);
  assert.equal(healthOf(at(14.9)), "bad");
  assert.ok(at(20, 30).some((w) => /before overhead is 30\.0%, below the 32\.0% target/.test(w.text)));
  const loss = marginWarnings({ projectedNetPct: -5, projectedGrossPct: -1, targetNetPct: 18, targetGrossPct: 32, projectedGrossProfit: -500, budgetVariance: -900, revisedBudget: 100 });
  assert.match(loss[0].text, /lose money/);
  assert.ok(loss.some((w) => /over the budget/.test(w.text)));
});

// ---------------------------------------------------------------------------
// Reaching the next payment
// ---------------------------------------------------------------------------

test("a job is short when its own cash cannot pay what stands before the next payment", () => {
  const base = { jobCash: 10_000, unpaidBills: 4_000, remainingCost: 40_000, remainingToBill: 60_000, next: { amount: 30_000, expectedOn: "2026-12-20" }, entered: null, scheduled: null };
  const share = paymentCoverage(base);
  assert.equal(share.basis, "share of remaining work");
  assert.equal(share.workToReach, 20_000, "half of what is left to collect, so half the remaining work");
  assert.equal(share.need, 24_000);
  assert.equal(share.surplus, -14_000);
  assert.equal(share.short, true);
  const scheduled = paymentCoverage({ ...base, scheduled: 5_000 });
  assert.equal(scheduled.basis, "schedule");
  assert.equal(scheduled.surplus, 1_000);
  const entered = paymentCoverage({ ...base, scheduled: 5_000, entered: 2_000 });
  assert.equal(entered.basis, "entered");
  assert.equal(entered.surplus, 4_000);
  const last = paymentCoverage({ ...base, next: null });
  assert.equal(last.basis, "all remaining work");
  assert.equal(last.need, 44_000);
  assert.equal(paymentCoverage({ ...base, entered: 999_999 }).workToReach, 40_000, "never more than the work that remains");
});

// ---------------------------------------------------------------------------
// The company
// ---------------------------------------------------------------------------

const noLiabilities = { customer_deposits: 0, accounts_payable: 0, credit_cards: 0, payroll: 0, taxes: 0, loans: 0, owner: 0, other: 0 };

test("cash in the bank is not cash to spend: the owners' own figures", () => {
  // About $265,000 on deposit and slightly more than that in liabilities.
  const p = companyPosition({
    cash: { operating: 230_000, taxReserve: 20_000, operatingReserve: 10_000, undeposited: 5_000 },
    liabilities: { ...noLiabilities, customer_deposits: 150_000, accounts_payable: 60_000, credit_cards: 25_000, payroll: 8_000, taxes: 2_000, loans: 30_000 },
    openBills: 58_000, openInvoices: 40_000,
    projects: [
      { customerMoneyHeld: 120_000, coverageSurplus: 30_000, remainingCost: 200_000, unpaidCost: 40_000, remainingToCollect: 260_000 },
      { customerMoneyHeld: 45_000, coverageSurplus: -12_000, remainingCost: 80_000, unpaidCost: 18_000, remainingToCollect: 70_000 },
    ],
    taxReserveRequired: 24_000, minimumOperatingReserve: 10_000, otherProtectedReserves: 0,
    monthlyOverhead: 22_000, monthlyOwnerPayOutsideOverhead: 8_000, monthlyOwnerPay: 8_000,
  });
  assert.equal(p.totalCash, 265_000);
  assert.equal(p.heldFromProjects, 165_000);
  assert.equal(p.heldForCustomers, 165_000, "the larger of the jobs' figure and the books' deposits");
  assert.equal(p.heldBasis, "projects");
  assert.equal(p.billsOwed, 60_000, "the larger of the open bills and the payable account");
  assert.equal(p.payrollAndTaxesOwed, 10_000);
  assert.equal(p.availableToOperate, 265_000 - 165_000 - 60_000 - 25_000 - 10_000 - 24_000 - 10_000);
  assert.equal(p.availableToOperate, -29_000);
  assert.equal(p.canPayOwners, false);
  assert.equal(p.runwayMonths, 0);
  assert.equal(p.jobShortfalls, 12_000, "shortfalls are added up, never netted against another job's surplus");
  assert.equal(p.canCoverJobShortfalls, true, "the money held for customers is what pays for their jobs");
  assert.equal(p.projectCostToCome, 338_000);
  assert.equal(p.projectCollectionsToCome, 330_000);
  assert.equal(p.monthlyBurn, 30_000);
});

test("free cash gives a runway and says the owners can be paid", () => {
  const p = companyPosition({
    cash: { operating: 200_000, taxReserve: 0, operatingReserve: 0, undeposited: 0 },
    liabilities: { ...noLiabilities, customer_deposits: 90_000 },
    openBills: 10_000, openInvoices: 0,
    projects: [{ customerMoneyHeld: 40_000, coverageSurplus: 5_000, remainingCost: 0, unpaidCost: 0, remainingToCollect: 0 }],
    taxReserveRequired: 0, minimumOperatingReserve: 0, otherProtectedReserves: 0,
    monthlyOverhead: 25_000, monthlyOwnerPayOutsideOverhead: 0, monthlyOwnerPay: 8_000,
  });
  assert.equal(p.heldForCustomers, 90_000);
  assert.equal(p.heldBasis, "books");
  assert.equal(p.availableToOperate, 100_000);
  assert.equal(p.runwayMonths, 4);
  assert.equal(p.canPayOwners, true);
});

// ---------------------------------------------------------------------------
// Profit and loss
// ---------------------------------------------------------------------------

const REPORT = {
  Header: { StartPeriod: "2026-10-01", EndPeriod: "2026-12-03", ReportBasis: "Accrual" },
  Columns: { Column: [
    { ColTitle: "", ColType: "Account" },
    { ColTitle: "Oct 2026", ColType: "Money", MetaData: [{ Name: "StartDate", Value: "2026-10-01" }, { Name: "EndDate", Value: "2026-10-31" }] },
    { ColTitle: "Nov 2026", ColType: "Money", MetaData: [{ Name: "StartDate", Value: "2026-11-01" }, { Name: "EndDate", Value: "2026-11-30" }] },
    { ColTitle: "Dec 1-3, 2026", ColType: "Money", MetaData: [{ Name: "StartDate", Value: "2026-12-01" }, { Name: "EndDate", Value: "2026-12-03" }] },
    { ColTitle: "Total", ColType: "Money" },
  ] },
  Rows: { Row: [
    { type: "Section", group: "Income", Header: { ColData: [{ value: "Income" }] },
      Rows: { Row: [{ type: "Data", ColData: [{ value: "Construction income", id: "40" }, { value: "100000.00" }, { value: "140000.00" }, { value: "9000.00" }, { value: "249000.00" }] }] },
      Summary: { ColData: [{ value: "Total Income" }, { value: "100000.00" }, { value: "140000.00" }, { value: "9000.00" }, { value: "249000.00" }] } },
    { type: "Section", group: "COGS", Rows: { Row: [{ type: "Data", ColData: [{ value: "Job materials", id: "50" }, { value: "65000.00" }, { value: "91000.00" }, { value: "4000.00" }, { value: "160000.00" }] }] },
      Summary: { ColData: [{ value: "Total COGS" }, { value: "65000.00" }, { value: "91000.00" }, { value: "4000.00" }, { value: "160000.00" }] } },
    { type: "Section", group: "GrossProfit", Summary: { ColData: [{ value: "Gross Profit" }, { value: "35000.00" }, { value: "49000.00" }, { value: "5000.00" }, { value: "89000.00" }] } },
    { type: "Section", group: "Expenses", Rows: { Row: [
        { type: "Data", ColData: [{ value: "Officer compensation", id: "60" }, { value: "8000.00" }, { value: "8000.00" }, { value: "0.00" }, { value: "16000.00" }] },
        { type: "Section", Header: { ColData: [{ value: "Payroll expenses", id: "61" }, { value: "" }, { value: "" }, { value: "" }, { value: "" }] },
          Rows: { Row: [{ type: "Data", ColData: [{ value: "Wages", id: "62" }, { value: "6000.00" }, { value: "7000.00" }, { value: "500.00" }, { value: "13500.00" }] }] },
          Summary: { ColData: [{ value: "Total Payroll expenses" }, { value: "6000.00" }, { value: "7000.00" }, { value: "500.00" }, { value: "13500.00" }] } },
        { type: "Data", ColData: [{ value: "Software", id: "63" }, { value: "1,000.00" }, { value: "1,000.00" }, { value: "200.00" }, { value: "2,200.00" }] },
      ] },
      Summary: { ColData: [{ value: "Total Expenses" }, { value: "15000.00" }, { value: "16000.00" }, { value: "700.00" }, { value: "31700.00" }] } },
    { type: "Section", group: "NetIncome", Summary: { ColData: [{ value: "Net Income" }, { value: "20000.00" }, { value: "33000.00" }, { value: "4300.00" }, { value: "57300.00" }] } },
  ] },
};

test("the profit and loss report is read as QuickBooks returned it", () => {
  const r = parseProfitAndLoss(REPORT);
  assert.deepEqual(r.periods.map((p) => p.label), ["Oct 2026", "Nov 2026", "Dec 1-3, 2026"], "the report's own Total column is not a period");
  assert.deepEqual(r.totals.Income, [100_000, 140_000, 9_000]);
  assert.deepEqual(r.totals.Expenses, [15_000, 16_000, 700]);
  assert.deepEqual(r.totals.NetIncome, [20_000, 33_000, 4_300]);
  assert.deepEqual(r.accounts.find((a) => a.name === "Software")?.amounts, [1_000, 1_000, 200], "thousands separators are read");
  assert.equal(r.accounts.find((a) => a.name === "Wages")?.group, "Expenses", "a sub-account keeps its section");
  assert.equal(r.basis, "Accrual");
  assert.deepEqual(parseProfitAndLoss(null).periods, []);
  assert.deepEqual(pnlWindow(new Date("2026-12-03T15:00:00Z")), { start: "2025-12-01", end: "2026-12-03" });
});

test("overhead and margins are averaged over full months, leaving the part month out", () => {
  const r = parseProfitAndLoss(REPORT);
  const pick = (test: RegExp) => r.periods.map((_, i) => r.accounts.filter((a) => a.group === "Expenses" && test.test(a.name)).reduce((s, a) => s + a.amounts[i], 0));
  const s = summarisePnl({
    periods: r.periods, income: r.totals.Income ?? [], cogs: r.totals.COGS ?? [], expenses: r.totals.Expenses ?? [],
    netIncome: r.totals.NetIncome ?? [], ownerPay: pick(/officer/i), payroll: pick(/wages|payroll/i),
  });
  assert.equal(s.trailing.months, 2);
  assert.equal(s.trailing.income, 240_000);
  assert.equal(s.trailing.grossProfit, 84_000);
  assert.equal(s.trailing.grossPct, 35);
  assert.equal(s.trailing.netIncome, 53_000);
  assert.equal(s.monthlyOverhead, 15_500);
  assert.equal(s.monthlyOwnerPayInOverhead, 8_000);
  assert.equal(s.monthlyPayroll, 6_500);
  assert.equal(s.overheadRate, 0.1292);
  assert.equal(s.thisMonth?.netIncome, 4_300);
  const quiet = summarisePnl({ periods: [{ label: "a" }, { label: "b" }, { label: "c" }], income: [0, 50_000, 1], cogs: [0, 0, 0], expenses: [0, 10_000, 0], netIncome: [0, 40_000, 1], ownerPay: [], payroll: [] });
  assert.equal(quiet.trailing.months, 1, "months before the company had activity do not thin the average");
  assert.equal(quiet.monthlyOverhead, 10_000);
});

// ---------------------------------------------------------------------------
// Registry, pure parts
// ---------------------------------------------------------------------------

test("project ids continue the year's sequence and a name points at its company", () => {
  assert.equal(nextProjectId([], 2026), "P5-2026-0001");
  assert.equal(nextProjectId(["P5-2026-0007", "P5-2025-0040", "P5-2026-0003"], 2026), "P5-2026-0008");
  assert.equal(divisionFromText("Boise Remodeling Co"), "Boise Remodeling Co");
  assert.equal(divisionFromText("Nelson ADU"), "Boise ADU Co");
  assert.equal(divisionFromText("Smith custom home"), "Boise Construction Co");
  assert.equal(divisionFromText("Smith"), null);
});

test("the budget is the priced scope, line for line, without the options nobody bought", () => {
  const seeds = budgetSeeds({
    lines: [
      { id: "L1", taskId: "t1", division: "06", title: "Frame the addition", description: "Frame the addition\nper plan", quantity: 480, unit: "SF", cost: 6000, price: 10000, laborHours: 40 },
      { id: "L2", taskId: "t2", division: "09", description: "Paint walls and ceilings", quantity: 1, unit: "LS", cost: null, price: 5000 },
      { id: "L3", taskId: "t3", division: "12", description: "Upgrade to quartz", cost: 900, price: 1500, optional: true },
      { id: "PS1", taskId: "PS1", division: "01", title: "Superintendent", cost: 500, price: 1250, sku: "01-31-02" },
    ],
  }, { tasks: [{ id: "t1", costCode: "06-10-10" }, { id: "t2", costCode: null }] });
  assert.deepEqual(seeds.map((s) => s.scopeLineId), ["L1", "L2", "PS1"]);
  assert.equal(seeds[0].costCode, "06-10-10");
  assert.equal(seeds[0].title, "Frame the addition");
  assert.equal(seeds[1].title, "Paint walls and ceilings");
  assert.equal(seeds[1].originalCost, null, "an unknown cost stays unknown");
  assert.equal(seeds[2].internal, true, "P5's own services are marked");
  assert.deepEqual(budgetSeeds(null, null), []);
});

test("a download cannot run as a formula and quotes what needs quoting", () => {
  assert.equal(csv([["a", 1, null], ["=SUM(A1)", "x,y", 'say "hi"'], ["-5", -5]]), 'a,1,\r\n\'=SUM(A1),"x,y","say ""hi"""\r\n\'-5,-5\r\n');
});

// ---------------------------------------------------------------------------
// The whole path against a database
// ---------------------------------------------------------------------------

describe("the registry and the project view against a database", { skip: TEST_DB ? false : "TEST_DATABASE_URL not set" }, () => {
  const tag = randomBytes(4).toString("hex");
  const PARENT = `91${Date.now() % 1_000_000}1`, JOB = `91${Date.now() % 1_000_000}2`, OTHER = `91${Date.now() % 1_000_000}3`, VENDOR = `91${Date.now() % 1_000_000}4`;
  const started = new Date();
  let query: typeof import("../app/lib/db.ts").query;
  let getPool: typeof import("../app/lib/db.ts").getPool;
  let sync: typeof import("../app/lib/finance/qbo/sync.ts");
  let registry: typeof import("../app/lib/finance/project-registry.ts");
  let dashboard: typeof import("../app/lib/finance/dashboard.ts");
  let settings: import("../app/lib/finance/settings.ts").FinanceSettings;
  const savedUrl = process.env.DATABASE_URL;
  const id = (suffix: string): string => `${JOB}${suffix}`;

  before(async () => {
    process.env.DATABASE_URL = TEST_DB;
    ({ query, getPool } = await import("../app/lib/db.ts"));
    sync = await import("../app/lib/finance/qbo/sync.ts");
    registry = await import("../app/lib/finance/project-registry.ts");
    dashboard = await import("../app/lib/finance/dashboard.ts");
    settings = (await import("../app/lib/finance/settings.ts")).DEFAULT_FINANCE_SETTINGS;

    await sync.upsertCustomer({ Id: PARENT, DisplayName: `Nelson ${tag}`, Active: true });
    await sync.upsertCustomer({ Id: JOB, DisplayName: `Remodel ${tag}`, Active: true, IsProject: true, ParentRef: { value: PARENT } });
    await sync.upsertCustomer({ Id: OTHER, DisplayName: `Other job ${tag}`, Active: true, IsProject: true, ParentRef: { value: PARENT } });
    await sync.upsertVendor({ Id: VENDOR, DisplayName: `Lumber ${tag}`, Active: true });

    // The scope the job was sold on, and its accepted estimate.
    const [scope] = await query<{ id: string }>(
      `INSERT INTO scope_project (title, qbo_project_id) VALUES ($1, $2) RETURNING id`, [`Remodel ${tag}`, JOB]);
    const pricing = {
      lines: [
        { id: "L1", taskId: "t1", division: "06", title: "Frame the addition", description: "Frame the addition", quantity: 480, unit: "SF", cost: 6000, price: 10000 },
        { id: "L2", taskId: "t2", division: "09", title: "Paint", description: "Paint", quantity: 1, unit: "LS", cost: 3000, price: 5000 },
      ],
      totals: { baseCost: 9000, basePrice: 15000 },
      netPricing: { jobClass: "standard-remodel", netTarget: 0.18, grossTarget: 0.32, otherCostRate: 0.1, otherCostDollars: 0 },
    };
    const [version] = await query<{ id: string }>(
      `INSERT INTO scope_version (project_id, version_no, source, doc, pricing) VALUES ($1, 1, 'test', $2::jsonb, $3::jsonb) RETURNING id`,
      [scope.id, JSON.stringify({ summary: "", tasks: [{ id: "t1", costCode: "06-10-10" }, { id: "t2", costCode: "09-91-23" }] }), JSON.stringify(pricing)]);
    await query(
      `INSERT INTO scope_estimate (project_id, version_id, qbo_estimate_id, txn_status, total, sent_payload) VALUES ($1,$2,$3,'Accepted',15000,'{}'::jsonb)`,
      [scope.id, version.id, id("10")]);

    const txn = (type: string, qboId: string, total: number, balance: number | null, customer: string | null, raw: Record<string, unknown>) =>
      query(
        `INSERT INTO qbo_txn (qbo_id, txn_type, txn_date, due_date, total, balance, customer_qbo_id, doc_number, po_status, raw)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb)`,
        [qboId, type, raw.TxnDate ?? "2026-11-01", raw.DueDate ?? null, total, balance, customer, raw.DocNumber ?? null, raw.POStatus ?? null, JSON.stringify(raw)]);
    await txn("Estimate", id("10"), 15000, null, JOB, { TxnDate: "2026-10-01", DocNumber: "1001", TxnStatus: "Accepted" });
    await txn("Estimate", id("11"), 2000, null, JOB, { TxnDate: "2026-11-10", DocNumber: "1002", TxnStatus: "Pending" });
    await txn("Invoice", id("20"), 7500, 0, JOB, { TxnDate: "2026-10-05", DueDate: "2026-10-05", DocNumber: "2001" });
    // The bill names no customer on its header: one line is this job, one is another.
    await sync.upsertTxn("Bill", {
      Id: id("30"), TxnDate: "2026-11-15", DueDate: "2026-12-15", TotalAmt: 5000, Balance: 2500, DocNumber: "B-77", VendorRef: { value: VENDOR },
      Line: [
        { Amount: 4000, Description: "06-10-10 framing lumber", DetailType: "ItemBasedExpenseLineDetail", ItemBasedExpenseLineDetail: { ItemRef: { value: "9", name: "Materials" }, CustomerRef: { value: JOB } } },
        { Amount: 1000, Description: "other job", DetailType: "AccountBasedExpenseLineDetail", AccountBasedExpenseLineDetail: { CustomerRef: { value: OTHER } } },
      ],
    });
    await sync.upsertTxn("PurchaseOrder", {
      Id: id("40"), TxnDate: "2026-11-20", TotalAmt: 1500, DocNumber: "PO-5", POStatus: "Open", VendorRef: { value: VENDOR },
      Line: [{ Amount: 1500, Description: "paint order", DetailType: "ItemBasedExpenseLineDetail", ItemBasedExpenseLineDetail: { ItemRef: { value: "12", name: "Div 09 Finishes" }, CustomerRef: { value: JOB } } }],
    });
  });

  after(async () => {
    const mine = [PARENT, JOB, OTHER];
    await query(`DELETE FROM p5_project WHERE origin = 'quickbooks' AND created_at >= $1`, [started]);
    await query(`DELETE FROM qbo_txn_line WHERE qbo_id LIKE $1`, [`${JOB}%`]);
    await query(`DELETE FROM qbo_txn WHERE qbo_id LIKE $1`, [`${JOB}%`]);
    await query(`DELETE FROM scope_estimate WHERE qbo_estimate_id LIKE $1`, [`${JOB}%`]);
    await query(`DELETE FROM scope_version WHERE project_id IN (SELECT id FROM scope_project WHERE qbo_project_id = $1)`, [JOB]);
    await query(`DELETE FROM scope_project WHERE qbo_project_id = $1`, [JOB]);
    await query(`DELETE FROM qbo_customer WHERE qbo_id = ANY($1)`, [mine]);
    await query(`DELETE FROM vendor_profile WHERE qbo_vendor_id = $1`, [VENDOR]);
    await query(`DELETE FROM qbo_vendor WHERE qbo_id = $1`, [VENDOR]);
    await getPool().end();
    if (savedUrl === undefined) delete process.env.DATABASE_URL; else process.env.DATABASE_URL = savedUrl;
  });

  test("a bill line is stored against the project its line names", async () => {
    const [header] = await query<{ customer_qbo_id: string | null }>(`SELECT customer_qbo_id FROM qbo_txn WHERE txn_type='Bill' AND qbo_id=$1`, [id("30")]);
    assert.equal(header.customer_qbo_id, null, "the header carries no customer, which is why the old rollup read zero");
    const lines = await query<{ customer_qbo_id: string; amount: string; vendor_qbo_id: string }>(
      `SELECT customer_qbo_id, amount, vendor_qbo_id FROM qbo_txn_line WHERE txn_type='Bill' AND qbo_id=$1 ORDER BY line_no`, [id("30")]);
    assert.deepEqual(lines.map((l) => [l.customer_qbo_id, Number(l.amount), l.vendor_qbo_id]), [[JOB, 4000, VENDOR], [OTHER, 1000, VENDOR]]);
  });

  test("the registry builds the project, contract, budget, change order and milestone, once", async () => {
    const first = await registry.ensureProjectsRegistered();
    assert.ok(first.created >= 2, "both QuickBooks projects are registered");
    const [p] = await query<Record<string, string | null>>(
      `SELECT id, p5_id, name, division, status, origin, contract_amount, original_budget, approved_change_orders,
              scope_project_id, job_class, target_net_pct, target_gp_pct, other_cost_rate FROM p5_project WHERE qbo_customer_id = $1`, [JOB]);
    assert.match(p.p5_id ?? "", /^P5-\d{4}-\d{4}$/);
    assert.equal(p.name, `Nelson ${tag}: Remodel ${tag}`);
    assert.equal(p.division, "Boise Remodeling Co");
    assert.equal(p.status, "Active");
    assert.equal(Number(p.contract_amount), 15000, "the first accepted estimate is the contract");
    assert.equal(Number(p.original_budget), 9000);
    assert.equal(Number(p.approved_change_orders), 0);
    assert.ok(p.scope_project_id);
    assert.equal(p.job_class, "standard-remodel");
    assert.equal(Number(p.target_net_pct), 18);
    assert.equal(Number(p.target_gp_pct), 32);
    assert.equal(Number(p.other_cost_rate), 0.1);
    const budget = await query<{ division: string; cost_code: string; price: string; original_cost: string }>(
      `SELECT division, cost_code, price, original_cost FROM project_budget_line WHERE project_id = $1 ORDER BY sort`, [p.id]);
    assert.deepEqual(budget.map((b) => [b.division, b.cost_code, Number(b.price), Number(b.original_cost)]), [["06", "06-10-10", 10000, 6000], ["09", "09-91-23", 5000, 3000]]);
    const cos = await query<{ status: string; price: string; qbo_estimate_id: string }>(`SELECT status, price, qbo_estimate_id FROM project_change_order WHERE project_id = $1`, [p.id]);
    assert.deepEqual(cos.map((c) => [c.status, Number(c.price), c.qbo_estimate_id]), [["pending", 2000, id("11")]]);
    const ms = await query<{ name: string; amount: string; qbo_invoice_id: string }>(`SELECT name, amount, qbo_invoice_id FROM project_milestone WHERE project_id = $1`, [p.id]);
    assert.deepEqual(ms.map((m) => [m.name, Number(m.amount), m.qbo_invoice_id]), [["Invoice 2001", 7500, id("20")]]);

    const again = await registry.ensureProjectsRegistered();
    assert.deepEqual(again, { created: 0, linked: 0, budgeted: 0, changeOrders: 0, milestones: 0 }, "a second pass adds nothing");
    const [{ n }] = await query<{ n: string }>(`SELECT count(*) AS n FROM p5_project WHERE qbo_customer_id = $1`, [JOB]);
    assert.equal(Number(n), 1);
  });

  test("a planned payment of the same amount takes the invoice instead of a second milestone", async () => {
    const [p] = await query<{ id: string }>(`SELECT id FROM p5_project WHERE qbo_customer_id = $1`, [JOB]);
    await query(`INSERT INTO project_milestone (project_id, seq, name, amount, expected_on) VALUES ($1, 20, 'Rough-in draw', 5000, '2026-12-20')`, [p.id]);
    await query(
      `INSERT INTO qbo_txn (qbo_id, txn_type, txn_date, due_date, total, balance, customer_qbo_id, doc_number, raw)
       VALUES ($1,'Invoice','2026-12-01','2026-12-16',5000,5000,$2,'2002','{}'::jsonb)`, [id("21"), JOB]);
    assert.equal((await registry.ensureProjectsRegistered()).milestones, 0);
    const ms = await query<{ name: string; qbo_invoice_id: string | null }>(`SELECT name, qbo_invoice_id FROM project_milestone WHERE project_id = $1 ORDER BY seq`, [p.id]);
    assert.deepEqual(ms.map((m) => [m.name, m.qbo_invoice_id]), [["Invoice 2001", id("20")], ["Rough-in draw", id("21")]]);
  });

  test("the project view carries the cost to its lines and answers the cash question", async () => {
    const [p] = await query<{ id: string }>(`SELECT id FROM p5_project WHERE qbo_customer_id = $1`, [JOB]);
    const v = await dashboard.loadProject(Number(p.id), settings);
    assert.ok(v);
    const [framing, paint] = v.lines;
    assert.equal(framing.actual, 4000, "the bill line reached the framing line by its cost code");
    assert.equal(framing.unpaid, 2000, "half the bill is unpaid, so half of this line is");
    assert.equal(framing.paid, 2000);
    assert.equal(framing.costs[0].match.how, "cost code");
    assert.deepEqual(framing.flags, ["in progress"], "money spent on a line means it has started");
    assert.equal(paint.committed, 1500, "the open purchase order is a commitment on the only division 09 line");
    assert.equal(paint.costs[0].match.how, "division");
    assert.equal(v.unassigned.length, 0);
    const r = v.result;
    assert.equal(r.revisedContract, 15000);
    assert.equal(r.pendingChanges, 2000);
    assert.equal(r.actualCost, 4000, "the other job's line on the same bill is not this job's cost");
    assert.equal(r.committed, 1500);
    assert.equal(r.estimateAtCompletion, 9000);
    assert.equal(r.invoiced, 12500);
    assert.equal(r.collected, 7500);
    assert.equal(r.outstanding, 5000);
    assert.equal(r.percentComplete, 0.444);
    assert.equal(r.earned, 6666.67);
    assert.equal(r.customerMoneyHeld, 833.33);
    assert.equal(r.jobCash, 5500);
    assert.equal(r.projectedGrossPct, 40);
    assert.equal(r.projectedNetProfit, 4500, "15,000 less 10% company cost less 9,000");
    assert.equal(r.projectedNetPct, 30);
    assert.equal(v.health, "good");
    assert.deepEqual(v.milestones.map((m) => [m.name, m.invoiceStatus, m.open]), [["Invoice 2001", "paid", 0], ["Rough-in draw", "invoiced", 5000]]);
    assert.deepEqual(v.coverage.next, { amount: 5000, expectedOn: "2026-12-20" });
    assert.equal(v.coverage.billsOwed, 2000);
    assert.equal(v.coverage.short, false);
    assert.equal(v.divisions.map((d) => d.code).join(","), "06,09");
  });

  test("a person can move a cost, and a deleted bill leaves no cost behind", async () => {
    const [p] = await query<{ id: string }>(`SELECT id FROM p5_project WHERE qbo_customer_id = $1`, [JOB]);
    const [paintLine] = await query<{ id: string }>(`SELECT id FROM project_budget_line WHERE project_id = $1 AND division = '09'`, [p.id]);
    await query(`INSERT INTO project_cost_assignment (txn_type, qbo_id, line_no, budget_line_id) VALUES ('Bill', $1, 1, $2)`, [id("30"), paintLine.id]);
    let v = await dashboard.loadProject(Number(p.id), settings);
    assert.equal(v?.lines[1].actual, 4000);
    assert.equal(v?.lines[1].costs.find((c) => c.txnType === "Bill")?.match.how, "person");
    assert.ok(v?.lines[1].flags.includes("over budget"), "4,000 spent and 1,500 on order against a 3,000 budget");
    const lines = await import("../app/lib/finance/qbo/lines.ts");
    await query(`DELETE FROM qbo_txn WHERE txn_type='Bill' AND qbo_id=$1`, [id("30")]);
    await lines.removeLines("Bill", id("30"));
    v = await dashboard.loadProject(Number(p.id), settings);
    assert.equal(v?.result.actualCost, 0);
  });

  test("the company view reads without a profit and loss report and says what it is missing", async () => {
    const v = await dashboard.loadCompany(settings);
    assert.ok(v.projects.some((x) => x.head.qboCustomerId === JOB));
    assert.equal(v.outlook.weeks.length, 13);
    assert.ok(Number.isFinite(v.position.availableToOperate));
    assert.ok(v.pnl !== null || v.gaps.some((g) => /have not been read from QuickBooks yet/.test(g)));
  });
});
