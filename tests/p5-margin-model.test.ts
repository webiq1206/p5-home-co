import test from "node:test";
import assert from "node:assert/strict";
import {
  amounts, boiseDate, dollars, estimateRow, percent, rangeFor, totalFor, validDay,
  type MarginRow, type Values,
} from "../app/admin/finance/margins/model.ts";
import { priceCheck, reviewLink } from "../app/admin/finance/margins/evidence.ts";
import { officeAllocation, officeRate, type OfficePlan } from "../app/lib/finance/office-budget.ts";
import { laborLine, laborTotals } from "../app/lib/finance/p5-labor.ts";
import type { ProjectView } from "../app/lib/finance/dashboard.ts";

function row(id: number, revenue: number, cost: number, office: number | null): MarginRow {
  const values: Values = { revenue, cost, office };
  return { id, name: "Sample", code: String(id), date: "", reasons: [], ...values, ...amounts(values) };
}

test("Portfolio rates use matched revenue and dollar totals, including losses", () => {
  const jobs = [row(1, 100000, 70000, 12000), row(2, 900000, 945000, 25000)];
  const incomplete = row(3, 70000000, 100, null);
  assert.equal(incomplete.profit, 69999900);
  assert.equal(incomplete.before, null);
  const t = totalFor([...jobs, incomplete]);
  assert.deepEqual(t, { count: 2, revenue: 1000000, cost: 1015000, office: 37000, profit: -15000, before: 22000 });
  assert.equal(percent(t.profit, t.revenue), "-1.50%");
  assert.equal(percent(t.before, t.revenue), "2.20%");
  assert.equal(totalFor([incomplete]).count, 0);
  assert.throws(() => totalFor([...jobs, jobs[0]]), /duplicate/i);
  assert.throws(() => totalFor([row(1, Number.MAX_SAFE_INTEGER, 0, 0), row(2, 1, 0, 0)]));
});

test("Zero and credit periods keep expenses and signed dollars without dividing by zero", () => {
  const expense = row(1, 0, 225, 0);
  const credit = row(2, -550, 0, 0);
  assert.equal(expense.before, -225);
  assert.equal(totalFor([expense, credit]).profit, -775);
  for (const denominator of [0, -550, null]) assert.equal(percent(0, denominator), "N/A");
  assert.equal(percent(null, 120), "N/A");
  assert.equal(percent(0, 120), "0.00%");
  assert.equal(dollars(0), "$0.00");
  assert.equal(dollars(null), "N/A");
  assert.deepEqual(amounts({ revenue: 500, cost: null, office: 100 }), { profit: null, before: null });
});

const office: OfficePlan = {
  management: 10, admin: 4, accounting: 2, included: 1200,
  basis: "Original allowance", locked: { rate: 75, total: 1200 }, version: 1, draft: false,
};

// Dashboard amounts are dollars, while the QuickBooks comparison and report use cents.
function example(plan: OfficePlan = office): ProjectView {
  const line = { tagged: false, vendor: false, time: 0, committed: 0, remaining: 1600 };
  const labor = laborTotals([
    laborLine({ ...line, title: "Management and permits", budget: 1600,
      saved: { amount: plan.included, covered: plan.included } }),
    laborLine({ ...line, title: "Field crew", budget: 1500, tagged: true, saved: null }),
  ]);
  const allocation = officeAllocation(plan, labor.salary);
  return {
    head: { id: 1, name: "Test job", p5Id: "TEST-1", status: "Active", qboCustomerId: "555", office: plan },
    books: { connected: true, price: 1800000, budget: 1510127, complete: true, notes: [], estimates: [{ conflict: false }] },
    result: { revisedContract: 18000, revisedBudget: 15101.27, originalBudget: 15101.27,
      companyCost: allocation?.adjustment ?? 0, budgetVariance: 0 },
    target: { basis: "Net contract", conflict: false }, allocation, labor,
    lines: [{}], linesWithoutBudget: 0, changeOrders: [],
  } as unknown as ProjectView;
}

test("Only the locked office portion comes back once. Permits and field work stay in job costs", () => {
  const job = example();
  assert.equal(job.labor.amount, 2700);
  const result = estimateRow(job, "2024-02-29");
  assert.deepEqual(result.reasons, []);
  assert.equal(result.date, "2024-02-29");
  assert.equal(result.office, 120000);
  assert.equal(result.cost, 1510127);
  assert.equal(result.profit, 289873);
  assert.equal(result.before, 409873);
  assert.equal(percent(result.profit, result.revenue), "16.10%");
  assert.equal(percent(result.before, result.revenue), "22.77%");
});

