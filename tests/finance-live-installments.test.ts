import assert from "node:assert/strict";
import test from "node:test";
import {defaults,plan,sum,type Job,type Move,type Snapshot} from "../app/admin/finance/cash-forecast/model.ts";
import {progressSnapshot,type ProgressPlan} from "../app/admin/finance/cash-forecast/progress-plan.ts";
import {allocationSource} from "../app/admin/finance/cash-forecast/job-planning.ts";
import {schema} from "../app/admin/finance/cash-forecast/store.ts";
import {incomeFor} from "../app/admin/finance/cash-forecast/income.ts";
import {projectView} from "../app/admin/finance/cash-forecast/project-selection.ts";

const today="2031-01-01",finish="2031-04-15";
const saved:ProgressPlan["jobs"][number]={key:"job",invoice:"",mode:"fixed",contract:100000,
  received:20000,held:0,spent:0,budget:40000,holds:[],
  draws:[[finish,"Final",80000,80000,"base","R!1",""]],
  costs:[["2031-02-01","First",10000,"base","C!1"],["2031-03-01","Second",30000,"base","C!2"]],
  lines:[["03",100000,40000,0,[0,1],"12","7"]]};
function source(budget:number,changes:Partial<Job>={},moves:Move[]=[]):Snapshot {
  const job:Job={id:1,registryKey:"job",name:"Sample",brand:"Generic",signed:true,status:"Active",
    contract:100000,approved:0,pending:0,collected:20000,unbilled:80000,open:0,
    budget,actual:0,paid:0,remaining:budget,committed:0,gross:100000-budget,net:100000-budget,
    liveCost:true,earned:0,held:0,start:today,finish,notes:[],incomePlan:{revenue:100000,cost:budget,office:0},
    costLines:[{docId:"12",lineId:"7",division:"03",price:100000,budget,projection:budget,actual:0,committed:0,complete:false}],
    ...changes};
  return {today,bank:100000,operating:100000,savings:0,undeposited:0,held:0,tax:0,reserve:0,
    cards:0,taxDue:0,burn:0,ar:0,ap:0,overdue:0,ytd:null,sync:today,connected:true,fresh:true,
    jobs:[job],moves,actuals:[],warnings:[],pipeline:[],accounts:[]};
}
const scheduled=(d:Snapshot,row=saved)=>progressSnapshot(d,{asOf:today,jobs:[row]});
const bill:Move={id:"Bill:1",job:1,date:"2031-02-04",amount:-6000,label:"Trade bill",source:"QuickBooks",kind:"Bill",estimated:false};
const order:Move={...bill,kind:"Purchase order",id:"PurchaseOrder:2",amount:-2000,included:true,committed:true};

test("a current budget reprices every linked installment in cents while preserving its date, identity and client price",()=>{
  const copy=structuredClone(saved),book=defaults();
  book.base.changes=[{id:"work:1:C:2:1",date:"2031-03-29",skip:false}];
  for(const budget of [45002,35001,47511,40000]){
    const raw=source(budget),original=structuredClone(raw);
    const d=scheduled(raw),f=plan(d,book,"Expected");
    assert.equal(d.progressFailed,false);
    const early=Math.round(budget/4);
    assert.deepEqual(f.events.filter(m=>m.amount<0).map(m=>[m.amount,m.date]),[[-early,"2031-02-01"],[early-budget,"2031-03-29"]]);
    assert.equal(f.cash,180000-budget);
    assert.equal(sum(f.events.filter(m=>m.amount>0)),80000);
    const earnings=incomeFor(f,undefined,f.start,f.end,"Expected",book.rules);
    assert.equal(earnings.profit,100000-budget);
    assert.equal(earnings.cost,budget);
    assert.deepEqual(raw,original);
    assert.deepEqual(saved,copy);
  }
});

test("posted amounts, vendor bills, open orders and completed trades absorb a revised split once",()=>{
  const d=source(35001,{actual:16000,paid:10000,committed:2000,remaining:19001},[bill,order]);
  const line=d.jobs[0].costLines![0];
  Object.assign(line,{actual:16000,committed:2000});
  const f=plan(scheduled(d),defaults(),"Expected");
  assert.equal(sum(f.events.filter(m=>m.amount<0)),-25001);
  assert.deepEqual(f.events.filter(m=>m.source==="Progress plan"&&m.amount<0).map(m=>m.amount),[-17001]);
  assert.equal(f.events.filter(m=>m.id===bill.id||m.id===order.id).length,2);
  Object.assign(line,{complete:true,projection:18000});
  d.jobs[0].remaining=2000;
  const done=plan(scheduled(d),defaults(),"Expected");
  assert.equal(sum(done.events.filter(m=>m.amount<0)),-8000);
});

