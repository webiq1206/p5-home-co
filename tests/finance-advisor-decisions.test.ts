import test from "node:test";
import assert from "node:assert/strict";
import {blank,day,defaults,plan,type Move,type Snapshot} from "../app/admin/finance/cash-forecast/model.ts";
import {bankingDay,lenderReceipt} from "../app/admin/finance/cash-forecast/receipt-delay.ts";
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
test("the advisor keeps lender dates and all bills even when direct customer payments move",()=>{
 const before=structuredClone(d);
 const report=analyzeDecision(d,book,undefined,{kind:"delay",days:35});
 for(const mode of ["Expected","Optimistic","Conservative"] as const){
   const baseline=plan(d,book,mode);
   assert.equal(baseline.events.find(m=>m.id===draw.id)?.date,today);
   assert.ok(lenderReceipt(draw,baseline,book.funds));
   const win=report.horizons.find(h=>h.mode===mode&&h.label==="30 days")!;
   assert.equal(win.incoming,draw.amount+funding.amount+second.amount);
   assert.equal(win.baselineClose-win.close,invoice.amount);
   assert.equal(win.outgoing,baseline.days.slice(0,30).reduce((n,r)=>n+r.outgoing,0));
   assert.ok(win.outgoing>=-supplier.amount);
 }
 assert.ok(report.actions.some(s=>s.includes("pause new work on that job")&&s.includes("unpaid bills")));
 assert.deepEqual(d,before);
 assert.equal(bankingDay("2027-05-29"),"2027-06-01");
});
test("a confirmed payer keeps a bank invoice in place and an explicit calendar edit still works",()=>{
 const verified={...book,funds:[{id:invoice.id,job:invoice.job,label:invoice.label,amount:invoice.amount,payer:"ICCU" as const}]};
 const c=blank("Agreed date","case");
 c.changes=[{id:draw.id,date:"2027-02-05",skip:false}];
 const report=analyzeDecision(d,verified,c,{kind:"delay",days:35});
 assert.match(report.recommendation,/No direct customer payment matches/);
 const view=report.horizons.find(h=>h.mode==="Expected"&&h.label==="30 days")!;
 assert.equal(view.incoming,invoice.amount+second.amount+funding.amount);
 assert.equal(view.baselineClose,view.close);
 const legacy={kind:"delay",scope:"iccu",days:30} as const;
 const prior=analyzeDecision(d,book,undefined,legacy);
 assert.match(prior.recommendation,/pause new work/);
 assert.ok(prior.horizons.every(h=>h.close===h.baselineClose));
});
test("lender timing requests explain the funding rule even when AI or prior context disagrees",()=>{
 for(const q of ["What if ICCU pays 30 days late?","ICCU +30","What if our bank draw is delayed?","What if the lender payment hasn’t arrived?","Delay a funding draw by 35 days"]){
   for(const answer of [query(q),questionToDecision(q,{kind:"priorities",followUp:false},today)]){
     assert.ok("clarify" in answer);
     assert.match(answer.clarify,/pause new work on that job/);
     assert.match(answer.clarify,/unpaid bills/);
   }
 }
 const old={kind:"delay",scope:"iccu",days:30,nextOnly:false} as const;
 const follow="How about 45 days?";
 assert.ok("clarify" in questionToDecision(follow,localIntent(follow),today,old));
 assert.deepEqual(questionToDecision(follow,localIntent(follow),today,{kind:"delay",days:30,nextOnly:true}),
   {decision:{kind:"delay",days:45,nextOnly:true}});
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
 const report={expected:data,safe:5000,issues:[]} as unknown as DecisionReport;
 const result=analyzeDecision(snapshot,book,undefined,{kind:"spend",amount:3000},{report});
 assert.equal(result.targets.safeSpend,2000);
 assert.equal(analyzeDecision(snapshot,book,undefined,{kind:"overhead",amount:1000},{report}).targets.safeSpend,null);
 assert.equal(analyzeDecision(snapshot,book,undefined,{kind:"spend",amount:1000},{report:{...report,issues:["Refresh"]}}).targets.safeSpend,null);
});
