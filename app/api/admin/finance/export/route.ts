import { rateFor } from "../../../../lib/finance/office-budget.ts";
/**
 * Downloads of the financial dashboard as CSV: the company position, or every
 * budget line and cost of one project. Administrators and managers only; the
 * figures are internal and are never cached.
 */

import { getSessionUser } from "../../../../lib/auth.ts";
import { csv, type Cell } from "../../../../lib/finance/csv.ts";
import { loadCompany, loadProject } from "../../../../lib/finance/dashboard.ts";
import { loadFinanceSettings } from "../../../../lib/finance/settings.ts";
import { divisionName } from "../../../../lib/scopes/divisions.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function file(name: string, body: string): Response {
  return new Response(body, {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="${name}"`,
      "cache-control": "no-store",
    },
  });
}

export async function GET(request: Request): Promise<Response> {
  const user = await getSessionUser();
  if (!user || (user.role !== "administrator" && user.role !== "manager")) {
    return Response.json({ error: "Sign in as an administrator or manager." }, { status: 401, headers: { "cache-control": "no-store" } });
  }
  const url = new URL(request.url);
  const settings = await loadFinanceSettings();
  const stamp = new Date().toISOString().slice(0, 10);

  if (url.searchParams.get("report") === "project") {
    const v = await loadProject(Number(url.searchParams.get("id")), settings);
    if (!v) return Response.json({ error: "No such project." }, { status: 404 });
    const r = v.result;
    const rows: Cell[][] = [
      ["Project", v.head.name, v.head.p5Id, v.head.status],
      ["Original contract", r.originalContract], ["Approved change orders", r.approvedChanges],
      ["Pending change orders", r.pendingChanges], ["Revised contract", r.revisedContract],
      ["Invoiced", r.invoiced], ["Payments received", r.collected], ["Outstanding", r.outstanding],
      ["Original budget", r.originalBudget], ["Revised budget", r.revisedBudget], ["Actual cost", r.actualCost],
      ["Committed", r.committed], ["Remaining projected expenses", r.remainingCost],
      ["Estimated cost at completion", r.estimateAtCompletion], ["Budget variance", r.budgetVariance],
      ["Percent complete", Math.round(r.percentComplete * 1000) / 10],
      ["Internal net target %",v.target?.pct??null],["Target basis",v.target?.basis??null,v.target?.price??null],
      ["Target profit",v.target?.profit??null],["All-in cost limit",v.target?.limit??null],
      ["Office allowance including drafts",v.target?.office??null],["Other work limit",v.target?.other??null],
      ["Unpriced worksheet rows",v.target?.missing??null],["Room after known costs (upper bound)",v.target?.remaining??null],
      ["Forecast including office",v.target?.forecast??null],["Room after forecast",v.target?.variance??null],
      ["Projected gross profit", r.projectedGrossProfit, r.projectedGrossPct],
      ["Budgeted gross profit", v.plan?.gross ?? null, v.plan?.grossPct ?? null],
      ["Overhead basis", v.allocation?.basis ?? "Needs review"],
      ["Office plan",!v.head.office?"Missing":v.head.office.draft?"Draft":"Forecast"],
      ["01-31-03 Management hours",v.head.office?.management??null],
      ["01-31-04 Administration hours",v.head.office?.admin??null],
      ["01-31-05 Accounting hours",v.head.office?.accounting??null],
      ["Office recovery per hour",rateFor(v.head.office)],
      ["Original office allowance protected",v.head.office?.locked?.total??null],
      ["Forecast office recovery",v.allocation?.total??null],
      ["P5 labor within direct costs",v.labor.amount],
      ["P5 labor also in payroll",v.labor.covered],
      ["Lines to check for labor overlap",v.labor.review],
      ["Office recovery already budgeted", v.allocation?.credit ?? null],
      ["Additional office and fixed costs", v.plan ? r.companyCost : null],
      ["Budgeted net profit", v.plan?.net ?? null, v.plan?.netPct ?? null],
      ["Projected net profit", v.plan ? r.projectedNetProfit : null, r.projectedNetPct],
      [],
      ["Division", "Cost code", "Line", "Quantity", "Unit", "Charged to client", "Original budget", "Revised budget",
        "Projected cost", "Actual cost", "Paid", "Billed unpaid", "Committed", "Estimated remaining", "Variance", "Variance %",
        "Projected profit", "Projected margin %", "Actual profit", "Vendor", "Start", "Finish", "Status", "P5 internal", "P5 labor in budget", "Also in payroll", "Check labor"],
      ...v.lines.map((l) => [
        `${l.division} ${divisionName(l.division)}`, l.costCode, l.title, l.quantity, l.unit, l.price, l.originalCost, l.budget,
        l.projected, l.actual, l.paid, l.unpaid, l.committed, l.remaining, l.variance, l.variancePct,
        l.projectedProfit, l.projectedMarginPct, l.actualProfit, l.vendorName, l.startsOn, l.endsOn, l.flags.join("; "), l.internal ? "yes" : "", l.p5Labor?.amount??0, l.p5Labor?.covered??0, l.p5Labor?.review?"review":"",
      ]),
      [],
      ...(v.head.tradeDraft?[
        ["Private worksheet only",v.head.tradeDraft.purpose],
        ["Code","Trade description","Reference price","Draft cost","Review"],
        ...v.head.tradeDraft.lines.map(l=>[l.code,l.title,l.sale,l.cost,l.note]),
        []
      ]:[]),
      ["Payment", "Amount", "Status", "Invoice", "Invoice date", "Expected", "Received", "Still to come", "Expenses to reach", "Internal labor"],
      ...v.milestones.map((m) => [m.name, m.amount, m.invoiceStatus, m.docNumber, m.invoiceOn, m.expectedOn, m.received, m.open, m.expensesToReach, m.internalLabor]),
      [],
      ["Cost date", "Type", "Number", "Vendor", "Description", "Amount", "Paid", "Unpaid", "Committed", "Budget line", "Matched by", "QuickBooks id"],
      ...v.costs.map((c) => [
        c.date, c.txnType, c.docNumber, c.vendor, [c.description, c.itemName, c.accountName].filter(Boolean).join(" | "),
        c.amount, c.paid, c.unpaid, c.committed, v.lines.find((l) => l.id === c.match.lineId)?.title ?? "", c.match.how, c.qboId,
      ]),
    ];
    return file(`${v.head.p5Id}-${stamp}.csv`, csv(rows));
  }

  const v = await loadCompany(settings);
  const p = v.position;
  const rows: Cell[][] = [
    ["P5 Home Co position", stamp],
    ["Timing", "Job records only. See Financial dashboard for planned progress payments and the operating plan."],
    ["Cash on hand", p.totalCash], ["Held for customers", p.heldForCustomers], ["Bills we owe", p.billsOwed],
    ["Credit cards", p.cardsOwed], ["Payroll and taxes owed", p.payrollAndTaxesOwed], ["Set aside for income tax", p.taxSetAside],
    ["Operating reserve", p.reserves], ["Available to operate", p.availableToOperate],
    ["Monthly overhead and owner pay", p.monthlyBurn], ["Runway months", p.runwayMonths],
    ["Customers owe us", v.openInvoices], ["We owe vendors", v.openBills],
    ["Cash in 30 days", v.outlook.at30], ["Cash in 60 days", v.outlook.at60], ["Cash in 90 days", v.outlook.at90],
    [],
    ["Liability group", "Account", "Type", "Balance"],
    ...v.liabilities.groups.flatMap((g) => g.accounts.map((a) => [g.label, a.name, a.accountType, a.balance] as Cell[])),
    [],
    ["Project", "Id", "Status", "Revised contract", "Invoiced", "Received", "Revised budget", "Actual cost", "Committed",
      "Cost at completion", "Percent complete", "Projected gross profit", "Gross %", "Projected net profit", "Net %",
      "Held for the job", "Cash to next payment", "Health", "P5 labor in budget", "Also in payroll", "Labor lines to review",
       "Internal net target %","Reference","Target basis $","Profit target","All-in cost limit","Other work limit","Unpriced rows","Room after known costs (upper bound)","Room after forecast"],
    ...v.projects.map((x) => [
      x.head.name, x.head.p5Id, x.head.status, x.result.revisedContract, x.result.invoiced, x.result.collected,
      x.result.revisedBudget, x.result.actualCost, x.result.committed, x.result.estimateAtCompletion,
      Math.round(x.result.percentComplete * 1000) / 10, x.result.projectedGrossProfit, x.result.projectedGrossPct,
      x.plan ? x.result.projectedNetProfit : null, x.result.projectedNetPct, x.result.customerMoneyHeld, x.coverage.surplus, x.health, x.labor.amount, x.labor.covered, x.labor.review,
      x.target?.pct??null,x.target?.basis??null,x.target?.price??null,x.target?.profit??null,x.target?.limit??null,
      x.target?.other??null,x.target?.missing??null,x.target?.remaining??null,x.target?.variance??null,
    ]),
    [],
    ["Week of", "In", "Out", "Cash at week end"],
    ...v.outlook.weeks.map((w) => [w.weekStart, w.inflow, w.outflow, w.closing]),
  ];
  return file(`p5-position-${stamp}.csv`, csv(rows));
}
