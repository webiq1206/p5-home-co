import test from "node:test";
import assert from "node:assert/strict";
import { tasks, choices, dayPlus, isDate, mondayOf, keyOf, whole, price, countedCost, unitCost } from "../app/admin/growth/plan.ts";
import { validPair,isPlacementSlug } from "../app/lib/growth/placement.ts";
import { reconcile } from "../app/admin/growth/reconcile.ts";

test("a single Boise week and unique suggested tracking codes",()=>{
  assert.equal(mondayOf("2027-01-03"),"2026-12-28");
  assert.equal(dayPlus("2026-12-28",7),"2027-01-04");
  assert.equal(isDate("2027-02-29"),false);
  assert.equal(new Set(tasks.map(t=>t.key)).size,tasks.length);
  for(const [code,source,slug] of choices){
    assert.ok(validPair(code,source));assert.ok(isPlacementSlug(slug));
  }
  assert.notEqual(keyOf("Agent","jan1"),keyOf("Partner","jan1"));
  assert.equal(keyOf("Agent",null),keyOf("Agent",""));
});

test("zero outlay is different from an unreported cost or no qualified outcomes",()=>{
  assert.equal(price(""),null);assert.equal(price("0.10"),10);assert.equal(price("-2"),null);
  assert.equal(whole("three",25),null);assert.equal(whole("26",25),null);
  const cost=countedCost(2500,60,12500);
  assert.equal(cost,15000);assert.equal(unitCost(cost,3),50);assert.equal(unitCost(cost,0),null);
  assert.equal(unitCost(null,4),null);assert.equal(unitCost(0,4),0);
});

test("compare exact CRM IDs, surface unlinked and inconsistent dates, never collapse shared contacts",()=>{
  const at = new Date("2026-12-21T16:00Z");
  const state = reconcile([
    {id:"51",properties:{dealstage:"appointmentscheduled",p5_next_action_at:at.toISOString()}},
    {id:"52",properties:{dealstage:"contractsent",p5_next_action_at:null}},
    {id:"53",properties:{dealstage:"contractsent",p5_next_action_at:String(+at)}},
  ],[
    {id:"1",remote:"51",stage:"New Lead",due:at},
    {id:"2",remote:"53",stage:"Estimate Sent",due:null},
    {id:"3",remote:null,stage:"New Lead",due:null},
  ]);
  assert.equal(state.checked,3);assert.equal(state.unlinked,1);assert.equal(state.missing,1);
  assert.deepEqual(state.issues.map(i=>i.id),["52","53"]);
  assert.deepEqual(state.localOnly,["3"]);
  assert.throws(()=>reconcile([{id:"51",properties:{dealstage:"closedwon"}}],[]));
});
