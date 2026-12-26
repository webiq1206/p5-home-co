import test from "node:test";
import assert from "node:assert/strict";
import {blank,day,defaults,plan,periods,sum,type Job,type Move,type Snapshot} from "../app/admin/finance/cash-forecast/model.ts";
import {classify,installmentHints} from "../app/admin/finance/cash-forecast/projects.ts";
import {schema} from "../app/admin/finance/cash-forecast/store.ts";

const today="2026-12-17";
const job:Job={id:4,basis:"4:9:Active:850000:quickbooks",name:"Addition",brand:"Remodel",
    stage:"Potential",status:"Active",signed:false,contract:850000,approved:0,pending:1234,collected:150000,
    open:200000,unbilled:500000,budget:550000,actual:100000,paid:90000,committed:0,remaining:450000,
    net:null,gross:300000,earned:0,held:0,start:"",finish:"",notes:[]};
const invoice:Move={job:4,id:"invoice",kind:"Invoice",amount:200000,date:day(today,1),label:"Due",source:"QuickBooks",estimated:false};
const bill:Move={...invoice,id:"bill",kind:"Bill",amount:-10000};
const ms:Move={...invoice,id:"ms",source:"Milestone",kind:"Client payment",date:day(today,45),amount:350000,estimated:true};
const d:Snapshot={today,sync:"",fresh:true,connected:true,warnings:[],bank:1000000,operating:1000000,savings:0,
    undeposited:0,held:0,tax:0,reserve:150000,cards:0,taxDue:0,burn:0,ar:200000,ap:10000,overdue:0,ytd:null,
    jobs:[job],moves:[invoice,bill,ms],accounts:[],pipeline:[],actuals:[]};
const active={id:job.id,stage:"Active" as const,basis:job.basis!};

