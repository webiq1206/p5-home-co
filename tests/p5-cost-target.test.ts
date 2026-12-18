import {test} from "node:test";
import assert from "node:assert/strict";
import {costTarget,internalTarget} from "../app/lib/finance/cost-target.ts";
import {parseTradePlan} from "../app/lib/finance/trade-plan.ts";

const sample={contract:10000,target:15,office:{management:4,admin:2,accounting:2,version:1,draft:false,basis:"reviewed",included:300},fixed:100,
  posted:1100,committed:100,baseline:7900,forecast:8400};
test("cost limits use net price and full office recovery once, leaving the source budget alone",()=>{
  const t=costTarget(sample);
  assert.deepEqual([t.pct,t.profit,t.limit,t.office,t.other,t.remaining,t.baseRoom,t.variance,t.excess],
    [20,2000,8000,1000,6900,5700,100,-400,400]);
  assert.equal(sample.target,15);
  assert.equal(internalTarget(30),30);
  assert.equal(internalTarget(null),20);
});
test("unknown or unreviewed costs are never a profit forecast",()=>{
  const draft=parseTradePlan("01|Work|3500||Open\n02|Supply||1100|Posted\nADJ|Discount|-200|0|Credit","Invoice 1",1);
  const t=costTarget({...sample,contract:0,draft,office:{...sample.office,draft:true}});
  assert.deepEqual([t.price,t.missing,t.known,t.used,t.remaining,t.variance,t.forecast],[3300,1,1100,1200,340,null,null]);
  assert.equal(costTarget({...sample,office:null}).other,null);
  assert.equal(costTarget({...sample,draft}).conflict,true);
  assert.equal(costTarget({...sample,draft}).forecast,null);
});
test("caps, advances and competing options have no fixed-price margin",()=>{
  for(const purpose of ["Phase 1 cost plus","Two option packages, requote pending.","Deposit only"]){
    const t=costTarget({...sample,draft:parseTradePlan("01|Work|500|200|",purpose,1)});
    assert.deepEqual([t.price,t.profit,t.limit,t.variance,t.forecast],[null,null,null,null,null]);
  }
  assert.equal(costTarget({...sample,contractType:"Cost Plus"}).price,null);
  assert.equal(costTarget({...sample,contract:0}).limit,null);
});
test("bid is a reference only and keeps cents, fixed charges and discounts",()=>{
  const draft=parseTradePlan("01|Scope|1229.38||Unknown","New build proposal",1);
  const t=costTarget({...sample,contract:0,draft});
  assert.deepEqual([t.basis,t.limit,t.profit,t.excess,t.variance],["Proposal only",983.5,245.88,1316.5,null]);
});
