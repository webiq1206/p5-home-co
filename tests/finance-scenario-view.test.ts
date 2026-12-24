import {test} from "node:test";
import assert from "node:assert/strict";
import {blank} from "../app/admin/finance/cash-forecast/model.ts";
import {combinedView,canCombine,firstView} from "../app/admin/finance/cash-forecast/scenario-view.ts";

const draw={...blank("Best case · Earlier draw","a"),changes:[{id:"first",skip:false,date:"2030-02-04"}]};
const cost={...blank("Higher quote","b"),changes:[{id:"second",skip:false,date:"2030-02-07",amount:-4100}]};
test("Only a single designated opening scenario replaces the default view",()=>{
 assert.equal(firstView([cost]),"base");
 assert.equal(firstView([cost,draw]),"a");
 assert.equal(firstView([draw,{...draw,id:"secondcase"}]),"base");
});
test("Preview merges independent changes without writing either stored plan",()=>{
 const before=JSON.stringify([draw,cost]);
 const mix=combinedView([draw,cost]);
 assert.deepEqual(mix?.changes,[...draw.changes,...cost.changes]);
 assert.equal(JSON.stringify([draw,cost]),before);
 assert.equal(combinedView([cost]),cost);
 assert.equal(combinedView([]),undefined);
});
test("Do not duplicate a draw or silently skip a project change when comparing",()=>{
 assert.equal(combinedView([draw,{...draw,id:"late"}]),undefined);
 assert.equal(combinedView([draw,{...cost,overrun:10}]),undefined);
 assert.equal(canCombine({...cost,cancel:[1]}),false);
});
