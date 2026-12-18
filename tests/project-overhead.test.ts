import { test } from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_FINANCE } from "../lib/p5/pricing.ts";
import { planningPolicy, jobAllocation, budgetMargin } from "../app/lib/finance/overhead.ts";
import { lineFinancials, matchCostToLine, projectFinancials, summarisePnl, type ProjectInput } from "../app/lib/finance/position.ts";

const today = new Date("2026-12-20T12:00:00Z");
const policy = planningPolicy(null, today);
function sample(changes: Partial<ProjectInput> = {}) {
  return projectFinancials({
    contract: 100000, approvedChangePrice: 0, pendingChangePrice: 0,
    fallbackOriginalBudget: 85000, fallbackCurrentBudget: 85000, lines: [],
    unassigned: { paid: 0, unpaid: 0, committed: 0 }, estimateToComplete: null,
    invoiced: 0, collected: 0, otherCostRate: policy!.rate, otherCostAmount: 0,
    targetGrossPct: null, targetNetPct: null, ...changes,
  });
}

test("a tiny period denominator stays in historical reporting", () => {
  const pnl = summarisePnl({ periods: [{label:"A"}, {label:"B"}], income: [100,0],
    expenses: [1200,0], cogs:[0,0], netIncome:[-1100,0], ownerPay:[0,0], payroll:[0,0] });
  assert.equal(pnl.overheadRate, 12);
  assert.equal(policy?.rate, .20);
  assert.equal(jobAllocation(policy, pnl.overheadRate, 100000, 0), null);
  assert.equal(sample({collected: 50000, invoiced: 50000}).companyCost, 20000);
  assert.equal(sample().projectedNetProfit, -5000);
  assert.equal(sample({approvedChangePrice: 1000, pendingChangePrice: 5000}).companyCost, 20200);
});

test("project rates win and invalid or incomplete inputs withhold net margin", () => {
  assert.equal(jobAllocation(null, .12, 50000, 2000)?.credit, 0);
  assert.equal(jobAllocation(null, .12, 50000, 2000)?.rate, .12);
  for (const bad of [0, -1, 1, 1.2, NaN, Infinity]) assert.equal(jobAllocation(policy, bad, 50000, 0), null);
  assert.equal(jobAllocation(null, null, 50000, 0), null);
  assert.equal(planningPolicy({...DEFAULT_FINANCE, annualRevenue: 1}, today), null);
  assert.equal(planningPolicy({...DEFAULT_FINANCE, annualRevenue: 1680000, forecastSource:"Annual plan"}, today)?.rate,.25);
  assert.equal(sample({otherCostRate:0}).projectedNetPct, null);
  assert.equal(sample({fallbackCurrentBudget:0, fallbackOriginalBudget:0}).projectedNetPct, null);
});

test("owner salaries are credited only once up to the salary portion of recovery", () => {
  assert.equal(jobAllocation(policy, null, 100000, 0)?.credit, 0);
  assert.equal(jobAllocation(policy, null, 100000, 30000)?.credit, 9523.81);
  const allocation = jobAllocation(policy, null, 100000, 4300.12)!;
  const r = sample({ownerCredit:allocation.credit, otherCostAmount:100, estimateToComplete:86000});
  assert.equal(r.companyCost, 15799.88);
  assert.equal(r.projectedNetProfit, -1799.88);
  assert.equal(budgetMargin(r.revisedContract,r.revisedBudget,r.companyCost).net, -799.88);
  assert.equal(r.actualCost, 0);
});

test("source division is provisional and never guesses based on a different trade numbering system", () => {
  const cost = { vendorId:null, itemName:"Div 09 Wiring", accountName:null, description:null, className:null };
  const target = {id:1, title:"Div 09 | Wiring", division:"26", vendorId:null, costCode:null};
  const lines = [target, {...target,id:2,title:"Div 13 | Board",division:"09"}];
  assert.deepEqual(matchCostToLine(cost,lines),{lineId:1,division:"26",how:"QuickBooks division (review)"});
  assert.equal(matchCostToLine(cost,lines,2).lineId,2);
  assert.equal(matchCostToLine(cost,[...lines,{...target,id:3}]).lineId,null);
  assert.equal(matchCostToLine({...cost,description:"also Div 13"},lines).lineId,null);
  assert.equal(matchCostToLine({...cost,itemName:"Div 26"},lines).lineId,null);
  const line = lineFinancials({price:100000, originalCost:85000, revisedCost:null, projectedCost:null,
    paid:4000,unpaid:800,committed:0,progress:"in_progress"});
  const r=sample({lines:[line]});
  assert.equal(r.actualCost,4800);
  assert.equal(r.estimateAtCompletion,85000);
});