test("Office costs outside the original budget are charged once. An explicit zero is valid", () => {
  const extra = example({ ...office, locked: undefined, included: 500 });
  const result = estimateRow(extra);
  assert.equal(result.cost, 1510127 + (officeRate * 16 - 500) * 100);
  assert.equal(result.before, 289873 + 50000);
  const zero = estimateRow(example({ ...office, management: 0, admin: 0, accounting: 0, included: 0, locked: undefined }));
  assert.equal(zero.office, 0);
  assert.equal(zero.profit, zero.before);
  assert.equal(totalFor([zero]).count, 1);
});

test("Rejects unconfirmed mappings and spending caps without blocking a linked job's actuals", () => {
  const valid = { id: "1", start: "2024-03-01", leaf: true, unique_job: true, cap: false };
  assert.equal(priceCheck(valid), "");
  assert.equal(reviewLink({ ...valid, cap: true }), "");
  for (const source of [undefined, { ...valid, leaf: false }, { ...valid, unique_job: false }, { ...valid, cap: true }]) {
    const reason = priceCheck(source);
    assert.ok(reason);
    const excluded = estimateRow(example(), "", reason);
    assert.equal(excluded.revenue, null);
    assert.equal(excluded.profit, null);
    assert.equal(totalFor([excluded]).count, 0);
  }
  for (const basis of ["Cost plus or advance", "Proposal only", "Net invoice reference", "Requote pending"]) {
    const job = example();
    job.target!.basis = basis;
    assert.equal(estimateRow(job).revenue, null);
  }
});

test("Missing inputs, draft office plans and contradictory evidence cannot create a complete pair", () => {
  const mutations: Array<(job: ProjectView) => void> = [
    j => { j.head.status = "Cancelled"; }, j => { j.books!.connected = false; },
    j => { j.books!.estimates = []; }, j => { j.books!.price++; }, j => { j.books!.budget--; },
    j => { j.books!.estimates[0].conflict = true; }, j => { j.target!.conflict = true; },
    j => { j.books!.notes = ["Check currency before relying on this job."]; },
    j => { j.allocation = null; }, j => { j.head.office = { ...office, draft: true }; },
    j => { j.labor.invalid = true; }, j => { j.linesWithoutBudget = 1; },
  ];
  for (const change of mutations) {
    const job = example();
    change(job);
    const result = estimateRow(job);
    assert.ok(result.reasons.length);
    assert.equal(totalFor([result]).count, 0);
  }
});

test("Approved local changes enter once. Pending changes and accepted QuickBooks amounts are not added again", () => {
  const job = example();
  const change = { id: 1, title: "Addition", number: "1", status: "approved" as const, price: 20, cost: 0,
    qboEstimateId: null, decidedOn: "2024-06-30", note: null };
  job.changeOrders = [change, { ...change, id: 2, status: "pending", price: 3000 },
    { ...change, id: 3, qboEstimateId: "500" }];
  job.result.revisedContract += 20;
  assert.equal(estimateRow(job).revenue, 1802000);
  job.changeOrders[0].cost = 10;
  assert.equal(estimateRow(job).cost, null);
  job.result.revisedBudget += 10;
  job.books!.budget += 1000;
  assert.equal(estimateRow(job).cost, 1511127);
});

test("Boise dates and inclusive windows handle midnight, leap years, quarters, halves and invalid inputs", () => {
  assert.equal(boiseDate(new Date("2025-01-01T06:59:59Z")), "2024-12-31");
  assert.equal(boiseDate(new Date("2025-01-01T07:00:00Z")), "2025-01-01");
  assert.equal(boiseDate(new Date("2024-07-01T05:59:59Z")), "2024-06-30");
  assert.equal(boiseDate(new Date("2024-07-01T06:00:00Z")), "2024-07-01");
  const day = { start: "2024-02-29", end: "2024-02-29" };
  const range = (preset: string, year = "2024") => rangeFor(preset, year, "2025-03-22", day);
  assert.deepEqual(range("custom"), day);
  assert.deepEqual(range("all"), { start: "", end: "" });
  assert.deepEqual(range("ytd"), { start: "2025-01-01", end: "2025-03-22" });
  assert.deepEqual(range("year"), { start: "2024-01-01", end: "2024-12-31" });
  assert.deepEqual(range("m2"), { start: "2024-02-01", end: "2024-02-29" });
  assert.deepEqual(range("m2", "2023"), { start: "2023-02-01", end: "2023-02-28" });
  for (const [preset, start, end] of [
    ["q1","01-01","03-31"], ["q2","04-01","06-30"], ["q3","07-01","09-30"], ["q4","10-01","12-31"],
    ["h1","01-01","06-30"], ["h2","07-01","12-31"],
  ]) assert.deepEqual(range(preset), { start: "2024-" + start, end: "2024-" + end });
  assert.equal(validDay("2023-02-29"), false);
  assert.equal(rangeFor("custom", "", "2025-01-01", { ...day, end: "2024-02-28" }), null);
  for (const invalid of ["q0", "q5", "h3", "m13", "invalid"]) assert.equal(range(invalid), null);
  assert.equal(range("year", "2024x"), null);
});