test("equal and opposite cost changes update dates even with the same total cost",()=>{
  const p=structuredClone(saved);
  p.lines=[["03",50000,10000,0,[0],"12","7"],["04",50000,30000,0,[1],"12","8"]];
  const d=source(40000),line=d.jobs[0].costLines![0];
  d.jobs[0].costLines=[{...line,price:50000,budget:15000,projection:15000},
    {...line,price:50000,budget:25000,projection:25000,lineId:"8",division:"04"}];
  const f=plan(scheduled(d,p),defaults(),"Expected");
  assert.deepEqual(f.events.filter(m=>m.amount<0).map(m=>m.amount),[-15000,-25000]);
  assert.equal(f.cash,140000);
});

test("a new cost without an installment is reserved once, with a date warning",()=>{
  const d=source(48000);
  Object.assign(d.jobs[0].costLines![0],{budget:40000,projection:40000});
  const snap=scheduled(d),f=plan(snap,defaults(),"Expected");
  assert.equal(snap.progressFailed,true);
  assert.equal(sum(f.events.filter(m=>m.amount<0)),-48000);
  assert.equal(f.events.find(m=>m.needsDate)?.amount,-8000);
});

test("lender direct payments stay outside both deposits and P5 costs after a job-level revision",()=>{
  const row=structuredClone(saved);
  row.mode="bank";row.budget=45000;row.lines=[];
  row.draws[0][2]=75000;row.draws[0][4]="lender";
  for(const c of row.costs)c[3]="lender";
  const d=source(41003,{costLines:[]});
  const snap=scheduled(d,row),f=plan(snap,defaults(),"Expected");
  assert.ok(snap.warnings.some(w=>w.includes("estimated payment dates")));
  assert.equal(sum(f.events.filter(m=>m.amount<0)),-36003);
  assert.equal(sum(f.events.filter(m=>m.amount>0)),75000);
  assert.equal(f.cash,138997);
});

test("a stale saved margin cannot freeze costs after a same-price source revision",()=>{
  const d=source(40000),book=defaults();
  const sourceBudget=allocationSource(d.jobs[0],"base");
  book.base.allocations=[{job:1,price:100000,phase:"base",margin:50,labor:5000,sourceBudget}];
  assert.ok(schema.safeParse(book).success);
  const before=plan(scheduled(d),book,"Expected");
  assert.equal(sum(before.events.filter(m=>m.amount<0)),-45000);
  const after=plan(scheduled(source(30000)),book,"Expected");
  assert.equal(sum(after.events.filter(m=>m.amount<0)),-30000);
  assert.equal(after.jobs[0].incomePlan?.cost,30000);
  assert.ok(after.errors.some(e=>e.includes("current costs")));
  assert.deepEqual(book.base.allocations[0].sourceBudget,sourceBudget);
});

test("a construction cost refresh never re-collects the advance or switches off either build",()=>{
  const p:typeof saved={...saved,mode:"advance",contract:10000,received:10000,held:2000,budget:51000,lines:[],
    guide:{agreement:"",terms:"",notes:[],labor:[["garage",3000],["house",8000]],statements:[]},
    draws:[["2031-02-01","Garage",23000,25000,"garage","R!1",""],
      [finish,"House",75000,75000,"house","R!2",""]],
    costs:[["2031-02-02","Garage",10000,"garage","C!1"],[finish,"House",30000,"house","C!2"]]};
  const d=source(0,{contract:10000,advanceBalance:2000,collected:10000,pending:100000,unbilled:0,remaining:0,costLines:[]});
  for(const [price,cost] of [[100000,58001],[100000,52501],[90000,48000]]){
    const basis={price,cost,labor:10000,number:"Q1",source:"qbo" as const,linkedPending:price};
    const snap=progressSnapshot(d,{asOf:today,jobs:[p]},[],new Map([[1,basis]]));
    const selected=projectView(snap,defaults()),f=plan(selected.d,defaults(),"Expected");
    assert.deepEqual(selected.rows[0].parts.map(part=>[part.phase,part.on]),[["garage",true],["house",true]]);
    const totals=snap.jobs[0].constructionPlan!;
    assert.equal(totals.price,price-8000);
    assert.equal(totals.credit,2000);
    assert.equal(sum(f.events.filter(m=>m.amount>0)),price-10000);
    assert.equal(sum(f.events.filter(m=>m.amount<0)),10000-cost);
    assert.equal(f.cash,100000+price-cost);
  }
});