test("QuickBooks Active with a price or historical posting is not proof of a signed build",()=>{
 for(const status of ["Active","Draft","Proposal","Deposit Pending","Contract Pending","On Hold"])
    assert.equal(classify(status,true,100,"",today),"Potential");
 assert.equal(classify("Active",false,100,day(today,2),today),"Upcoming");
 assert.equal(classify("Ready to Start",false,100,"",today),"Upcoming");
 assert.equal(classify("Active",false,100,"",today),"Active");
 assert.equal(classify("Closed",true,100,"",today),"Completed");
 assert.equal(classify("Cancelled",true,100,"",today),"Cancelled");
 const f=plan(d,defaults(),"Expected");
 assert.equal(sum(f.events),190000);
 assert.equal(f.selected.size,0);
 assert.ok(!f.issues.some(i=>i.title==="Missing payment schedule"));
});
test("signed forecast decisions expire on a change of project, price or lifecycle",()=>{
 const b=defaults();b.decisions=[active];
 const f=plan(d,b,"Expected");
 assert.equal(f.selected.size,1);
 assert.equal(sum(f.events),90000);
 const gap=f.issues.find(i=>i.title==="Missing payment schedule")!;
 assert.equal(gap.amount,150000);
 assert.equal(gap.link,"/admin/finance/projects/4?tab=payments");
 assert.ok(f.issues.every((v,i,a)=>!i||a[i-1].amount>=v.amount));
 const expired=plan({...d,jobs:[{...job,basis:"other",stage:"Completed"}]},b,"Expected");
 assert.equal(expired.selected.size,0);assert.ok(expired.jobs[0].stale);
 assert.equal(sum(expired.events),190000);
});
test("cancelled and completed projects retain bills, invoices and commitments only",()=>{
 const demo=blank("Review","test");demo.include=[4];
 for(const stage of ["Completed","Cancelled"] as const){
   const f=plan({...d,jobs:[{...job,stage}],moves:[...d.moves,{...bill,id:"sub",date:day(today,3),source:"Registry",committed:true}]},defaults(),"Expected",demo);
   assert.equal(f.selected.size,0);assert.equal(sum(f.events),180000);
 }
});
test("scenario compares only the remaining contract against the remaining budget, with no baseline mutation",()=>{
 const demo=blank("Win","test"); demo.include=[4];
 const data={...d,moves:[invoice,bill]};
 const b=defaults();
 const f=plan(data,b,"Expected",demo);
 const bid=f.events.find(m=>m.id==="bid:4")!;
 assert.equal(bid.amount,500000);
 assert.equal(bid.date,day(today,30+14+90+30));
 assert.ok(bid.simulation);
 assert.equal(sum(f.events),240000);
 assert.equal(sum(plan(data,b,"Expected").events),190000);
 demo.changes=[{id:bid.id,date:day(today,10),skip:false}];
 assert.equal(plan(data,b,"Expected",demo).events.find(m=>m.id===bid.id)?.date,day(today,10));
 demo.include=[];demo.cancel=[4];
 assert.equal(sum(plan(data,b,"Expected",demo).events),190000);
});
test("a single quote is modeled once and explicit scenario payments replace it",()=>{
 const demo=blank("Win","test");demo.include=[4];
 const data={...d,jobs:[{...job,contract:0,offer:810000}],moves:[bill,invoice]};
 const b=defaults();
 assert.equal(plan(data,b,"Expected",demo).events.find(m=>m.id==="bid:4")?.amount,460000);
 demo.entries=[{id:"schedule",job:4,label:"Deposit",amount:123400,kind:"Client payment",date:day(today,6),repeat:"Once",end:"",estimated:true,included:false}];
 assert.ok(!plan(data,b,"Expected",demo).events.some(m=>m.id==="bid:4"));
 demo.include=[];demo.cancel=[4];
 assert.equal(sum(plan(data,b,"Expected",demo).events),190000);
});
test("monthly net equals movement of bank balance at every close in all outlooks",()=>{
 const b=defaults();b.decisions=[active];
 for(const outlook of ["Expected","Conservative","Optimistic"] as const){
  const f=plan(d,b,outlook),months=periods(f.days,"Month");
  let bank=d.bank;
  for(const row of months){
   assert.equal(row.opening,bank);bank+=row.incoming-row.outgoing;
   assert.equal(row.cash,bank);assert.equal(sum(row.items),row.incoming-row.outgoing);
  }
  assert.equal(bank,f.cash);
 }
});
test("missing collection dates use invoice plus delay only with invoice evidence, and past receipts stay pending",()=>{
 const b=defaults();b.decisions=[active];
 const undated={...ms,date:""};
 for(const invoiceOn of [undefined,day(today,-80),day(today,19)]){
   const f=plan({...d,moves:[{...undated,invoiceOn}]},b,"Expected");
   const due=f.events.find(m=>m.id==="ms");
   assert.equal(due?.date,invoiceOn&&invoiceOn>today?day(invoiceOn,30):undefined);
   assert.ok(f.issues.some(i=>i.move?.id==="ms"));
 }
});
test("invoice hints require exact remaining cents, sequential terms and explicit conditional language",()=>{
 const note="Payment 2: $2,505.25 after inspections\nPayment 3: $350 when complete.";
 assert.deepEqual(installmentHints(note,285525),[{number:2,amount:250525},{number:3,amount:35000}]);
 for(const invalid of [note+" void",note.replace("3:","4:"),note.replace("after","on"),note+note])
  assert.deepEqual(installmentHints(invalid,285525),[]);
 assert.deepEqual(installmentHints(note,285524),[]);
});
test("old plans still load, ambiguous overrides and potential base inclusions are rejected",()=>{
 const b=defaults();assert.ok(schema.safeParse(b).success);
 b.decisions=[active];assert.ok(schema.safeParse(b).success);
 assert.equal(schema.safeParse({...b,decisions:[active,active]}).success,false);
 assert.equal(schema.safeParse({...b,decisions:[{...active,stage:"Unknown"}]}).success,false);
 assert.equal(schema.safeParse({...b,base:{...b.base,include:[4]}}).success,false);
 const demo=blank("Review","test");demo.include=[4];demo.cancel=[4];
 assert.equal(schema.safeParse({...b,cases:[demo]}).success,false);
});
test("matching registry cost is parked for review alongside the posted bill even on completed jobs",()=>{
 const linked={...bill,party:"Supplier",document:"BC-17"};
 const f=plan({...d,jobs:[{...job,stage:"Completed"}],moves:[invoice,linked,ms,{...linked,id:"same",source:"Registry",committed:true}]},defaults(),"Expected");
 assert.equal(sum(f.events),190000);
 assert.equal(f.pending.find(m=>m.id==="same")?.source,"Possible duplicate");
});
