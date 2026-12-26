import test from "node:test";
import assert from "node:assert/strict";
import {openSchedule,progressSnapshot,type ProgressPlan} from "../app/admin/finance/cash-forecast/progress-plan.ts";
import {defaults,plan,sum,type Job,type Move,type Snapshot} from "../app/admin/finance/cash-forecast/model.ts";
import {startingPlan} from "../app/admin/finance/cash-forecast/starting-plan.ts";

const today="2031-03-01";
const job:Job={id:1,registryKey:"job",name:"Test",status:"Active",stage:"Potential",signed:false,brand:"Test",
  start:"",finish:"",contract:100000,approved:0,pending:0,collected:30000,open:0,unbilled:70000,
  budget:0,actual:0,paid:0,committed:0,remaining:55555,net:null,gross:null,earned:0,held:0,notes:[],incomePlan:null};
const snap:Snapshot={today,sync:"",connected:true,fresh:true,warnings:[],bank:50000,operating:50000,
  savings:0,undeposited:0,held:0,tax:0,reserve:0,cards:0,taxDue:0,burn:0,ar:0,ap:0,overdue:0,ytd:null,
  jobs:[job],moves:[],pipeline:[],accounts:[],actuals:[]};
const invoice:Move={job:1,source:"QuickBooks",document:"123",id:"inv:1",amount:10000,faceAmount:40000,kind:"Invoice",date:today,estimated:false,label:"Invoice",milestoneName:"Framing"};
const costLine={division:"03",price:24000,budget:20000,actual:15000,committed:0,complete:false,docId:"91",lineId:"2"};
const row:ProgressPlan["jobs"][number]={key:"job",invoice:"",mode:"fixed",contract:100000,received:30000,held:0,budget:50000,spent:0,
  draws:[["2031-03-10","Framing",40000,40000,"base","Sheet!1",""],["2031-04-10","Final",30000,30000,"base","Sheet!2",""]],
  costs:[["2031-03-08","Part 1",20000,"base","Costs!4"],["2031-03-09","Part 2",30000,"base","Costs!4"]],holds:[]};
