import test from "node:test";
import assert from "node:assert/strict";
import { loadPosted, parsePosted, postedMargins } from "../app/admin/finance/margins/actuals.ts";

const start = "2024-07-01", end = "2024-12-31";
const now = Date.parse("2025-01-01T18:00:00Z");
const job = "888888";
const line = (value: string, label = "Total", id?: string) =>
  ({ ColData: [{ value: label, id }, { value }] });
const data = (id: string, name: string, value: string) =>
  ({ type: "Data", ...line(value, name, id) });
const section = (group: string, total: string, children: unknown[] = []) =>
  ({ type: "Section", group, Summary: line(total), Rows: { Row: children } });
function statement(rows: unknown[], header: Record<string, unknown> = {}) {
  return {
    Header: {
      Time: new Date(now).toISOString(), ReportName: "ProfitAndLoss", Customer: job,
      StartPeriod: start, EndPeriod: end, ReportBasis: "Accrual", Currency: "USD",
      SummarizeColumnsBy: "Total", Option: [{ Name: "NoReportData", Value: "false" }],
      ...header,
    },
    Columns: { Column: [{ ColType: "Account" }, { ColType: "Money" }] },
    Rows: { Row: rows },
  };
}
const parse = (report: unknown) => parsePosted(report, job, start, end, now);
const sales = section("Income", "1,024.90", [
  data("a", "Service income", "1200"), data("b", "Customer credits", "-175.10"),
]);
const simple = [sales, section("NetIncome", "1024.90")];
const blank = { Option: [{ Name: "NoReportData", Value: "true" }] };

test("Totals reconcile with signed credits, parent postings, nested accounts and other groups", () => {
  const parent = {
    type: "Section", Header: line("15.10", "Materials", "c"),
    Rows: { Row: [data("d", "Hardware", "100.10"), data("e", "Returns", "-5.2")] },
    Summary: line("110.00"),
  };
  const s = statement([sales, section("COGS", "110", [parent]), section("GrossProfit", "914.90"),
    section("Expenses", "305.75", [
      data("f", "Project management wages", "120.5"),
      data("g", "Accounting salaries", "55.25"),
      data("h", "Internal administration labor", "20"),
      data("i", "Field payroll", "90"), data("j", "Permit fees", "10"),
      data("k", "External accounting fees", "10"),
    ]),
    section("NetOperatingIncome", "609.15"),
    section("OtherIncome", "21", [data("l", "Rebate", "21")]),
    section("OtherExpenses", "2", [data("m", "Expense", "2")]),
    section("NetOtherIncome", "19"), section("NetIncome", "628.15")]);
  assert.deepEqual(parse(s), { revenue: 104590, cost: 41775, office: 19575, reasons: [] });
});

test("No posted payroll is zero. Ambiguous expense accounts suspend the addback only", () => {
  assert.deepEqual(parse(statement(simple)), { revenue: 102490, cost: 0, office: 0, reasons: [] });
  for (const label of ["Payroll", "Salaries & wages", "Administration", "Management",
    "Field and admin wages", "Internal project management labor and fees"]) {
    const s = statement([section("Expenses", "3.21", [data("a", label, "3.21")]), section("NetIncome", "-3.21")]);
    const result = parse(s);
    assert.equal(result.cost, 321);
    assert.equal(result.revenue, 0);
    assert.equal(result.office, null);
    assert.equal(result.reasons.length, 1);
  }
});

test("No activity requires evidence. Missing or contradictory rows cannot silently become zero", () => {
  const empty = { revenue: 0, cost: 0, office: 0, reasons: [] };
  assert.deepEqual(parse(statement([], blank)), empty);
  assert.deepEqual(parse(statement([section("NetIncome", "0.00")], blank)), empty);
  assert.equal(parse(statement([])).revenue, null);
  assert.equal(parse(statement(simple, blank)).revenue, null);
  assert.equal(parse({}).revenue, null);
});

