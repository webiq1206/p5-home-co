import {test} from "node:test";
import assert from "node:assert/strict";
import {blank,defaults,plan,type Book,type Entry,type Move,type Snapshot} from "../app/admin/finance/cash-forecast/model.ts";
import {moveTogether,originalEdit,paymentPreview,paymentRows,type PaymentDraft} from "../app/admin/finance/cash-forecast/payment-changes.ts";

const today="2030-02-01";
const move=(id:string,amount:number,overrides:Partial<Move>={}):Move=>({
  id,amount,source:"Registry",estimated:true,date:"2030-02-15",job:0,
  kind:amount>0?"Client payment":"Materials",label:id,...overrides
});
const d:Snapshot={today,connected:true,sync:today,fresh:true,accounts:[{name:"Checking",balance:10000}],
  bank:10000,operating:10000,savings:0,tax:0,reserve:0,burn:0,undeposited:0,taxDue:0,cards:0,
  ytd:0,ar:0,ap:0,held:0,overdue:0,actuals:[],pipeline:[],warnings:[],
  jobs:[{id:2,name:"Example",status:"Active",brand:"Test",signed:true,contract:10000,approved:0,pending:0,collected:0,
    open:0,unbilled:10000,budget:0,actual:0,paid:0,committed:0,remaining:0,net:null,gross:0,earned:0,held:0,
    start:today,finish:"2030-10-01",notes:[]}],
  moves:[move("deposit",5000,{job:2,source:"Milestone"}),move("finish",5000,{job:2,source:"Milestone",date:"2030-12-01"}),
    move("materials",-1001,{job:2,source:"Progress plan"}),move("open-bill",-700,{source:"QuickBooks",kind:"Bill"}),
    move("commitment",-850,{committed:true}),move("sent",-720,{issuedOn:today}),move("subscription",-155)]};
const empty=():PaymentDraft=>({id:"preview",added:[],edits:[]});
const added=(id:string,kind:string,dollars:string,job=0):PaymentDraft["added"][number]=>({
  id,job,kind,dollars,label:id,repeat:"Once",end:"",date:"2030-02-20"
});
function setup(data=d,b:Book=defaults(),s=b.cases[0]){
  const f=plan(data,b,"Expected",s);
  const rows=paymentRows(f,b,s);
  const edit=(id:string)=>originalEdit(rows.find(r=>r.m.id===id)!);
  const preview=(draft:PaymentDraft)=>paymentPreview(data,b,s,draft);
  return {f,rows,edit,preview};
}

test("one preview adjusts signed estimates, adds income and costs and moves existing dates without rewriting a project",()=>{
  const b=defaults(),before=structuredClone({d,b}),{edit,preview,f}=setup(d,b);
  const draft=empty();
  draft.edits=[{...edit("deposit"),dollars:"65.02",date:"2030-02-07"},
    {...edit("finish"),dollars:"34.98"},{...edit("materials"),dollars:"9.50"},
    {...edit("open-bill"),date:"2030-04-03"},{...edit("subscription"),remove:true}];
  draft.added=[added("inspection","Client payment","5.60",2),added("lodging","Other expense","3")];
  const {next,impact}=preview(draft);
  assert.deepEqual({d,b},before);
  assert.equal(impact.change,51+155+560-300);
  assert.equal(impact.closing,f.cash+impact.change);
  assert.equal(impact.first?.date,"2030-02-07");
  const nextState=setup(d,{...b,cases:[next]});
  assert.equal(nextState.f.events.find(m=>m.id==="open-bill")?.amount,-700);
  assert.equal(nextState.f.events.find(m=>m.id==="open-bill")?.date,"2030-04-03");
  assert.equal(nextState.f.events.find(m=>m.id==="materials")?.amount,-950);
  assert.equal(nextState.f.events.find(m=>m.id==="deposit")?.amount,6502);
  assert.equal(nextState.f.events.find(m=>m.id==="finish")?.amount,3498);
  assert.equal(nextState.f.events.find(m=>m.id==="inspection")?.job,2);
  assert.equal(nextState.f.events.find(m=>m.id==="subscription"),undefined);
  const restored=nextState.preview({...empty(),edits:[{...nextState.edit("subscription"),remove:false}]});
  assert.equal(restored.impact.change,-155);
  assert.equal(restored.next.entries.length,2);
  assert.equal(restored.next.id,next.id);
});

test("bulk rescheduling moves all dates together and rejects any change that falls in the past",()=>{
  const {f,edit,preview}=setup();
  const group=[edit("materials"),edit("deposit"),edit("finish")];
  const moved=moveTogether(f,group,{days:7});
  assert.deepEqual(moved.map(m=>m.date),["2030-02-22","2030-02-22","2030-12-08"]);
  const {impact}=preview({...empty(),edits:moved});
  assert.equal(impact.change,0);
  assert.equal(impact.first?.change,-3999);
  assert.throws(()=>moveTogether(f,group,{days:-16}),/Choose a date/);
  assert.throws(()=>moveTogether(f,group,{date:"2030-02-29"}),/Choose a date/);
  assert.throws(()=>preview({...empty(),edits:[moved[0],{...moved[1],date:"2030-01-01"}]}),/Choose a date/);
  assert.ok(moveTogether(f,group,{date:"2030-02-18"}).every(e=>e.date==="2030-02-18"));
});

