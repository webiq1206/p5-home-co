import test from "node:test";
import assert from "node:assert/strict";
import {blank,day,defaults,plan,type Move,type Snapshot} from "../app/admin/finance/cash-forecast/model.ts";
import {bankingDay,receiptDelay} from "../app/admin/finance/cash-forecast/receipt-delay.ts";
import {analyzeDecision} from "../app/admin/finance/cash-forecast/advisor.ts";
import {localIntent,questionToDecision,questionWindow} from "../app/admin/finance/cash-forecast/questions.ts";
import type {DecisionReport} from "../app/admin/finance/cash-forecast/cfo.ts";

const today="2027-01-01";
const snapshot:Snapshot={today,sync:today,balanceSync:today,connected:true,fresh:true,warnings:[],bank:1000000,operating:1000000,
    savings:0,undeposited:0,held:0,tax:10000,reserve:20000,cards:0,taxDue:0,burn:10000,
    ar:0,ap:0,overdue:0,ytd:null,jobs:[],moves:[],actuals:[],pipeline:[],accounts:[],
    overhead:[{kind:"Owner pay",amount:9000},{kind:"Payroll tax",amount:1000}]};
const book=defaults();
book.rules.gross=20;
const draw:Move={id:"funding",date:today,amount:200000,label:"ICCU milestone",kind:"Lender draw",job:0,source:"Registry",estimated:true};
const invoice:Move={...draw,id:"client",kind:"Invoice",source:"QuickBooks",estimated:false,label:"Client",date:day(today,5),amount:9000};
const supplier:Move={...invoice,id:"bill",kind:"Bill",amount:-15000};
const second:Move={...draw,id:"other",label:"Other lender",amount:11000};
const funding:Move={...draw,id:"loan",kind:"Financing",amount:45000};
const d={...snapshot,moves:[draw,invoice,supplier,second,funding]};
const query=(q:string)=>questionToDecision(q,localIntent(q),today);
test("ICCU test moves only matched net receipts, never a bill, loan, second lender or other invoice",()=>{
 const f=plan(d,book,"Expected");
 const before=structuredClone(f.events);
 const test=receiptDelay(f);
 assert.equal(test.moves.length,1);
 assert.equal(test.arrival(draw),"2027-02-01");
 assert.deepEqual(test.events.filter(e=>e.id!==draw.id),before.filter(e=>e.id!==draw.id));
 assert.deepEqual(f.events,before);
 const r=analyzeDecision(d,book,undefined,{kind:"delay",scope:"iccu",days:30},{horizon:"30 days"});
 const win=r.horizons.find(h=>h.mode==="Expected"&&h.label==="30 days")!;
 assert.equal(win.incoming,65000);
 assert.equal(win.baselineClose-win.close,draw.amount);
 assert.ok(r.calculations.some(t=>t.includes("ICCU")&&t.includes("2027-02-01")));
 assert.equal(bankingDay("2027-05-29"),"2027-06-01");
});
test("delays use the original date once and retain a later calendar edit",()=>{
 const c=blank("ICCU 30 days late","case");
 c.changes=[{id:draw.id,date:"2027-02-05",skip:false}];
 const f=plan(d,book,"Expected",c);
 const late=receiptDelay(f,"iccu",30,c.name);
 assert.equal(late.changed.length,0);
 const r=analyzeDecision(d,book,c,{kind:"delay",scope:"iccu",days:30});
 assert.ok(r.calculations.some(t=>t.includes("No second delay")));
 const baseline=plan(d,book,"Conservative");
 assert.equal(receiptDelay(baseline).arrival(draw),"2027-02-01");
 const missing=receiptDelay(plan({...d,moves:[invoice,second]},book,"Expected"));
 assert.equal(missing.moves.length,0);
 assert.ok(missing.warnings.length>0);
});
test("question routing preserves scoped follow-ups and distinguishes monthly purchases",()=>{
 const iccu={kind:"delay",scope:"iccu",days:30,nextOnly:false} as const;
 assert.deepEqual(query("What if ICCU pays 30 days late?"),{decision:iccu});
 assert.deepEqual(query("ICCU +30"),{decision:iccu});
 const follow="How about 45 days?";
 assert.deepEqual(questionToDecision(follow,localIntent(follow),today,iccu),{decision:{...iccu,days:45}});
 assert.ok("clarify" in query("What if a vendor payment is 30 days late?"));
 assert.ok("clarify" in query("What if a named client is 30 days late?"));
 assert.deepEqual(query("Can we spend $2,800/mo on a truck?"),{decision:{kind:"overhead",amount:280000}});
 assert.equal(questionWindow("What are our priorities for the next 90 days?"),"90 days");
 assert.equal(questionWindow("What if ICCU is 30 days late?"),undefined);
});
test("a selected recommendation checks that period and still protects longer term cash",()=>{
 const future={...supplier,date:day(today,70),amount:-2000000};
 const data={...snapshot,moves:[future]};
 const near=analyzeDecision(data,book,undefined,{kind:"priorities"},{horizon:"30 days"});
 const after=analyzeDecision(data,book,undefined,{kind:"priorities"},{horizon:"90 days"});
 assert.doesNotMatch(near.recommendation,/short by/);
 assert.match(after.recommendation,/short by/);
 assert.equal(near.targets.safeSpend,0);
 assert.equal(near.deadlines.length,0);
 assert.equal(after.deadlines.length,1);
});
test("shared CFO room limits one-time and recurring suggestions, open issues always block",()=>{
 const riskRow={ownRoom:5000};
 const data={daily:Array(365).fill(riskRow)};
 const report={expected:data,late:data,safe:5000,issues:[]} as unknown as DecisionReport;
 const result=analyzeDecision(snapshot,book,undefined,{kind:"spend",amount:3000},{report});
 assert.equal(result.targets.safeSpend,2000);
 assert.equal(analyzeDecision(snapshot,book,undefined,{kind:"overhead",amount:1000},{report}).targets.safeSpend,null);
 assert.equal(analyzeDecision(snapshot,book,undefined,{kind:"spend",amount:1000},{report:{...report,issues:["Refresh"]}}).targets.safeSpend,null);
});