function run(s=snap,r=row){
 return plan(progressSnapshot(s,{asOf:today,jobs:[r]}),defaults(),"Expected");
}
test("draws replace undated copies, all split costs survive and totals reconcile daily",()=>{
 const f=run({...snap,moves:[{...invoice,source:"Milestone",kind:"Client payment",date:""}]});
 assert.equal(f.selected.size,1);assert.equal(f.events.length,4);
 assert.equal(f.cash,70000);assert.equal(f.incompleteReceipts,false);
 for(const day of f.days)assert.equal(day.opening+day.incoming-day.outgoing,day.cash);
 assert.equal(snap.jobs[0].stage,"Potential");
});
test("partial progress invoice replaces draw, preserving only the open portion, then disappears when paid",()=>{
 const s={...snap,jobs:[{...job,open:10000,collected:60000,unbilled:30000}],moves:[invoice]};
 assert.equal(sum(run(s).events.filter(m=>m.amount>0)),40000);
 assert.equal(sum(run({...s,moves:[],jobs:[{...s.jobs[0],open:0,collected:70000}]}).events.filter(m=>m.amount>0)),30000);
});
test("open progress invoices for a later stage do not remove a different draw",()=>{
 const f=run({...snap,jobs:[{...job,open:30000,unbilled:40000}],moves:[{...invoice,amount:30000,faceAmount:30000,milestoneName:"Final"}]});
 assert.deepEqual(f.events.filter(m=>m.amount>0).map(m=>m.amount),[30000,40000]);
});
test("the bank directly pays trades and prior credit is applied once",()=>{
 for(const mode of ["advance","bank"] as const){
  const f=run(snap,{...row,mode,draws:[["2031-04-01","Stage",10000,70000,mode==="bank"?"lender":"garage","X!4",""]],costs:[]});
  assert.equal(f.events.length,1);assert.equal(f.cash,60000);assert.equal(f.conditionalReceipts,10000);
  assert.equal(f.events[0].progress?.[mode==="bank"?"direct":"credit"],60000);
  assert.equal(f.safe,0);
 }
});
test("job and price mismatch, missing private file, overdue and paid cash never silently create deposits",()=>{
 assert.throws(()=>openSchedule("00".repeat(20)));
 assert.ok(run(snap,{...row,contract:999}).incompleteReceipts);
 assert.ok(run(snap,{...row,key:"different"}).incompleteReceipts);
 const r={...row,mode:"invoice" as const,invoice:"123",costs:[]};
 const s={...snap,jobs:[{...job,open:10000,collected:90000,unbilled:0}],moves:[{...invoice,date:"2031-02-02"}]};
 const f=run(s,r);assert.equal(f.events.length,1);assert.equal(f.events[0].date,"2031-03-10");
 assert.equal(run({...s,today:"2031-03-12"},r).pending.length,1);
 assert.equal(run({...s,jobs:[{...job,collected:100000,unbilled:0}],moves:[]},r).events.length,0);
});
test("edited date changes forecast, and distinct posted costs replace projected outflows",()=>{
 const d=progressSnapshot({...snap,jobs:[{...job,actual:15000,costLines:[costLine]}]},
   {asOf:today,jobs:[{...row,lines:[["03",24000,20000,0,[0],"91","2"]]}]});
 const b=defaults();b.base.changes=[{id:"stage:1:1",date:"2031-05-15",skip:false}];
 const f=plan(d,b,"Expected");
 assert.equal(f.days.filter(x=>x.date<"2031-04-01").reduce((n,d)=>n+d.incoming,0),0);
 assert.equal(sum(f.events.filter(m=>m.amount<0)),-35000);
 assert.equal(f.cash,85000);
});
test("recorded monthly owner compensation is not forecast again on payday",()=>{
 const start="2031-04-01",date="2031-04-30";
 const b=startingPlan({salt:"",asOf:today,issued:today,paid:2,cleared:2,each:1,start,annual:1200000,employer:0,ads:0,social:0,fuel:0,insurance:0,subscriptions:0,accounting:0,vehicleStart:start,trucks:0,commercial:0,renewalStart:start,renewal:0,goal:0,contribution:20});
 for(const n of [0,1,2]){
  const f=plan({...snap,today:date,jobs:[],ownerPayPosted:Array.from({length:n},()=>({amount:50000,date}))},b,"Expected");
  assert.equal(f.days[0].outgoing,100000-n*50000);
 }
});

import {projectCash,cashAmounts} from "../app/admin/finance/cash-forecast/project-cash.ts";

