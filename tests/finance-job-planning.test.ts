import {test} from "node:test";
import assert from "node:assert/strict";
import {defaults,blank,plan,sum,recurring,type Job,type Move,type Snapshot,type Entry} from "../app/admin/finance/cash-forecast/model.ts";
import {allocationTotals,attributedCosts,splitTargets,type Allocation} from "../app/admin/finance/cash-forecast/job-planning.ts";
import {budgetKinds} from "../app/admin/finance/cash-forecast/cost-rules.ts";
import {canCombine} from "../app/admin/finance/cash-forecast/scenario-view.ts";
import {schema} from "../app/admin/finance/cash-forecast/store.ts";
const today="2031-01-01";
const job:Job={id:1,name:"Sample",brand:"Test",status:"Active",signed:true,contract:10000000,approved:0,pending:0,collected:0,
 open:0,unbilled:10000000,budget:7850000,actual:0,paid:0,committed:0,remaining:7850000,net:null,gross:2150000,earned:0,
 held:0,finish:"2031-02-28",start:today,notes:[]};
const d:Snapshot={today,sync:today,balanceSync:today,connected:true,fresh:true,warnings:[],bank:13500000,operating:13500000,
 savings:0,undeposited:0,held:0,tax:0,reserve:0,cards:0,taxDue:0,burn:0,
 ar:0,ap:0,overdue:0,ytd:null,jobs:[job],moves:[],actuals:[],pipeline:[],accounts:[{name:"Bank",balance:13500000}]};
