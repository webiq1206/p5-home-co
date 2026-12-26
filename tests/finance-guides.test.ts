import test from "node:test";
import assert from "node:assert/strict";
import {adminGuide} from "../app/admin/guided-tasks.ts";
import {reviewGuide,correctionProof} from "../app/admin/finance/cash-forecast/review-guide.ts";
import {defaults,type Snapshot} from "../app/admin/finance/cash-forecast/model.ts";
import type {DecisionReport} from "../app/admin/finance/cash-forecast/cfo.ts";
import type {ReviewData} from "../app/lib/finance/qbo/review.ts";

test("help stays inside the viewer's staff destinations",()=>{
 for(const area of ["dashboard","kb","leads","scopes","pricing","finance"]){
   for(const step of adminGuide(area,"/admin",false,false).steps)
     assert.match(step.href,/^\/(?:scopes|admin(?:\/(?:kb|lead-manager))?)(?:$|\/|#)/);
 }
 assert.equal(adminGuide("dashboard","/admin",true,false).steps[0].href,"/admin/finance/cash-forecast#guided-review");
 assert.ok(!adminGuide("scopes","/scopes",false,false).steps.some(s=>s.href==="/admin/pricing"));
 assert.ok(adminGuide("scopes","/scopes",true,true).steps.some(s=>s.href==="/admin/pricing"));
});
const data={today:"2026-12-25",fresh:true,connected:true,sync:"2026-12-25T22:00:00Z",evidence:{lastComplete:"2026-12-25T22:00:00Z"},
 bankCheck:{checks:[],feed:{at:"2026-12-25T04:00:00Z",count:0}},
 budgetCoverage:{current:true,matched:2,review:3,total:6,caps:1}} as unknown as Snapshot;
const decision={expected:{firstBank:{date:"2027-03-01",bankLow:-7613916}},issues:[],safe:470000} as unknown as DecisionReport;
test("a stale feed, unanswered evidence and preview cannot look like a completed check",()=>{
 const b=defaults(),before=JSON.stringify([data,b,decision]);
 const guide=reviewGuide(data,b,null,decision,true);
 assert.equal(guide.steps.length,9);
 assert.ok(guide.steps.every(s=>s.attention));
 assert.match(guide.steps[1].status!,/No count for today/);
 assert.match(guide.steps[6].status!,/2 matched · 1 cost plus · 3 to check/);
 assert.match(guide.steps[7].status!,/76,139.16/);
 assert.match(guide.steps[7].help,/Feb 26, 2027/);
 assert.equal(guide.steps[7].href,"#cfo-months");
 assert.match(guide.steps[7].help,/pause new work on that job/);
 assert.match(guide.steps[7].help,/unpaid bills/);
 assert.doesNotMatch(JSON.stringify(guide),/ICCU|delay test|both tests|cfo-compare/);
 assert.equal(JSON.stringify([data,b,decision]),before);
 const stale=reviewGuide({...data,fresh:false},b,null,decision,false);
 assert.match(stale.steps[6].status!,/Refresh/);
 assert.doesNotMatch(stale.steps[7].status!,/76,139/);
 assert.doesNotMatch(stale.steps[8].status!,/4,700/);
});
test("a sandbox response or pending write never counts as verified live evidence",()=>{
 const row={mode:"sandbox",confirmed:1,awaiting:0,lastConfirmed:"2026-12-25T19:22:00Z"};
 const text=(overrides:object)=>correctionProof({corrections:{...row,...overrides}} as unknown as ReviewData);
 assert.match(text({}),/Test company/);
 assert.match(text({mode:"production",awaiting:1}),/awaiting confirmation/);
 assert.match(text({mode:"production",confirmed:0}),/No live/);
 assert.match(text({mode:"production"}),/1 verified/);
});