test("full funded work has both its progress receipts and disbursements, even when the period has only expenses",()=>{
 const f=run(snap,{...row,mode:"bank",draws:[["2031-04-01","Funding",70000,70000,"lender","X!1",""]],budget:50000});
 const march=projectCash(f,"2031-03-31");
 assert.equal(march.jobs.length,1);
 assert.deepEqual(cashAmounts(march.jobs[0].rows),{incoming:0,outgoing:50000,net:-50000});
 const full=projectCash(f,f.end);
 assert.deepEqual(cashAmounts(full.rows),{incoming:70000,outgoing:50000,net:20000});
 assert.equal(f.cash-snap.bank,20000);
 assert.equal(f.conditionalReceipts,70000);
});
test("a unique later vendor bill takes the place of that installment, with only its balance still due",()=>{
 const move:Move={...invoice,id:"bill:1",kind:"Bill",date:"2031-03-12",amount:-12000,faceAmount:-30000};
 const costLines=[{...costLine,price:36000,budget:30000,actual:30000,lineId:"3"}];
 const f=run({...snap,moves:[move],jobs:[{...job,actual:30000,paid:18000,costLines}]},
   {...row,lines:[["03",36000,30000,0,[1],"91","3"]]});
 assert.deepEqual(f.events.filter(m=>m.amount<0).map(m=>m.label).sort(),["Invoice","Part 1"]);
 assert.equal(cashAmounts(projectCash(f,f.end).rows).outgoing,32000);
});
test("a paid planning advance covers the first build credit once while external costs still leave cash",()=>{
 const input={...snap,jobs:[{...job,contract:30000,unbilled:0,advanceBalance:30000}]};
 const f=run(input,{...row,contract:30000,mode:"advance",held:30000,draws:[["2031-04-20","Start",80000,90000,"garage","X!8",""]],
  costs:[["2031-03-18","Plans",20000,"planning","Y!9"]]});
 assert.equal(f.events.find(m=>m.amount>0)?.progress?.credit,10000);
 assert.deepEqual(cashAmounts(projectCash(f,f.end).rows),{incoming:80000,outgoing:20000,net:60000});
 assert.equal(f.cash,110000);
 assert.equal(f.incompleteReceipts,false);
});
test("trial payments and costs have one project key, with overhead kept out and past dates flagged",()=>{
 const book=defaults();
 const trial={...book.base,trialJobs:[{id:"a",name:"Trial",start:today,finish:"2031-04-10",collect:"2031-04-18",revenue:100000,cost:60000,office:10000}]};
 const f=plan({...snap,moves:[{...invoice,amount:-1234,job:0,kind:"Bill"},{...invoice,date:"2031-02-25",id:"old"}]},book,"Expected",trial);
 const full=projectCash(f,f.end);
 const trialJob=full.jobs.find(j=>j.key==="trial:a");
 assert.ok(trialJob);
 assert.deepEqual(cashAmounts(trialJob.rows),{incoming:100000,outgoing:50000,net:50000});
 assert.equal(full.pending.length,1);
 assert.equal(cashAmounts(full.rows).outgoing,50000);
});