test("Rejects company-wide or wrong-job reports, extra filters, wrong period, basis, currency or time", () => {
  for (const changes of [{ Customer: undefined }, { Customer: "777777" }, { Customer: job + ",777777" },
    { Class: "9999" }, { StartPeriod: "2024-06-30" }, { EndPeriod: "2025-01-01" },
    { ReportName: "BalanceSheet" }, { ReportBasis: "Cash" }, { Currency: "CAD" },
    { SummarizeColumnsBy: "Months" }, { Time: "invalid" }, { Time: new Date(now - 3600000).toISOString() },
    { Time: new Date(now + 3600000).toISOString() }]) {
    const result = parse(statement(simple, changes));
    assert.deepEqual([result.revenue, result.cost, result.office], [null, null, null]);
  }
  const extra = statement(simple);
  extra.Columns.Column.push({ ColType: "Money" });
  assert.equal(parse(extra).revenue, null);
});

test("Malformed money, duplicates, inconsistent details and bad net totals are not usable", () => {
  for (const rows of [[sales], [sales, sales, section("NetIncome", "2049.80")],
    [sales, section("NetIncome", "1024.91")], [sales, section("GrossProfit", "0"), simple[1]],
    [section("COGS", "8.00", [data("a", "Materials", "7.99")]), section("NetIncome", "-8")],
    [section("Expenses", "2", [data("a", "Wages", "1"), data("a", "Wages", "1")]), section("NetIncome", "-2")],
    ...["", "bad", "12.3.4", "12,00", "3.254", "9007199254740993.01"].map(s => [section("NetIncome", s)])]) {
    assert.equal(parse(statement(rows)).cost, null);
  }
});

test("Read once per distinct job, bounded concurrency, no unfiltered requests or provider error text", async () => {
  const calls: string[] = [];
  let inFlight = 0, peak = 0;
  const results = await loadPosted([job, job, "777771", "777772", "777773", "777774", "", "9&bad"], start, end,
    async (path, options) => {
      const url = new URL(path, "https://example.invalid");
      const params = url.searchParams;
      assert.equal(url.pathname, "/reports/ProfitAndLoss");
      assert.equal(params.get("start_date"), start);
      assert.equal(params.get("end_date"), end);
      assert.equal(params.get("accounting_method"), "Accrual");
      assert.equal(params.get("summarize_column_by"), "Total");
      assert.equal(options.cache, "no-store");
      const Customer = params.get("customer")!;
      calls.push(Customer);
      peak = Math.max(peak, ++inFlight);
      await new Promise(resolve => setTimeout(resolve, 5));
      inFlight--;
      if (Customer === "777774") throw Error("private error details");
      return statement(simple, { Customer, Time: new Date().toISOString() });
    });
  assert.deepEqual(calls.sort(), ["777771", "777772", "777773", "777774", job]);
  assert.ok(peak > 0 && peak <= 3);
  assert.equal(results.get(job)?.revenue, 102490);
  assert.equal(results.get("777774")?.revenue, null);
  assert.doesNotMatch(JSON.stringify([...results]), /private error/);
  assert.equal(results.get("9&bad")?.revenue, null);
  let invalidCalls = 0;
  for (const invalid of ["2024-02-30", "2025-01-01"]) {
    const bad = await loadPosted([job], invalid, end, async () => { invalidCalls++; });
    assert.equal(bad.get(job)?.cost, null);
  }
  assert.equal(invalidCalls, 0);
  assert.equal((await postedMargins([], start, end)).size, 0);
});

test("A blank section is structural only when the header and footer are empty and no activity is present",()=>{
  const none={type:"Section",group:"Expenses",Header:line("","Expenses"),Summary:line("","Total expenses")};
  assert.equal(parse(statement([sales,none,section("NetIncome","1024.90")])).cost,0);
  const broken={...none,Rows:{Row:[data("x","Materials","8.99")]}};
  assert.equal(parse(statement([sales,broken,section("NetIncome","1024.90")])).cost,null);
  assert.equal(parse(statement([sales,{...none,Header:line("2")},section("NetIncome","1024.90")])).cost,null);
});

test("Empty account-only report skeletons require Intuit's no-data flag and no detail",()=>{
  const skeleton={group:"NetIncome",type:"Section",Summary:{ColData:[{value:"Net income"}]}};
  const report=statement([skeleton],blank);
  report.Columns.Column.pop();
  assert.equal(parse(report).revenue,0);
  assert.equal(parse({...report,Header:statement([]).Header}).revenue,null);
  assert.equal(parse({...report,Rows:{Row:[skeleton,sales]}}).revenue,null);
  assert.equal(parse({...report,Rows:{Row:[section("NetIncome","1")]}}).revenue,null);
});
