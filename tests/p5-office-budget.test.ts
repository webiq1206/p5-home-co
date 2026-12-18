import { test } from "node:test";
import assert from "node:assert/strict";
import { officePlan, officeAllocation, officeRate, type OfficePlan } from "../app/lib/finance/office-budget.ts";
import { projectFinancials } from "../app/lib/finance/position.ts";

const draft:OfficePlan={management:32,admin:4,accounting:4,included:3000,basis:"Four weeks",draft:true,version:1};
const plan={...draft,draft:false};
function scenario(officeAdjustment:number|null,price=50000) {
  return projectFinancials({contract:price,approvedChangePrice:0,pendingChangePrice:0,
    fallbackOriginalBudget:37000,fallbackCurrentBudget:37000,lines:[],
    unassigned:{paid:2000,unpaid:150,committed:100},estimateToComplete:null,invoiced:5000,collected:1000,
    otherCostRate:.2,ownerCredit:3000,otherCostAmount:0,officeAdjustment,targetGrossPct:null,targetNetPct:null});
}
test("fixed office recovery includes the current management allowance once",()=>{
  const a=officeAllocation(plan,8000)!;
  assert.equal(officeRate,125); assert.equal(a.total,5000);
  assert.equal(a.adjustment,2000);
  const r=scenario(a.adjustment);
  assert.equal(r.projectedNetProfit,11000);
  assert.equal(r.projectedNetPct,22);
  assert.equal(r.estimateAtCompletion,37000);
  assert.equal(r.companyCost,scenario(a.adjustment,80000).companyCost);
  assert.equal(r.jobCash,scenario(null).jobCash);
  assert.equal(r.remainingCost,scenario(null).remainingCost);
});
test("draft, unconfirmed and malformed office inputs do not manufacture profit",()=>{
  for(const input of [null,draft,{...plan,admin:-1},{...plan,management:NaN},{...plan,accounting:Infinity},{...plan,included:6000},{...plan,basis:""}])
    assert.equal(officeAllocation(input,8000),null);
  assert.equal(officeAllocation(plan,2999),null);
  for (const v of [null,-1,Infinity,NaN])assert.equal(scenario(v).projectedNetPct,null);
  assert.equal(officePlan('{"management":12}'),null);
  assert.deepEqual(officePlan(JSON.stringify(plan)),plan);
});
test("each office role uses the same rate and separately costed field payroll receives no credit",()=>{
  for(const role of ["management","admin","accounting"]) {
    const extra={...plan,[role]:plan[role as "management"|"admin"|"accounting"]+0.25};
    assert.equal(officeAllocation(extra,8000)?.adjustment,2031.25);
  }
  assert.equal(officeAllocation(plan,50000)?.credit,3000);
  assert.equal(officeAllocation({...plan,included:5000},5000)?.adjustment,0);
  assert.equal(scenario(0).projectedNetPct,26);
});
