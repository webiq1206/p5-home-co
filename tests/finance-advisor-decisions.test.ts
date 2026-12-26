import test from "node:test";
import assert from "node:assert/strict";
import {blank,day,defaults,plan,type Move,type Snapshot} from "../app/admin/finance/cash-forecast/model.ts";
import {bankingDay,lenderReceipt} from "../app/admin/finance/cash-forecast/receipt-delay.ts";
import {analyzeDecision,billChoices,iccuDraws} from "../app/admin/finance/cash-forecast/advisor.ts";
import {intentKeywords,localIntent,questionToDecision,questionWindow} from "../app/admin/finance/cash-forecast/questions.ts";
import {mapFor,period} from "../app/admin/finance/cash-forecast/map-reserves.ts";
import {drawTiming} from "../app/admin/finance/cash-forecast/draw-timing.ts";
import {decisions,type DecisionReport} from "../app/admin/finance/cash-forecast/cfo.ts";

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
test("a verified ICCU test moves just the selected receipt, keeps a two-week follow-up local and uses the map's reserve math",()=>{
 const verified={...book,rules:{...book.rules,minimum:1100000},funds:[{id:draw.id,job:draw.job,label:draw.label,amount:draw.amount,payer:"ICCU" as const}]};
 const original=structuredClone(verified);
 const f=plan(d,verified,"Expected"),draws=iccuDraws(f,verified);
 assert.equal(draws.length,1);
 const q="What if ICCU pays 30 days late?",follow="What if we wait two weeks?";
 const answer=questionToDecision(q,localIntent(q),today,undefined,draws);
 assert.ok("decision" in answer);
 const {decision}=answer;
 assert.equal(decision.iccu?.id,draw.id);
 assert.equal(decision.days,30);
 const after=questionToDecision(follow,localIntent(follow),today,decision,draws);
 assert.ok("decision" in after);
 assert.deepEqual(after.decision,{...decision,days:14});
 const report=decisions(d,f,verified,"Expected",undefined,false);
 const trial=analyzeDecision(d,verified,undefined,decision,{report,horizon:"30 days"});
 assert.ok(trial.scenario);
 const preview=plan(d,verified,"Expected",trial.scenario);
 assert.equal(preview.events.find(e=>e.id===draw.id)?.date,day(today,30));
 assert.deepEqual(preview.events.filter(e=>e.id!==draw.id),f.events.filter(e=>e.id!==draw.id));
 const comparison=mapFor(d,preview,verified,trial.scenario,decisions(d,preview,verified,"Expected",trial.scenario,true));
 const span=period(comparison.days.slice(0,30));
 const win=trial.horizons.find(h=>h.mode==="Expected"&&h.label==="30 days")!;
 assert.equal(win.close,span.closing);
 assert.equal(win.baselineClose-win.close,draw.amount);
 assert.deepEqual(win.outside,{low:span.low.outside,date:span.low.date,gap:span.low.short,first:span.first});
 assert.match(trial.recommendation,/Short by/);
 assert.deepEqual(verified,original);
 assert.equal(iccuDraws(f,book).length,0);
 const ambiguous=[...draws,{...draws[0],id:"second"}];
 assert.ok("clarify" in questionToDecision(q,localIntent(q),today,undefined,ambiguous));
 assert.deepEqual(questionToDecision(q,localIntent(q),today,undefined,ambiguous,draw.id),answer);
 for(const changed of [{date:day(today,1)},{amount:1},{label:"different"}]){
   const stale=analyzeDecision(d,verified,undefined,{...decision,iccu:{...draws[0],...changed}});
   assert.equal(stale.scenario,undefined);
   assert.match(stale.recommendation,/changed/);
 }
});
test("interpretation shares only fixed keywords, and 36 months follows the visible map through month end",()=>{
 assert.equal(intentKeywords("Delay Acme Inc. invoice #943 for Bob Logan bob@example.org $92,123.45 2028-02-19"),"delay invoice");
 assert.equal(questionWindow("What is our exposure over the next three years?"),"36 months");
 assert.equal(questionWindow("What is our exposure over 24 months?"),"24 months");
 const data={...d,today:day(today,14)};
 const report=analyzeDecision(data,book,undefined,{kind:"priorities"},{horizon:"36 months"});
 assert.equal(report.horizons.find(h=>h.label==="36 months")?.through,"2030-01-31");
 assert.equal(report.horizons.find(h=>h.label==="24 months")?.through,"2029-01-14");
});
test("an explicit subcontractor acceleration moves only that bill alongside the ICCU draw",()=>{
 const verified={...book,funds:[{id:draw.id,job:draw.job,label:draw.label,amount:draw.amount,payer:"ICCU" as const}]};
 const data={...snapshot,moves:[draw,{...supplier,date:day(today,18)},invoice,second,funding]};
 const f=plan(data,verified,"Expected"),draws=iccuDraws(f,verified),bills=billChoices(f);
 const q="What if ICCU pays 30 days late and a subcontractor needs payment a week earlier?";
 const response=questionToDecision(q,localIntent(q),today,undefined,draws,"",bills);
 assert.ok("decision" in response);
 assert.equal(response.decision.earlyBill?.days,7);
 const answer=analyzeDecision(data,verified,undefined,response.decision);
 assert.ok(answer.scenario);
 const preview=plan(data,verified,"Expected",answer.scenario);
 assert.equal(preview.events.find(r=>r.id===draw.id)?.date,day(today,30));
 assert.equal(preview.events.find(r=>r.id===supplier.id)?.date,day(today,11));
 assert.equal(preview.events.find(r=>r.id===invoice.id)?.date,invoice.date);
 assert.equal(f.cash,preview.cash);
 const missing=questionToDecision(q,localIntent(q),today,undefined,draws);
 assert.ok("clarify" in missing);
});
test("the draw deadline uses clearance before the gap and recalculates the whole original amount only once",()=>{
 const receipt={...draw,date:day(today,60),amount:120000};
 const bill={...supplier,date:day(today,35),amount:-1050000};
 const data={...snapshot,moves:[receipt,bill],overhead:[],burn:0,tax:0,reserve:0};
 const b={...book,rules:{...book.rules,minimum:30000}};
 const f=plan(data,b,"Expected");
 const report=decisions(data,f,b,"Expected",undefined,false);
 const result=drawTiming(data,b,undefined,"Expected",report,receipt,2,2,1,day(today,90));
 assert.ok(result.preview);
 assert.equal(result.first,bill.date);
 assert.ok(result.submit<result.inspect&&result.inspect<result.approve&&result.approve<result.clear&&result.clear<result.first);
 assert.equal(result.need,80000);
 assert.equal(result.remaining,0);
 const moved=plan(data,b,"Expected",result.preview);
 assert.equal(moved.cash,f.cash);
 assert.equal(moved.events.filter(x=>x.id===draw.id).length,1);
 assert.equal(moved.events.find(x=>x.id===draw.id)?.date,result.clear);
 assert.equal(drawTiming(data,b,undefined,"Expected",report,receipt,30,30,30,day(today,90)).preview,undefined);
});
test("two-week follow-up keeps the prior purchase, explicit additional advertising adds to the budget",()=>{
 const wait="What if we wait two weeks?";
 const prev={kind:"spend" as const,amount:450000};
 assert.deepEqual(questionToDecision(wait,localIntent(wait),today,prev),{decision:{...prev,start:day(today,14)}});
 const q=query("Test an additional $500 per month on marketing");
 assert.ok("decision" in q);
 assert.equal(q.decision.additional,true);
 const data={...snapshot,moves:[{...supplier,source:"Registry",kind:"Advertising",estimated:true,amount:-25000}]};
 const report=analyzeDecision(data,book,undefined,q.decision);
 const period=report.horizons.find(h=>h.mode==="Expected"&&h.label==="30 days")!;
 assert.equal(period.baselineClose-period.close,50000);
 assert.deepEqual(query("How much can we safely pay ourselves on the 15th?"),{decision:{kind:"priorities",payDay:15}});
});
test("a named month and a pause on payday use the same map with separate operating savings and minimum",()=>{
 const b={...book,rules:{...book.rules,minimum:45000}};
 const f=plan(snapshot,b,"Expected");
 const report=decisions(snapshot,f,b,"Expected",undefined,false);
 const map=mapFor(snapshot,f,b,undefined,report);
 assert.equal(map.days[0].operatingTarget,snapshot.reserve);
 assert.equal(map.policy.minimum,45000);
 const q=query("Why does May get tight if we finish with money in the bank?");
 assert.ok("decision" in q);
 assert.equal(q.decision.month,"2027-05");
 const month=analyzeDecision(snapshot,b,undefined,q.decision,{report});
 assert.match(month.monthDetail!,/2027-05-01 to 2027-05-31/);
 const savings=query("What could we put into tax and operating savings this payday?");
 assert.ok("decision" in savings);
 const wait="What if we wait two weeks?";
 const pause=questionToDecision(wait,localIntent(wait),today,savings.decision);
 assert.ok("decision" in pause);
 const answer=analyzeDecision(snapshot,b,undefined,pause.decision,{report});
 assert.ok(answer.reserveTest);
 const edited=mapFor(snapshot,f,b,answer.reserveTest.preview,report);
 assert.equal(edited.days[0].toOperating,0);
 assert.equal(edited.days[0].toTax,0);
 assert.equal(edited.days[14].toOperating,map.days[0].toOperating);
 assert.equal(edited.days[14].toTax,map.days[0].toTax);
 assert.equal(edited.all.closing,map.all.closing);
});
