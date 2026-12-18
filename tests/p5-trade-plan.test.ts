import {test} from "node:test";
import assert from "node:assert/strict";
import {parseTradePlan,readTradePlan,tradeReview,tradeText} from "../app/lib/finance/trade-plan.ts";
test("a missing trade or field cost is never a zero or a completed budget",()=>{
 const a=parseTradePlan("17 | Supply | 500 | 120.22 | Supplier\n17 | Install | 200 |  | Confirm field rate\nCR | Credit | -200 | 0 | Once","Bid",1);
 assert.deepEqual(tradeReview(a),{known:120.22,missing:1,total:null});
 assert.deepEqual(readTradePlan(JSON.stringify(a)),a);
 assert.deepEqual(parseTradePlan(tradeText(a),"Bid",1),a);
 a.lines[1].cost=200.11;
 assert.equal(tradeReview(a).total,320.33);
});
test("unsupported amounts and invalid layouts cannot be saved as verified numbers",()=>{
 for (const row of ["17 | Item | 500 | -1","17 | Item | 1 | 2.222","| Missing | 5 | 2","17 | Task | 1 | $1,000","17 | Task | 0 | Infinity","17 | Task | 1 | 42 | Extra | Column",""]){
  assert.throws(()=>parseTradePlan(row,"Check",1));
 }
 assert.equal(readTradePlan("invalid"),null);
});
