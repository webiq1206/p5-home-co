import test from "node:test";
import assert from "node:assert/strict";
import {defaults,plan,type Snapshot,type Move} from "../app/admin/finance/cash-forecast/model.ts";
import {fundingSteps,reconciliations,renewals} from "../app/admin/finance/cash-forecast/controls.ts";
import {decisions} from "../app/admin/finance/cash-forecast/cfo.ts";
const today="2031-01-02";
const bank:Move={id:"a",job:0,label:"ICCU",date:today,kind:"Lender draw",amount:87001,estimated:true,source:"Registry"};
const direct={...bank,id:"b",label:"ICCU development",amount:50000};
const bill={...bank,id:"c",kind:"Bill",amount:-60000,date:"2031-01-03",source:"QuickBooks",estimated:false};
const d:Snapshot={today,sync:today,balanceSync:today,connected:true,fresh:true,warnings:[],bank:55000,operating:55000,
    savings:0,undeposited:0,held:0,tax:1000,reserve:3000,cards:0,taxDue:0,burn:0,
    ar:0,ap:60000,overdue:0,ytd:null,jobs:[],moves:[bank,direct,bill],actuals:[],pipeline:[],accounts:[{name:"Bank",balance:55000}],
    reconciliation:[{id:"1",name:"Bank",balance:55000,card:false}]};
test("the delay date is shared with CFO totals, preserves a verified client, bills and the baseline",()=>{
 const b=defaults();b.funds=[{...direct,payer:"Client"}];
 const original=plan(d,b,"Expected");
 for(const selectedDelay of [30,60,90] as const){
  const snap={...d,selectedDelay};
  const f=plan(snap,b,"Expected");
  const c=decisions(snap,f,b,"Expected",undefined,false);
  assert.equal(f.events.find(m=>m.id==="b")?.date,today);
  assert.equal(f.events.find(m=>m.id==="c")?.date,bill.date);
  assert.equal(f.events.find(m=>m.id==="a")?.date,c.delay.arrival(bank));
  assert.equal(f.days[0].incoming,50000);
  assert.equal(f.cash,original.cash);
  assert.deepEqual(f.days.slice(0,365).map(r=>r.cash),c.late.daily.slice(0,365).map(r=>r.bank));
  assert.deepEqual(original.days.slice(0,365).map(r=>r.cash),c.expected.daily.slice(0,365).map(r=>r.bank));
 }
 assert.equal(original.days[0].incoming,137001);
});
test("checks are account-specific and reopen on change or a new day",()=>{
 const b=defaults();b.verified=[{id:"1",balance:55000,asOf:today,external:55000,add:0,subtract:0,proof:"example"}];
 assert.equal(reconciliations(d,b)[0].reason,"");
 assert.ok(reconciliations({...d,today:"2031-01-03"},b)[0].reason);
 assert.equal(reconciliations({...d,reconciliation:[{...d.reconciliation![0],balance:54999}]},b)[0].variance,1);
});
test("funding steps include the minimum once and back up across weekends",()=>{
 const steps=fundingSteps([{date:"2027-03-01",bankLow:-100,low:-110,ownRoom:-150},{date:"2027-03-02",bankLow:-200,low:-210,ownRoom:-250}],20,1,0);
 assert.deepEqual(steps.map(s=>s.extra),[130,100]);assert.equal(steps[0].invoice,"2027-02-25");
 const b=defaults();b.rules.minimum=2000;b.rules.savingsBy="2031-03-01";
 const f=plan({...d,reserveBuild:{start:today,finish:"2031-12-31",protected:1000}},b,"Expected");
 assert.equal(f.days[0].goal,3000);assert.equal(f.days.find(row=>row.date==="2031-03-01")?.goal,4000);
});
test("variable renewals reopen on new evidence and never post a transaction",()=>{
 const actuals=["2030-12-02","2030-09-02","2030-06-02"].map((date,i)=>({...bill,date,id:"q"+i,amount:-10000+i*500,kind:"Purchase",party:"Vendor"}));
 const b=defaults(),state={...d,actuals};
 const r=renewals(state,b)[0];assert.equal(r.cycle,"Quarterly");
 b.renewals=[{status:"Ended",key:r.key,until:"2031-03-30",last:r.id}];
 assert.equal(renewals(state,b).length,0);
 assert.equal(renewals({...state,actuals:[{...actuals[0],id:"new",date:"2031-03-02"},...actuals],today:"2031-03-03"},b).length,1);
 assert.equal(b.base.entries.length,0);
});
test("turned off jobs and reviewed payment plans retain undocumented order dates",()=>{
 const b=defaults(),job={id:4,name:"House",brand:"Fixture",signed:true,status:"Active",start:today,finish:"2031-05-01",contract:75000,
 approved:0,pending:0,collected:2000,open:0,unbilled:73000,budget:50000,actual:1000,paid:1000,committed:25000,remaining:49000,
 net:null,gross:null,earned:0,held:0,notes:[],progressBasis:"fixed" as const};
 const scenario={...b.base,id:"alternate",cancel:[4]};
 const f=plan({...d,moves:[],jobs:[job]},b,"Expected",scenario);
 assert.equal(f.events.find(e=>e.id==="commitment:4")?.amount,-25000);
 assert.equal(f.events.find(e=>e.id==="commitment:4")?.needsDate,true);
});
test("editing the operating date moves the start of the stress test",()=>{
 const b=defaults();b.base.changes=[{id:bank.id,date:"2031-02-20",skip:false}];
 const f=plan({...d,selectedDelay:30},b,"Expected");
 assert.equal(f.events.find(m=>m.id===bank.id)?.date,"2031-03-24");
});
