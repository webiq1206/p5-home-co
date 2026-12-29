import test from "node:test";
import assert from "node:assert/strict";
import { acceptedCosts, remainingReserve } from "../app/lib/finance/accepted-costs.ts";
import { lineFinancials, marginWarnings, projectFinancials } from "../app/lib/finance/position.ts";
import { costTarget } from "../app/lib/finance/cost-target.ts";

// Synthetic figures. No workbook or live accounts are needed.
const record = {
  policy: { pricingRelease:{digest:"test"}, directOwnerCosts:true, policyApplied:true, stockSupplyReview:true,
    jobClass:"builder-cabinets", minimumNet:0.12 },
  netPricing: { costBasis:"direct-owner", jobClass:"builder-cabinets",grossTarget:0.21,netTarget:0.12,
    otherCostRate:0.09,otherCostDollars:0,direct:790 },
  totals: {baseCost:790,profit:{reserve:0,ownerLabor:{cost:40,hours:1}}},
  lines: [{basis:"project-service",unitCost:40}],
};
const plan = acceptedCosts(JSON.stringify(record))!;
test("only the approved cost basis and reviewed class can carry the special target",()=>{
  assert.equal(plan.floorPct,12);
  assert.equal(plan.ownerUnitCost,40);
  for(const override of [{stockSupplyReview:false},{directOwnerCosts:false},{jobClass:"retail-cabinets"},{policyApplied:false}]){
    assert.equal(acceptedCosts(JSON.stringify({...record,policy:{...record.policy,...override}})),undefined);
  }
  assert.equal(acceptedCosts(null),undefined);
});
test("the accepted fixed service stays in the total and costs stay in the direct budget",()=>{
  const line=(price:number,originalCost:number)=>lineFinancials({price,originalCost,paid:0,unpaid:0,committed:0,
    projectedCost:null,revisedCost:null,progress:"upcoming"});
  const calculate=(overrun=0)=>projectFinancials({contract:1000,approvedChangePrice:0,pendingChangePrice:0,receipt:plan,
    fallbackOriginalBudget:0,fallbackCurrentBudget:0,lines:[line(875,750+overrun),line(125,40)],unassigned:{paid:0,unpaid:0,committed:0},
    estimateToComplete:null,invoiced:0,collected:0,otherCostRate:plan.rate,otherCostAmount:0,
    targetGrossPct:plan.grossPct,targetNetPct:plan.netPct});
  const p=calculate();
  assert.equal(calculate(0.4).projectedNetPct,11.96);
  assert.equal(marginWarnings(calculate(0.4),plan.floorPct)[0].level,"bad");
  assert.match(marginWarnings(calculate(0.01),plan.floorPct)[0].text,/0\.01 below/);
  assert.deepEqual([p.projectedGrossProfit,p.companyCost,p.projectedNetProfit],[210,90,120]);
  assert.deepEqual(marginWarnings(p,plan.floorPct),[]);
  assert.equal(marginWarnings(p)[0].level,"bad");
  assert.equal(marginWarnings({...p,projectedNetPct:11.9},plan.floorPct)[0].level,"bad");
  const t=costTarget({contract:1000,receipt:plan,posted:0,committed:0,fixed:90,forecast:880,baseline:880});
  assert.deepEqual([t.pct,t.office,t.other,t.variance],[12,40,750,0]);
  assert.equal(costTarget({contract:1000,target:12,posted:0,committed:0,fixed:0,forecast:null,baseline:null}).pct,20);
});
test("risk is consumed by cost overruns and released at closeout",()=>{
  const p={...plan,reserve:50};
  assert.equal(remainingReserve(p,790,false),50);
  assert.equal(remainingReserve(p,810,false),30);
  assert.equal(remainingReserve(p,850,false),0);
  assert.equal(remainingReserve(p,790,true),0);
});

import { ownerRole } from "../app/lib/finance/accepted-costs.ts";
import { matchCostToLine } from "../app/lib/finance/position.ts";
test("time consumes its one budget line and conflicting evidence needs review",()=>{
  const row={description:null,className:null,accountName:null,vendorId:null,itemName:"Project management"};
  const lines=["01-31-03","01-31-04","01-31-05"].map((costCode,i)=>({id:i+1,division:"01",vendorId:null,costCode}));
  const role=ownerRole("48",row.itemName);
  assert.equal(role,"01-31-03");
  assert.equal(ownerRole(null,row.itemName),role);
  assert.equal(ownerRole("13",row.itemName),undefined);
  assert.equal(matchCostToLine(row,lines,null,role).lineId,1);
  assert.equal(matchCostToLine(row,lines,3,role).lineId,3);
  assert.equal(matchCostToLine(row,[...lines,lines[0]],null,role).lineId,null);
  assert.equal(matchCostToLine({...row,description:"01-31-05"},lines,null,role).lineId,null);
  assert.equal(lineFinancials({price:125,originalCost:40,paid:30,unpaid:0,committed:0,
    projectedCost:null,revisedCost:null,progress:"in_progress"}).projected,40);
});
