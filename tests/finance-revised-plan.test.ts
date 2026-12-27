import assert from "node:assert/strict";
import test from "node:test";
import {defaults,plan,sum,type Job,type Move,type Snapshot} from "../app/admin/finance/cash-forecast/model.ts";
import {progressSnapshot,type ProgressPlan} from "../app/admin/finance/cash-forecast/progress-plan.ts";

const today="2031-01-01",due="2031-02-12";
const job:Job={id:1,registryKey:"sample",name:"Example",brand:"Test",signed:true,status:"Active",
  contract:100000,approved:0,pending:0,collected:20000,unbilled:80000,open:0,
  budget:40000,actual:0,paid:0,remaining:40000,committed:0,gross:null,net:null,
  earned:0,held:0,start:"",finish:"",notes:[]};
const snapshot:Snapshot={today,bank:100000,operating:100000,savings:0,undeposited:0,held:0,tax:0,reserve:0,
  cards:0,taxDue:0,burn:0,ar:0,ap:0,overdue:0,ytd:null,sync:today,connected:true,fresh:true,
  jobs:[],moves:[],actuals:[],warnings:[],pipeline:[],accounts:[]};
const saved:ProgressPlan["jobs"][number]={key:"sample",invoice:"",mode:"fixed",contract:100000,
  received:20000,held:0,spent:0,budget:40000,holds:[],
  draws:[[due,"Final",80000,80000,"base","R!1",""]],costs:[[due,"Trade",40000,"base","C!1"]],
  lines:[["03",100000,40000,0,[0],"12","7"]]};
const line={docId:"12",lineId:"7",division:"03",price:100000,budget:40000,actual:0,committed:0,complete:false};
function read(changes:Partial<Job>,row=saved,moves:Move[]=[]){
  return progressSnapshot({...snapshot,jobs:[{...job,...changes}],moves},{asOf:today,jobs:[row]});
}

test("a price revision changes the ceiling without creating cash or replacing a saved date",()=>{
  const book=defaults();
  book.base.changes=[{id:"stage:1:1",date:"2031-03-20",skip:false}];
  for(const delta of [5000,-5000]){
    const d=read({contract:job.contract+delta,unbilled:job.unbilled+delta});
    const f=plan(d,book,"Expected");
    assert.equal(f.incompleteReceipts,true);
    assert.equal(f.safe,0);
    assert.equal(sum(f.events.filter(m=>m.amount>0)),Math.min(80000,80000+delta));
    assert.equal(f.events.find(m=>m.amount>0)?.date,"2031-03-20");
    assert.equal(sum(f.events.filter(m=>m.amount<0)),-40000);
  }
});

test("revised one-to-one costs absorb linked bills once and preserve date edits",()=>{
  const bill:Move={id:"Bill:1",job:1,date:due,amount:-8000,label:"Trade bill",source:"QuickBooks",kind:"Bill",estimated:false};
  const book=defaults();
  book.base.changes=[{id:"work:1:C:1:0",date:"2031-04-15",skip:false}];
  const original=structuredClone(saved);
  for(const budget of [45000,35000]){
    const d=read({budget,actual:8000,remaining:budget-8000,costLines:[{...line,budget,actual:8000}]},saved,[bill]);
    const f=plan(d,book,"Expected");
    const trade=f.events.find(m=>m.label==="Trade");
    assert.equal(trade?.date,"2031-04-15");
    assert.equal(trade?.amount,8000-budget);
    assert.equal(sum(f.events.filter(m=>m.amount<0)),-budget);
    assert.equal(f.events.filter(m=>m.id===bill.id).length,1);
    assert.equal(f.safe,0);
  }
  assert.deepEqual(saved,original);
});

test("unmatched differences and duplicate line IDs do not invent an allocation or release cash",()=>{
  const changed={...line,budget:47000};
  for(const costLines of [[],[changed],[changed,changed]]){
    const d=read({budget:50000,remaining:50000,costLines});
    assert.equal(d.progressFailed,true);
    assert.ok(d.warnings.some(w=>w.includes("$500.00")&&w.includes("$400.00")&&w.includes("$100.00")));
    const f=plan(d,defaults(),"Expected");
    assert.equal(sum(f.events.filter(m=>m.amount<0)),-40000);
    assert.equal(f.safe,0);
  }
  const split:typeof saved={...saved,lines:[["03",100000,40000,0,[0,1],"12","7"]],
    costs:[[due,"Part one",20000,"base","C!1"],["2031-03-01","Part two",20000,"base","C!2"]]};
  const d=read({budget:47000,remaining:47000,costLines:[changed]},split);
  assert.equal(d.progressFailed,true);
  assert.deepEqual(d.moves.filter(m=>m.amount<0).map(m=>m.amount),[-20000,-20000]);
});