test("moving a signed draw never changes its price in the operating plan",()=>{
 const b=defaults(),d=progressSnapshot(snap,{asOf:today,jobs:[row]});
 b.base.changes=[{id:"stage:1:1",date:"2031-03-24",skip:false,amount:20000}];
 const f=plan(d,b,"Expected");
 const cash=f.events.find(m=>m.id==="stage:1:1")!;
 assert.equal(cash.date,"2031-03-24");
 assert.equal(cash.amount,40000);
 assert.ok(f.errors.some(e=>e.includes("contract amount")));
 const whatIf=plan(d,b,"Expected",{...b.base,id:"price-test"});
 assert.equal(whatIf.events.find(m=>m.id===cash.id)?.amount,20000);
 assert.equal(d.moves.find(m=>m.id===cash.id)?.amount,40000);
});
test("a paid installment reduces its own cost line, completion retires that line and preserves the open bill",()=>{
 const r:typeof row={...row,lines:[["03",24000,20000,0,[0],"91","2"],["03",36000,30000,0,[1],"91","3"]]};
 const cost={division:"03",price:36000,budget:30000,actual:12000,committed:0,docId:"91",lineId:"3"};
 const bill={...invoice,id:"bill:2",kind:"Bill",amount:-4000,faceAmount:-12000};
 const step=(complete:boolean,actual=12000)=>run({...snap,moves:[bill],jobs:[{...job,actual,costLines:[{...cost,actual,complete}]}]},r);
 const open=step(false);
 assert.equal(open.events.find(e=>e.label==="Part 2")?.amount,-18000);
 assert.equal(open.events.find(e=>e.label==="Part 1")?.amount,-20000);
 const done=step(true);
 assert.equal(done.events.some(e=>e.label==="Part 2"),false);
 assert.equal(cashAmounts(done.events).outgoing,24000);
 assert.equal(cashAmounts(step(false,45000).events).outgoing,24000);
 assert.equal(cashAmounts(step(true,45000).events).outgoing,24000);
});
test("a reported payment still waiting for the bank never hides a separate new cost",()=>{
 const r:typeof row={...row,issued:[today,"Vendor",15000],spent:25000,lines:[["03",24000,20000,10000,[0],"91","2"]]};
 const s={...snap,jobs:[{...job,actual:15000,costLines:[costLine]}]};
 const open=run(s,r);
 assert.equal(cashAmounts(open.events).outgoing,60000);
 assert.equal(open.plannedHolds,15000);
 const reserved=open.events.find(e=>e.source==="Issued payment")!;
 assert.equal(reserved.amount,-15000);
 const b=defaults();
 b.base.changes.push({id:reserved.id,skip:true,date:"2031-04-15",amount:-123});
 const changed=plan(progressSnapshot(s,{asOf:today,jobs:[r]}),b,"Expected");
 assert.deepEqual(changed.events.find(e=>e.id===reserved.id),reserved);
 assert.ok(changed.errors.some(e=>e.includes("already sent")));
 const other={...invoice,kind:"Purchase",party:"Other Vendor",amount:-15000};
 assert.equal(run({...s,actuals:[other]},r).plannedHolds,15000);
 assert.equal(run({...s,actuals:[{...other,party:"Vendor LLC",job:2}]},r).plannedHolds,15000);
 const booked=run({...s,bank:s.bank-15000,jobs:[{...s.jobs[0],actual:30000}],actuals:[{...other,kind:"BillPayment",party:"Vendor LLC"}]},r);
 assert.equal(booked.cash,open.cash);
 assert.equal(booked.plannedHolds,0);
 const billed=run({...s,ap:15000,jobs:[{...s.jobs[0],actual:30000}],moves:[{...other,kind:"Bill",party:"Vendor LLC"}]},r);
 assert.equal(billed.plannedHolds,0);
 assert.equal(billed.cash,open.cash);
 assert.equal(billed.free,open.free);
 const posted=run({...s,jobs:[{...s.jobs[0],actual:30000}],actuals:[{...invoice,kind:"Purchase",party:"Vendor",amount:-15000}]},r);
 assert.equal(cashAmounts(posted.events).outgoing,45000);
});

import {cashBridge} from "../app/admin/finance/cash-forecast/cash-bridge.ts";
test("the full year cash summary reconciles to daily cash and separates issued amounts from future bills",()=>{
 const r:typeof row={...row,issued:[today,"Vendor",15000],spent:25000};
 const positions:Move[]=[
  {id:"card",date:today,job:0,source:"Reserve hold",estimated:false,label:"Card",kind:"Card payment",amount:-9000},
  {id:"income",date:"2032-02-29",job:0,source:"Registry",estimated:true,label:"Income",kind:"Other income",amount:1250},
  {id:"outside",date:"2032-03-01",job:0,source:"Registry",estimated:true,label:"Next year",kind:"Other income",amount:1260}
 ];
 const f=run({...snap,moves:positions,cards:9000,ownerDraw:{date:today,total:10000,remaining:5000,cleared:5000}},r);
 const x=cashBridge(f);
 assert.equal(x.matches,true);
 assert.equal(x.through,"2032-02-29");
 assert.equal(x.change,70000-50000-15000-5000-9000+1250);
 assert.equal(x.ending,snap.bank+x.change);
 for(const line of x.lines)assert.equal(line.reasons.reduce((s,t)=>s+t[1],0),line.amount);
 assert.deepEqual(x.lines.map(l=>l.amount),[-15000,-5000,70000,1250,-50000,-9000]);
 assert.equal(cashBridge({...f,events:f.events.slice(1)}).matches,false);
});