test("posted, committed, duplicate, or conflicting changes cannot enter a partial preview",()=>{
  const {edit,preview,rows}=setup();
  assert.equal(rows.find(r=>r.m.id==="sent"),undefined);
  for(const id of ["open-bill","commitment"]){
    assert.equal(rows.find(r=>r.m.id===id)?.fixed,true);
    assert.throws(()=>preview({...empty(),edits:[{...edit(id),remove:true}]}),/cannot be removed/);
    assert.throws(()=>preview({...empty(),edits:[{...edit(id),dollars:"1"}]}),/amount is fixed/);
  }
  assert.throws(()=>preview({...empty(),edits:[{...edit("deposit"),dollars:"50.01"}]}),/also remove/);
  assert.throws(()=>preview({...empty(),added:[{...added("slot","Other expense","1.55"),date:"2030-02-15",label:" Subscription "}]}),/duplicate/);
  assert.throws(()=>preview({...empty(),added:[added("slot","Other expense","1.555")]}),/Enter dollars/);
  assert.throws(()=>preview({...empty(),edits:[edit("finish"),{...edit("deposit"),id:"gone"}]}),/no longer/);
  assert.equal(d.moves.find(m=>m.id==="deposit")?.amount,5000);
});

test("recurring additions use actual occurrences and excluded projects reject linked changes",()=>{
  const {preview}=setup();
  const expense={...added("club","Subscription","8.33"),repeat:"Monthly" as const,end:"2030-04-20"};
  const {next,impact}=preview({...empty(),added:[expense]});
  assert.equal(impact.change,-2499);
  const edited=setup(d,{...defaults(),cases:[next]});
  const occurrence=edited.edit("club@2030-03-20");
  assert.equal(edited.preview({...empty(),edits:[{...occurrence,dollars:"10"}]}).impact.change,-167);
  const disabled=setup({...d,previewJobs:{exclude:[2],include:[]}});
  assert.throws(()=>disabled.preview({...empty(),added:[added("work","Client payment","22",2)]}),/Include this project/);
});

test("unassigned dates can be scheduled but an outlook shift past the last day is rejected",()=>{
  const data={...d,moves:[move("unknown",8500,{date:"",source:"QuickBooks",kind:"Invoice"})]};
  const {f,edit,preview}=setup(data);
  const planned={...edit("unknown"),date:"2030-04-01"};
  assert.equal(preview({...empty(),edits:[planned]}).impact.change,8500);
  assert.throws(()=>paymentPreview(data,defaults(),undefined,{...empty(),edits:[{...planned,date:f.end}]},"Conservative"),/beyond the forecast/);
});

test("a closed occurrence and paid portions of a bill stay protected",()=>{
  const b=defaults();
  const item:Entry={...move("original",-500),date:"2030-01-01",repeat:"Once",end:"",included:false};
  b.base.entries=[item];
  b.base.changes=[{id:item.id,skip:false,date:"2030-03-01"}];
  const {edit,preview,f}=setup(d,b);
  assert.throws(()=>preview({...empty(),edits:[{...edit(item.id),date:"2030-04-01"}]}),/closed/);
  const planned=f.events.find(m=>m.id==="open-bill")!;
  f.matches.push({planned,actual:move("paid",-200),reason:"Example",remaining:-500});
  assert.equal(paymentRows(f,b).some(r=>r.m.id===planned.id),false);
});

test("an existing scenario keeps its project and reserve choices through later payment edits",()=>{
  const b=defaults(),s=blank("Review","prior");
  s.reservePlan={priority:"Tax",lookAhead:180,caps:[],minimum:999};
  s.changes=[{id:"materials",date:"2030-03-14",skip:false,amount:-100}];
  b.cases=[s];
  const {preview,edit}=setup(d,b),prior=structuredClone(s);
  const {next}=preview({...empty(),edits:[{...edit("materials"),date:"2030-03-25"}]});
  assert.deepEqual(s,prior);
  assert.equal(next.changes[0].amount,-100);
  assert.equal(next.changes[0].date,"2030-03-25");
  assert.deepEqual(next.reservePlan,s.reservePlan);
});

test("the unpaid portion of an already posted payday stays linked to the posted check",()=>{
  const b=defaults();
  b.budget={start:today,payday:today,advertising:today,annual:240000,payFrequency:"Semimonthly",monthly:[]};
  const {f,rows}=setup({...d,ownerPayPosted:[{id:"one",date:today,amount:5000}]},b);
  assert.equal(f.payLedger[0].posted,5000);
  assert.equal(f.payLedger[0].due,5000);
  assert.ok(f.events.some(m=>m.id==="payday:"+today));
  assert.ok(!rows.some(r=>r.m.id==="payday:"+today));
});