const allocation:Allocation={job:1,phase:"base",price:10000000,margin:20,labor:1200000};
const receipt:Move={job:1,id:"a",amount:10000000,source:"Milestone",kind:"Client payment",date:"2031-02-28",estimated:true,label:"Receipt"};
test("Profit and labor are allocations of price. Fixed outside costs change only remaining estimates.",()=>{
 const b=defaults();
 b.base.allocations=[allocation];
 const source={...d,moves:[receipt]};
 assert.deepEqual(allocationTotals(allocation),{outside:6800000,profit:2000000,combined:3200000,margin:20});
 const result=plan(source,b,"Expected");
 assert.deepEqual(result.jobs[0].incomePlan,{revenue:10000000,cost:8000000,office:1200000});
 assert.equal(sum(result.events.filter(m=>m.amount>0)),10000000);
 assert.equal(sum(result.events.filter(m=>m.amount<0)),-6800000);
 assert.equal(job.remaining,7850000);
 const trial={...blank("Fixed","alt"),allocations:[{...allocation,fixed:7000000}]};
 const revised=plan(source,b,"Expected",trial);
 assert.equal(sum(revised.events),3000000);
 assert.equal(revised.jobs[0].gross,1800000);
 assert.equal(plan(source,b,"Expected").cash,result.cash);
 assert.equal(plan(source,b,"Conservative").events.filter(m=>m.amount<0).reduce((n,m)=>n+m.amount,0),-7480000);
 assert.ok(!canCombine({...trial,changes:[{id:"a",date:"",skip:true}]}));
 assert.ok(schema.safeParse({...b,cases:[trial]}).success);
 assert.equal(schema.safeParse({...b,base:{...b.base,allocations:[{...allocation,labor:8100000}]}}).success,false);
});
test("A margin edit cannot release real commitments, credit an unpaid bill twice or eliminate a loss",()=>{
 const b=defaults(); b.base.allocations=[allocation];
 const order={...receipt,id:"order",source:"QuickBooks",kind:"Purchase order",estimated:false,included:true,committed:true,amount:-2500000};
 const bill={...order,id:"bill",kind:"Bill",amount:-500000};
 const actual={...job,paid:6000000,actual:6500000,committed:2500000,remaining:2600000};
 const f=plan({...d,jobs:[actual],moves:[receipt,order,bill]},b,"Expected");
 assert.equal(f.jobs[0].gross,-200000);
 assert.equal(sum(f.events.filter(m=>m.amount<0)),-3000000);
 assert.equal(f.events.find(m=>m.id==="bill")?.amount,-500000);
 assert.equal(f.events.find(m=>m.id==="order")?.amount,-2500000);
 assert.ok(f.errors.some(e=>e.includes("above")||e.includes("exceed target")));
});
test("Phase dates and cost edits spare pinned dates, direct lender shares and future phases",()=>{
 const b=defaults(); b.base.allocations=[{...allocation,phase:"garage",start:"2031-06-01",finish:"2031-06-30"}];
 const phases={...job,progressBasis:"advance" as const,phasePlans:[{phase:"garage",start:"2031-01-01",finish:"2031-01-31",revenue:10000000,direct:6000000,office:500000}]};
 const draw={...receipt,source:"Progress plan",date:today,optionalScope:true,amount:9500000,progress:{gross:10000000,direct:500000,credit:0,phase:"garage",ref:"a",condition:""}};
 const estimate={...receipt,source:"Progress plan",id:"b",date:"2031-01-31",kind:"Project cost",planPhase:"garage",amount:-6000000};
 const other={...estimate,id:"c",planPhase:"house",amount:-111111};
 const source={...d,jobs:[phases],moves:[draw,estimate,other]};
 const result=plan(source,b,"Expected");
 assert.equal(result.events.find(e=>e.id==="a")?.date,"2031-06-01");
 assert.equal(result.events.find(e=>e.id==="b")?.date,"2031-06-30");
 assert.equal(result.events.find(e=>e.id==="b")?.amount,-6300000);
 assert.equal(result.events.find(e=>e.id==="c")?.amount,other.amount);
 b.base.changes=[{id:"b",date:"2031-04-27",skip:false}];
 assert.equal(plan(source,b,"Expected").events.find(e=>e.id==="b")?.date,"2031-04-27");
 assert.equal(phases.phasePlans[0].direct,6000000);
});
test("A recurring fee can pause, resume or change prospectively. A cost share is not another payment.",()=>{
 const b=defaults();const snapshot={...d,jobs:[]};
 const e:Entry={id:"monthly",label:"Sample fee",job:0,date:today,end:"2031-06-30",kind:"Subscription",amount:-20000,repeat:"Monthly",estimated:true,included:false,
  shares:[{job:1,bp:5000},{job:2,bp:5000}]};
 b.base.entries=[e];
 assert.equal(sum(plan(snapshot,b,"Expected").events),-120000);
 const trial={...blank("Pause","test"),expenses:[{id:e.id,from:"2031-02-01",to:"2031-03-31",amount:0}]};
 const f=plan(snapshot,b,"Expected",trial);
 assert.equal(sum(f.events),-80000);
 assert.equal(f.events.length,4);
 assert.deepEqual(attributedCosts(20001,e.shares!),[{job:1,amount:10001},{job:2,amount:10000}]);
 assert.equal(schema.safeParse({...b,cases:[trial]}).success,true);
 assert.equal(schema.safeParse({...b,base:{...b.base,entries:[{...e,shares:e.shares?.slice(0,1)}]}}).success,false);
 trial.expenses.push({id:e.id,from:"2031-04-01",to:"2031-06-30",amount:18000});
 assert.equal(sum(plan(snapshot,b,"Expected",trial).events),-74000);
 assert.equal(sum(plan(snapshot,b,"Expected").events),-120000);
 assert.deepEqual(recurring({...e,source:"Operating plan",repeat:"1st & 15th"},today,"2031-02-28").map(m=>m.date),[today,"2031-01-15","2031-02-01","2031-02-15"]);
});
test("Owner allocations reconcile to annual cents, respect first payday and match a partial withdrawal",()=>{
 const b=defaults();
 b.budget={start:today,payday:"2031-01-15",payFrequency:"Semimonthly",payYear:"Calendar",annual:20000000,advertising:today,monthly:budgetKinds.slice(1).map(kind=>({kind,amount:0}))};
 const snapshot={...d,jobs:[]};
 const dates=plan(snapshot,b,"Expected").payLedger.filter(p=>p.date.startsWith("2031")).map(p=>p.date);
 assert.equal(dates.length,23);
 const splits=splitTargets(dates,8000001,9999999);
 assert.equal(splits.reduce((n,p)=>n+p.first,0),8000001);
 assert.equal(splits.reduce((n,p)=>n+p.second,0),9999999);
 b.base.paySplits=[{from:"2031-01-15",to:"2031-01-15",first:100000,second:140000}];
 const f=plan({...snapshot,today:"2031-01-15",ownerPayPosted:[{owner:"Nick",id:"01",amount:100000,date:"2031-01-15"}]},b,"Expected");
 assert.equal(f.payLedger[0].posted,100000);assert.equal(f.payLedger[0].due,140000);
 assert.equal(f.events.find(m=>m.id==="payday:2031-01-15")?.amount,-140000);
});
test("Itemizing a pool preserves the monthly outflow and avoids adding the bill twice",()=>{
 const b=defaults();
 b.budget={start:today,payday:today,payFrequency:"Semimonthly",annual:0,advertising:today,monthly:budgetKinds.slice(1).map(kind=>({kind,amount:kind==="Subscription"?70000:0}))};
 const snapshot={...d,jobs:[]};
 const prior=plan(snapshot,b,"Expected");
 b.base.expenses=[{id:"pool:Subscription",from:today,amount:50000}];
 b.base.entries=[{id:"sub",label:"Named subscription",date:today,end:"",amount:-20000,job:0,repeat:"Monthly",kind:"Subscription",estimated:true,included:false}];
 assert.equal(plan(snapshot,b,"Expected").cash,prior.cash);
 b.base.expenses.push({id:"sub",from:today,to:"2031-02-28",amount:0});
 assert.equal(plan(snapshot,b,"Expected").cash-prior.cash,40000);
});
test("A named check for the whole split cannot clear two different owners",()=>{
 const b=defaults();
 b.budget={start:today,payday:today,payFrequency:"Semimonthly",payYear:"Calendar",annual:20000000,advertising:today,monthly:budgetKinds.slice(1).map(kind=>({kind,amount:0}))};
 b.base.paySplits=[{from:today,to:today,first:100000,second:140000}];
 const draw={owner:"Nick",id:"01",amount:240000,date:today};
 const f=plan({...d,jobs:[],ownerPayPosted:[draw]},b,"Expected");
 assert.equal(f.payLedger[0].posted,0);
 assert.equal(f.payLedger[0].due,240000);
 assert.ok(f.unmatchedDraws.some(r=>r.id===draw.id));
});
test("A job with no initial estimate accepts dates on its generated costs without stacking outlook changes",()=>{
 const b=defaults(); b.base.allocations=[allocation];
 const snapshot={...d,jobs:[{...job,budget:0,remaining:0}],moves:[receipt]};
 const f=plan(snapshot,b,"Expected");
 const costs=f.events.filter(e=>e.amount<0);
 assert.equal(sum(costs),-6800000);
 b.base.changes=[{id:costs[0].id,date:"2031-03-01",skip:false}];
 const updated=plan(snapshot,b,"Conservative");
 assert.equal(sum(updated.events.filter(e=>e.amount<0)),-7480000);
 assert.equal(updated.events.find(m=>m.id===costs[0].id)?.date,"2031-03-01");
 assert.ok(!updated.errors.some(e=>e.includes("no longer matches")));
});
test("Reallocating a phase does not recreate a documented cost already removed from its original schedule",()=>{
 const b=defaults();
 b.base.allocations=[{...allocation,phase:"house",fixed:6000000}];
 const phases={...job,progressBasis:"advance" as const,actual:1000000,paid:1000000,
   progressOriginals:[{id:"work",amount:-6000000}],
   phasePlans:[{phase:"house",start:today,finish:"2031-01-31",revenue:10000000,direct:6000000,office:500000}]};
 const estimate={...receipt,source:"Progress plan",id:"work",date:"2031-01-31",kind:"Project cost",planPhase:"house",amount:-5000000};
 const result=plan({...d,jobs:[phases],moves:[estimate]},b,"Expected");
 assert.equal(result.events.find(e=>e.id==="work")?.amount,-5000000);
 assert.equal(result.jobs[0].phasePlans?.[0].direct,6000000);
});