test("a change already covered by approved prices and costs is counted once",()=>{
  const row:typeof saved={...saved,draws:[...saved.draws,[due,"Added work",50000,50000,"change","R!2",""]],
    costs:[...saved.costs,[due,"Added cost",40000,"change","C!2"]]};
  const d=read({approved:50000,unbilled:130000,budget:80000,remaining:80000},row);
  assert.equal(d.progressFailed,false);
  const f=plan(d,defaults(),"Expected");
  assert.equal(sum(f.events.filter(m=>m.amount>0)),130000);
  assert.equal(sum(f.events.filter(m=>m.amount<0)),-80000);
});

test("an obsolete advance or lender budget cannot supply estimated earnings",()=>{
  const phase:typeof saved={...saved,mode:"advance",draws:[[due,"Garage",80000,80000,"garage","R!1",""]],
    costs:[[due,"Trade",40000,"garage","C!1"]]};
  const d=read({budget:46000,remaining:46000,advanceBalance:0},phase);
  assert.equal(d.progressFailed,true);
  assert.deepEqual(d.jobs[0].phasePlans,[]);
  const b=read({budget:0,estimates:[{number:"12",amount:100000,status:"Accepted",url:""}]},{...saved,mode:"bank"});
  assert.equal(b.progressFailed,true);
  assert.ok(!b.jobs[0].incomePlan);
});

test("a new scheduled cost survives an invoice-only plan, before and after collection",()=>{
  const row:typeof saved={...saved,invoice:"123",mode:"invoice",costs:[],lines:[],budget:0};
  const cost:Move={id:"line:1",job:1,date:due,amount:-40000,label:"Supplies",source:"Job budget",kind:"Project cost",estimated:true,included:true};
  const invoice:Move={id:"Invoice:1",document:"123",job:1,date:due,amount:80000,label:"Final",source:"QuickBooks",kind:"Invoice",estimated:false};
  for(const paid of [true,false]){
    const d=read({collected:paid?100000:20000,open:paid?0:80000,unbilled:0},row,paid?[cost]:[cost,invoice]);
    const f=plan(d,defaults(),"Expected");
    assert.equal(d.progressFailed,true);
    assert.equal(sum(f.events.filter(m=>m.amount<0)),-40000);
    assert.equal(sum(f.events.filter(m=>m.amount>0)),paid?0:80000);
  }
});

import {createHash} from "node:crypto";
import {applyExpectedChange} from "../app/admin/finance/cash-forecast/progress-plan.ts";
import {committedView} from "../app/admin/finance/cash-forecast/cfo.ts";
import {projectView,switchProject,phaseKey} from "../app/admin/finance/cash-forecast/project-selection.ts";

test("a confirmed planning choice includes the existing pair once without approving the estimate or blocking saves",()=>{
  const row=structuredClone(saved);
  row.draws.push([due,"Extra",9000,9000,"change","R!2",""]);
  row.costs.push(["2031-02-28","Cost",6500,"change","C!2"]);
  const key=createHash("sha256").update(JSON.stringify([row.key,row.contract,due,9000,"2031-02-28",6500])).digest("hex");
  const d=read({},row), j=d.jobs[0], book=defaults();
  const original=committedView(d);
  const cash=(s:Snapshot)=>sum(plan(s,book,"Expected").events);
  applyExpectedChange(d,j,row,key);
  const base=projectView(d,book);
  assert.equal(base.active,false);
  assert.equal(j.approved,0);
  assert.equal(cash(base.d),cash(original)+2500);
  assert.equal(cash(committedView(d)),cash(base.d));
  assert.equal(cash(committedView(d,true,true)),cash(base.d));
  const toggle=phaseKey(j.id,"change");
  const off=projectView(d,book,switchProject(base,toggle));
  assert.equal(off.active,true);
  assert.equal(cash(off.d),cash(original));
  assert.deepEqual(switchProject(off,toggle),{});
  const updated=read({contract:109000,unbilled:89000},row);
  applyExpectedChange(updated,updated.jobs[0],row,key);
  assert.ok(!updated.moves.some(m=>m.ownerExpected));
  assert.ok(updated.progressFailed);
});