test("a matched payable is reserved now even if due much later and an unassigned match blocks reliance",()=>{
 const r:typeof row={...row,issued:[today,"Vendor",15000],spent:15000};
 const payment={...invoice,kind:"Bill",id:"Bill:1",date:"2031-06-30",invoiceOn:"2031-02-28",amount:-15000,party:"Vendor LLC"};
 const d=progressSnapshot({...snap,ap:15000,moves:[payment],jobs:[{...job,actual:15000}]},{asOf:today,jobs:[r]});
 const book=defaults();
 book.base.changes=[{id:payment.id,skip:true,date:"2031-04-01"}];
 const f=plan(d,book,"Expected");
 assert.equal(f.days[0].outgoing,15000);
 assert.equal(f.plannedHolds,0);
 assert.equal(f.events.filter(m=>m.issuedOn).length,1);
 assert.equal(f.safe,0);
 assert.equal(payment.date,"2031-06-30");
 const pending=run({...snap,actuals:[{...payment,kind:"Purchase",job:0,date:today}]},r);
 assert.equal(pending.incompleteReceipts,true);
 assert.equal(pending.plannedHolds,15000);
});

test("a posted payment already in total spend does not absorb another line's costs",()=>{
 const r:typeof row={...row,issued:[today,"Vendor",15000],spent:15000,
  lines:[["03",24000,20000,0,[0],"91","2"],["03",36000,30000,0,[1],"91","3"]]};
 const costLines=[
  {division:"03",price:24000,budget:20000,actual:15000,committed:0,complete:false,documentKeys:["Purchase:10"]},
  {division:"03",price:36000,budget:30000,actual:5000,committed:0,complete:false}];
 const f=run({...snap,actuals:[{...invoice,id:"Purchase:10",amount:-15000,kind:"Purchase",party:"Vendor LLC"}],
  jobs:[{...job,actual:20000,costLines}]},r);
 assert.equal(f.events.find(m=>m.label==="Part 1")?.amount,-20000);
 assert.equal(f.events.find(m=>m.label==="Part 2")?.amount,-25000);
 assert.equal(f.jobs[0].costLines![0].actual,15000);
});

test("an equal-value invoice cannot choose its stage without a milestone link",()=>{
 const open={...invoice,amount:30000,faceAmount:30000,milestoneName:undefined};
 const s={...snap,jobs:[{...job,open:30000,unbilled:40000}],moves:[open]};
 const d=progressSnapshot(s,{asOf:today,jobs:[row]});
 assert.equal(d.progressFailed,true);
 assert.equal(d.moves.find(m=>m.id===open.id)?.progress,undefined);
 assert.equal(sum(d.moves.filter(m=>m.amount>0)),70000);
 assert.ok(d.warnings.some(m=>m.includes("Match invoice")));
 assert.equal(plan(d,defaults(),"Expected").safe,0);
});
test("two partial invoices reduce only the linked stage and preserve earlier receipts",()=>{
 const first={...invoice,milestoneName:"Final",amount:4000,faceAmount:9000};
 const second={...first,id:"inv:2",document:"124",amount:7000,faceAmount:9000};
 const s={...snap,jobs:[{...job,collected:37000,open:11000,unbilled:52000}],moves:[first,second]};
 const d=progressSnapshot(s,{asOf:today,jobs:[row]});
 assert.equal(d.progressFailed,false);
 assert.equal(d.moves.find(m=>m.label==="Framing")?.amount,40000);
 assert.equal(d.moves.find(m=>m.label==="Final")?.amount,12000);
 assert.equal(sum(d.moves.filter(m=>m.amount>0)),63000);
});
test("unassigned bills preserve all future installments and block spending guidance",()=>{
 const open={...invoice,id:"bill",kind:"Bill",amount:-12000,faceAmount:-30000};
 const d=progressSnapshot({...snap,jobs:[{...job,actual:30000,paid:18000}],moves:[open]},{asOf:today,jobs:[row]});
 assert.equal(d.progressFailed,true);
 assert.equal(d.moves.filter(m=>m.amount<0).length,3);
 assert.equal(sum(d.moves.filter(m=>m.amount<0)),-62000);
 assert.ok(d.warnings.some(m=>m.includes("$300.00")));
 assert.equal(plan(d,defaults(),"Expected").safe,0);
});
