import test from "node:test";
import assert from "node:assert/strict";
import {committedView} from "../app/admin/finance/cash-forecast/cfo.ts";
import {incomeFor} from "../app/admin/finance/cash-forecast/income.ts";
import {blank,day,defaults,periodEnd,plan,sum,type Move,type Snapshot} from "../app/admin/finance/cash-forecast/model.ts";
import {progressSnapshot,type ProgressPlan} from "../app/admin/finance/cash-forecast/progress-plan.ts";

const today="2031-01-01",finish="2031-04-15";
const opening:Snapshot={
  today,bank:200000,operating:200000,savings:0,undeposited:0,held:0,tax:0,reserve:0,cards:0,taxDue:0,
  burn:0,ar:0,ap:0,overdue:0,ytd:null,sync:"",connected:true,fresh:true,warnings:[],
  jobs:[],moves:[],actuals:[],pipeline:[],accounts:[]
};
const schedule:ProgressPlan={asOf:today,jobs:[{
  key:"sample",mode:"advance",invoice:"",contract:6000,received:6000,budget:45000,spent:0,held:6000,
  guide:{terms:"",notes:[],agreement:"",labor:[["planning",1000],["house",1000],["change",1000]],
    statements:[["2031-01-04",2000,1000,1000]]},
  holds:[["2031-01-04",-4000,"Statement"],["2031-02-01",-2000,"Construction credit"]],
  draws:[["2031-02-01","Build",40000,42000,"house","Draw!1",""],[finish,"Extra",15000,15000,"change","Draw!2",""]],
  costs:[["2031-01-04","Plans",2000,"planning","Work!1"],["2031-02-12","Trade",30000,"house","Work!2"],
    ["2031-04-01","Extra cost",10000,"change","Work!3"]]
}]};
const raw=progressSnapshot({...opening,jobs:[{
  id:8,registryKey:"sample",name:"Sample",brand:"Sample",status:"Active",signed:true,start:today,finish,
  contract:6000,approved:0,pending:15000,collected:6000,open:0,unbilled:0,budget:45000,actual:0,paid:0,
  committed:0,remaining:45000,net:null,gross:null,earned:0,held:6000,advanceBalance:6000,notes:[]
}]},schedule);

test("construction and changes on the same advance job have independent receipts, costs, earnings and credits",()=>{
  const book=defaults(),before=structuredClone(raw);
  for(const construction of [false,true])for(const changes of [false,true]){
    const d=committedView(raw,construction,changes);
    const f=plan(d,book,"Expected");
    const income=incomeFor(f,undefined,f.start,f.end,"Expected",book.rules);
    assert.equal(sum(f.events.filter(m=>m.amount>0)),(construction?40000:0)+(changes?15000:0));
    assert.equal(-sum(f.events.filter(m=>m.amount<0)),2000+(construction?30000:0)+(changes?10000:0));
    assert.equal(income.revenue,4000+(construction?42000:0)+(changes?15000:0));
    assert.equal(!!d.jobs[0].constructionExcluded,!construction);
    assert.deepEqual(d.jobs[0].plannedReserve?.entries,raw.jobs[0].plannedReserve?.entries.slice(0,construction?2:1));
  }
  assert.deepEqual(raw,before);
});

test("a disabled draw cannot leave its second installment in cash or hide unrelated expenses",()=>{
  const book=defaults(),s=blank("Split","case");
  const draw=raw.moves.find(m=>m.progress?.phase==="house")!;
  s.changes=[{id:draw.id,date:"2031-02-07",amount:32000,skip:false}];
  s.entries=[
    {id:"part",job:8,label:"Part",kind:"Client payment",amount:8000,date:"2031-03-01",repeat:"Once",end:"",included:false,estimated:true},
    {id:"other",job:8,label:"Other",kind:"Materials",amount:-8000,date:"2031-03-02",repeat:"Once",end:"",included:false,estimated:true}
  ];
  const bill:Move={id:"bill",job:8,label:"Invoice from supplier",kind:"Bill",date:today,amount:-750,
    estimated:false,source:"QuickBooks",planPhase:"house"};
  const input={...raw,moves:[...raw.moves,bill]};
  const off=plan(committedView(input),book,"Expected",s);
  assert.equal(off.events.some(m=>m.amount>0),false);
  assert.equal(off.cash,opening.bank-2000-8000-750);
  assert.ok(off.errors.some(e=>e.includes("split")));
  const on=plan(committedView(input,true),book,"Expected",s);
  assert.deepEqual(on.events.filter(m=>m.amount>0).map(m=>[m.date,m.amount]),[["2031-02-07",32000],["2031-03-01",8000]]);
  assert.equal(on.events.find(m=>m.id==="part")?.splitOf,draw.id);
  assert.equal(on.cash,off.cash+40000-30000);
  assert.deepEqual(on.errors,[]);
});

test("track payments beyond the period and recheck customer dates after outlook shifts",()=>{
  const end=periodEnd(today),book=defaults();
  const invoice:Move={id:"invoice",job:0,label:"Customer",kind:"Invoice",date:end,amount:500,estimated:false,source:"QuickBooks"};
  const bill:Move={...invoice,id:"bill",kind:"Bill",date:day(end,1),amount:-200};
  const lender:Move={...invoice,id:"bank",kind:"Lender draw",amount:100};
  const d={...opening,moves:[invoice,bill,lender]};
  const expected=plan(d,book,"Expected");
  assert.equal(expected.cash,opening.bank+600);
  assert.deepEqual(expected.pending.map(m=>m.id),["bill"]);
  const slow=plan(d,book,"Conservative");
  assert.deepEqual(slow.events.map(m=>m.id),["bank"]);
  assert.equal(slow.cash,opening.bank+100);
  assert.equal(slow.pending.find(m=>m.id==="invoice")?.date,day(end,book.rules.late));
  assert.equal(slow.pending.find(m=>m.id==="bill")?.amount,-200);
  assert.equal(slow.pending.length,2);
  assert.ok(slow.errors.some(e=>e.includes("beyond")));
  assert.ok(slow.issues.find(i=>i.move?.id===invoice.id)?.detail.includes(day(end,book.rules.late)));
  assert.equal(slow.incompleteReceipts,true);
  const extended=plan(d,book,"Conservative",undefined,365);
  assert.equal(extended.pending.length,0);
  assert.equal(extended.cash,opening.bank+400);
  book.base.changes=[{id:invoice.id,date:day(end,-book.rules.late),skip:false}];
  const adjusted=plan(d,book,"Conservative");
  assert.equal(adjusted.events.find(m=>m.id==="invoice")?.date,end);
  assert.equal(adjusted.cash,expected.cash);
  assert.equal(invoice.date,end);
});

test("moving a budgeted expense outside the plan does not recreate the original month's allowance",()=>{
  const d={...opening,burn:10000},book=defaults();
  const later=day(periodEnd(today),5);
  book.base.entries=[{id:"rent",job:0,label:"Rent",kind:"Overhead",date:"2031-01-15",amount:-10000,
    repeat:"Once",end:"",estimated:false,included:true}];
  book.base.changes=[{id:"rent",date:later,skip:false}];
  const f=plan(d,book,"Expected"),extended=plan(d,book,"Expected",undefined,365);
  assert.equal(f.pending.find(m=>m.id==="rent")?.date,later);
  assert.equal(f.events.some(m=>m.date.startsWith("2031-01")),false);
  assert.equal(f.cash,d.bank-35*d.burn);
  assert.equal(extended.days[f.days.length-1].cash,f.cash);
  assert.deepEqual(extended.events.filter(m=>m.id==="rent").map(m=>m.date),[later]);
});