test("a fresh accepted price and exact updated calendar replace the old draw without creating a second receipt",()=>{
  const receipt:Move={id:"ms:2",job:1,label:"Final",date:"2031-04-28",kind:"Client payment",source:"Milestone",amount:90000,estimated:true};
  const d=source(40000,{contract:110000,unbilled:90000,uniqueCustomer:true,accepted:true,
    estimates:[{number:"A",amount:110000,url:"",status:"Accepted"}]},[receipt]);
  const snap=scheduled(d);
  assert.equal(snap.progressFailed,false);
  assert.equal(snap.jobs[0].drawLedger?.original,110000);
  assert.deepEqual(snap.moves.filter(m=>m.amount>0).map(m=>[m.id,m.amount,m.date]),[["stage:1:1",90000,receipt.date]]);
  const book=defaults();
  book.base.changes=[{id:"stage:1:1",date:"2031-05-01",skip:false}];
  assert.equal(plan(snap,book,"Expected").events.find(m=>m.amount>0)?.date,"2031-05-01");
  for(const other of [{...d,fresh:false},{...d,moves:[receipt,receipt]},
    {...d,moves:[{...receipt,amount:89999}]},{...d,moves:[{...receipt,label:"Different milestone"}]}]){
    const stale=scheduled(other);
    assert.equal(stale.progressFailed,true);
    assert.equal(sum(stale.moves.filter(m=>m.amount>0)),80000);
  }
});

test("a refreshed lender forecast keeps provisional earnings and deducts verified payroll overlap once",()=>{
  const row=structuredClone(saved);
  row.mode="bank";row.draws[0][4]="lender";
  for(const cost of row.costs)cost[3]="lender";
  row.guide={agreement:"",terms:"",notes:[],labor:[["lender",6500]],statements:[]};
  const d=source(35000,{incomePlan:null,actual:5000,paid:5000,remaining:32000,earned:13514});
  Object.assign(d.jobs[0].costLines![0],{actual:5000,projection:37000});
  const snap=scheduled(d,row),f=plan(snap,defaults(),"Expected");
  assert.deepEqual(snap.jobs[0].incomePlan,{revenue:100000,cost:43500,office:6500});
  assert.match(snap.jobs[0].incomeIssue!,/lender budget/);
  assert.ok(incomeFor(f,undefined,f.start,f.end,"Expected",defaults().rules).estimatedOnly);
  assert.equal(sum(f.events.filter(x=>x.amount<0)),-32000);
  d.jobs[0].salaryAssigned=2000;
  d.jobs[0].officePlan={management:1,admin:1,accounting:1,rate:100,total:6500,included:2000,basis:"Verified",draft:false};
  assert.equal(scheduled(d,row).jobs[0].incomePlan?.cost,41500);
  d.jobs[0].officePlan.draft=true;
  assert.equal(scheduled(d,row).jobs[0].incomePlan?.cost,43500);
  d.jobs[0].earned=0;
  assert.equal(scheduled(d,row).jobs[0].incomePlan,null);
});

test("concurrent jobs cannot both spend the same payroll allowance",()=>{
  const d=source(42000,{salaryAssigned:8000,salaryRemaining:8000});
  Object.assign(d.jobs[0].costLines![0],{budget:34000,projection:34000});
  d.jobs.push({...d.jobs[0],id:2,registryKey:"next",name:"Other job"});
  const raw=progressSnapshot(d,{asOf:today,jobs:[saved,{...saved,key:"next"}]});
  for(const amount of [0,6000,10000,16000]){
    const book=defaults();
    if(amount)book.base.entries=[{id:"owners",label:"Owner pay",kind:"Owner pay",date:"2031-02-02",amount:-amount,job:0,
      estimated:true,repeat:"Once",end:"",included:true}];
    const f=plan(raw,book,"Expected");
    assert.equal(sum(f.events.filter(x=>x.kind==="Owner pay")),-amount||0);
    assert.equal(sum(f.events.filter(x=>x.kind==="Job labor")),amount-16000);
    assert.equal(sum(f.events.filter(x=>x.amount<0)),-84000);
    assert.equal(f.jobs.reduce((total,j)=>total+(j.plannedPayroll??0),0),amount);
  }
});
