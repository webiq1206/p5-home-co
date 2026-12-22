import test from "node:test";
import assert from "node:assert/strict";
import { incomeFor } from "../app/admin/finance/cash-forecast/income.ts";
import {
  blank, day, defaults, plan, type Job, type Move, type Snapshot, type TrialJob,
} from "../app/admin/finance/cash-forecast/model.ts";

const today="2028-02-28", end="2028-03-02";
const snapshot:Snapshot={
  today,sync:"",connected:true,fresh:true,warnings:[],bank:200000,operating:200000,
  savings:0,undeposited:0,held:0,tax:0,reserve:0,cards:0,taxDue:0,burn:0,ar:0,
  ap:0,overdue:0,ytd:null,jobs:[],moves:[],pipeline:[],accounts:[],actuals:[],
};
const job:Job={
  id:1,name:"Sample build",status:"Active",stage:"Active",brand:"Sample",signed:true,
  start:"2028-01-01",finish:end,contract:100000,approved:0,pending:0,collected:90000,open:10000,
  unbilled:0,budget:80000,actual:20000,paid:20000,committed:0,remaining:60000,
  net:20000,gross:20000,earned:25000,held:65000,notes:[],
  incomePlan:{revenue:100000,cost:80000,office:12000},
};
function move(kind:string,amount:number,options:Partial<Move>={}):Move {
  return {id:kind,kind,amount,date:today,job:0,label:kind,source:"Registry",estimated:false,...options};
}
const trial:TrialJob={id:"1",name:"Optional build",start:today,finish:end,
  collect:"2028-03-15",revenue:20000,cost:13000,office:3000};

test("Only remaining earnings and costs are projected, independent of deposits and invoices",()=>{
  const b=defaults();
  const f=plan({...snapshot,jobs:[job],moves:[
    move("Invoice",10000,{source:"QuickBooks",job:1}),
    move("Owner pay",-12000),move("Payroll tax",-1200),
  ]},b,"Expected");
  const r=incomeFor(f,undefined,today,end,"Expected",b.rules);
  assert.deepEqual(r.jobs,[{key:"job:1",name:job.name,revenue:75000,cost:60000,office:9000,
    profit:15000,before:24000}]);
  assert.equal(r.other,0);
  assert.equal(r.expenses,13200);
  assert.equal(r.net,10800);
  assert.equal(r.incoming,10000);
  assert.equal(r.outgoing,73200);
  assert.equal(r.closing,136800);
  assert.deepEqual(r.issues,[]);
  const march=incomeFor(f,undefined,"2028-03-01",end,"Expected",b.rules);
  assert.equal(march.revenue,37500);
  assert.equal(march.net,12000);
  assert.equal(march.closing,r.closing);
});

test("A scenario job earns over work dates and the later collection only increases cash",()=>{
  const b=defaults(),s={...blank("Compare","case"),trialJobs:[trial]};
  const d={...snapshot,moves:[move("Owner pay",-2400)]};
  const f=plan(d,b,"Expected",s), base=plan(d,b,"Expected");
  const r=incomeFor(f,s,today,end,"Expected",b.rules);
  assert.deepEqual(r.jobs,[{key:"trial:1",name:trial.name,revenue:20000,cost:13000,office:3000,
    profit:7000,before:10000}]);
  assert.equal(r.expenses,2400);
  assert.equal(r.net,7600);
  assert.equal(r.outgoing,12400);
  assert.equal(r.incoming,0);
  assert.equal(r.closing,187600);
  assert.equal(incomeFor(base,undefined,today,end,"Expected",b.rules).net,-2400);
  const collected=incomeFor(f,s,trial.collect,trial.collect,"Expected",b.rules);
  assert.equal(collected.jobs.length,0);
  assert.equal(collected.net,0);
  assert.equal(collected.incoming,20000);
  assert.equal(collected.closing,207600);
});

test("Cash settlements and loan proceeds stay separate from incremental spending and income",()=>{
  const b=defaults();
  const moves=[
    move("Debt service",-800),move("Distribution",-55),move("Card payment",-400),move("Tax",-750),
    move("Payroll tax",-450,{source:"Reserve hold"}),move("Bill",-300,{source:"QuickBooks",job:1}),
    move("Client payment",9000),move("Financing",4000),move("Other income",1200),
    move("Advertising",-100),move("Advertising",-100),move("Advertising",-300,{id:"ad2"}),
    move("Materials",-500,{job:1,source:"Operating plan",included:true}),
    move("Equipment",-600,{job:1,source:"Operating plan",included:false}),
  ];
  const s=blank("More staff","case");
  s.entries=[{id:"staff",kind:"Contractor",label:"Extra labor",amount:-1100,date:today,job:1,
    repeat:"Once",end:"",included:false,estimated:false}];
  const f=plan({...snapshot,jobs:[job],moves},b,"Expected",s);
  const r=incomeFor(f,s,today,end,"Expected",b.rules);
  assert.equal(r.cashOnly.reduce((n,c)=>n+c.amount,0),2755);
  assert.deepEqual(r.categories,[{kind:"Contractor",amount:1100},{kind:"Equipment",amount:600},
    {kind:"Advertising",amount:400}]);
  assert.equal(r.other,1200);
  assert.equal(r.incoming,14200);
  assert.equal(r.expenses,2100);
  assert.equal(r.net,23100);
  assert.equal(r.outgoing,64855);
  assert.equal(r.closing,snapshot.bank+r.incoming-r.outgoing);
});

test("Mode applies once to estimated expenses and direct job costs, keeping office credit intact",()=>{
  const b=defaults(),s={...blank("Compare","case"),trialJobs:[trial]};
  for (const [mode,cost,expenses] of [["Expected",13000,2000],["Conservative",14000,2100],
    ["Optimistic",12500,1950]] as const) {
    const f=plan({...snapshot,moves:[move("Owner pay",-1000),move("Advertising",-1000,{estimated:true})]},b,mode,s);
    const r=incomeFor(f,s,today,end,mode,b.rules);
    assert.equal(r.cost,cost);
    assert.equal(r.office,3000);
    assert.equal(r.expenses,expenses);
    assert.equal(r.net,trial.revenue-cost+trial.office-expenses);
    assert.equal(r.outgoing,cost-trial.office+expenses);
  }
});

test("Daily and monthly slices sum to the whole period for uneven cents, losses and leap day",()=>{
  const b=defaults(),s={...blank("Compare","case"),trialJobs:[
    {...trial,revenue:10001,cost:23209,office:1209,finish:"2028-03-01"},
  ]};
  const f=plan({...snapshot,jobs:[job],moves:[move("Subscription",-51)]},b,"Expected",s);
  const total=incomeFor(f,s,today,end,"Expected",b.rules);
  assert.equal(total.jobs.length,2);
  assert.equal(total.jobs[1].profit,-13208);
  assert.equal(total.jobs[1].before,-11999);
  const daily=Array.from({length:4},(_,i)=>incomeFor(f,s,day(today,i),day(today,i),"Expected",b.rules));
  const feb=incomeFor(f,s,today,"2028-02-29","Expected",b.rules);
  const mar=incomeFor(f,s,"2028-03-01",end,"Expected",b.rules);
  for(const k of ["revenue","cost","office","profit","before","other","expenses","net","incoming","outgoing"] as const) {
    assert.equal(daily.reduce((n,d)=>n+d[k],0),total[k]);
    assert.equal(feb[k]+mar[k],total[k]);
  }
  assert.equal(daily[3].jobs.length,1);
  assert.equal(mar.closing,total.closing);
});

test("Exclusions and review items survive forecast selection without manufacturing work dates",()=>{
  const b=defaults(),s=blank("Compare","case");
  s.cancel=[1];
  const jobs:Job[]=[
    job,{...job,id:2,name:"No dates",finish:""},
    {...job,id:3,name:"Over ceiling",incomePlan:null,incomeIssue:"Confirm the fixed price cap."},
    {...job,id:4,name:"Missing budget",incomePlan:null,incomeIssue:"Complete the cost budget."},
    {...job,id:5,name:"Inconsistent",incomePlan:{revenue:100000,cost:10000,office:10001}},
    {...job,id:6,name:"Future",start:day(end,1),finish:day(end,2)},
    {...job,id:7,name:"Finished",earned:100000},
    {...job,id:8,name:"Conditional",stage:"Potential"},
    {...job,id:9,name:"Draw review",capped:50},
  ];
  const f=plan({...snapshot,jobs,moves:[move("Client payment",500,{date:""})]},b,"Expected",s);
  const r=incomeFor(f,s,today,end,"Expected",b.rules);
  assert.deepEqual(r.jobs.map(j=>j.name),["Draw review"]);
  for (const message of ["work dates","fixed price cap","cost budget","Inconsistent","exceed","undated","payroll"])
    assert.ok(r.issues.some(i=>i.includes(message)),message);
  for(const [from,through] of [[end,today],["2028-02-30",end],[day(today,-1),end],[today,day(f.end,1)]])
    assert.throws(()=>incomeFor(f,s,from,through,"Expected",b.rules),RangeError);
});
