import test from "node:test";
import assert from "node:assert/strict";
import {incomeFor} from "../app/admin/finance/cash-forecast/income.ts";
import {analyzeDecision} from "../app/admin/finance/cash-forecast/advisor.ts";
import {blank,defaults,plan,type Job,type Move,type Snapshot} from "../app/admin/finance/cash-forecast/model.ts";

const today="2031-03-20", end="2031-04-18", b=defaults();
const job:Job={id:1,name:"Test build",status:"Active",stage:"Active",signed:true,brand:"Test",
  start:"",finish:"",contract:100000,approved:0,pending:0,collected:30000,open:5000,unbilled:65000,
  budget:0,actual:0,paid:0,committed:0,remaining:0,net:null,gross:null,earned:0,held:0,notes:[],incomePlan:null};
const snapshot:Snapshot={today,sync:"",connected:true,fresh:true,warnings:[],bank:50000,operating:50000,
  savings:0,undeposited:0,held:0,tax:0,reserve:0,cards:0,taxDue:0,burn:0,ar:0,ap:0,overdue:0,ytd:null,
  jobs:[job],moves:[],pipeline:[],accounts:[],actuals:[]};
const receipt=(id:string,date:string,amount:number,fields:Partial<Move>={}):Move=>({
  id,label:id,date,amount,kind:"Client payment",source:"Milestone",estimated:true,job:1,...fields});
const invoice=receipt("invoice",today,5000,{source:"QuickBooks",kind:"Invoice",estimated:false});

test("An invoice and progress draws show cash by job and month when work dates and job budget are unknown",()=>{
  const draw=receipt("progress",end,32001);
  const f=plan({...snapshot,moves:[invoice,invoice,draw,receipt("lender","2031-03-28",400,{kind:"Lender draw",source:"Registry"})]},b,"Expected");
  const r=incomeFor(f,undefined,today,end,"Expected",b.rules);
  assert.equal(r.earningsComplete,false);
  assert.deepEqual(r.missingEarnings,[job.name]);
  assert.equal(r.jobs.length,0);
  assert.equal(r.projectCash,37401);
  assert.equal(r.incoming,r.projectCash);
  assert.equal(r.receiptsByJob.length,1);
  assert.equal(r.receiptsByJob[0].amount,r.projectCash);
  assert.equal(r.receiptsByJob[0].count,3);
  assert.equal(r.revenue,0);
  const march=incomeFor(f,undefined,today,"2031-03-31","Expected",b.rules);
  const april=incomeFor(f,undefined,"2031-04-01",end,"Expected",b.rules);
  assert.equal(march.projectCash,5400);
  assert.equal(april.projectCash,32001);
  assert.equal(march.projectCash+april.projectCash,r.projectCash);
});

test("Unlinked cash, loans and other income stay separate from progress draws and excluded money",()=>{
  const f=plan({...snapshot,moves:[
    invoice,receipt("unlinked",today,301,{job:0,kind:"Invoice",source:"QuickBooks"}),
    receipt("loan",today,9001,{job:0,kind:"Financing",source:"Registry"}),
    receipt("other",today,207,{job:0,kind:"Other income",source:"Registry"}),
    receipt("unknown","",200),receipt("late","2031-02-01",900),receipt("over",end,100001)
  ]},b,"Expected");
  const r=incomeFor(f,undefined,today,end,"Expected",b.rules);
  assert.equal(r.projectCash,5000);
  assert.equal(r.unassignedCash,301);
  assert.equal(r.clientCash,5301);
  assert.equal(r.otherCash,9208);
  assert.equal(r.other,207);
  assert.equal(r.projectCash+r.unassignedCash+r.otherCash,r.incoming);
  assert.equal(r.closing,snapshot.bank+r.incoming-r.outgoing);
  assert.deepEqual(r.excludedReceipts.map(x=>x.label).sort(),["late","over","unknown"]);
  assert.ok(r.issues.some(issue=>issue.includes("no job linked")));
});

test("Missing earnings keep the company total incomplete while valid jobs retain identifiable subtotals",()=>{
  const second={...job,id:2,start:today,finish:end,incomePlan:{revenue:70001,cost:62001,office:0}};
  const f=plan({...snapshot,jobs:[job,second],moves:[invoice,receipt("otherJob",today,320,{job:2})]},b,"Expected");
  const r=incomeFor(f,undefined,today,end,"Expected",b.rules);
  assert.equal(r.earningsComplete,false);
  assert.equal(r.profit,8000);
  assert.equal(r.jobs.length,1);
  assert.equal(r.receiptsByJob.length,2);
  assert.equal(r.projectCash,5320);
});

test("What-if collections stay linked after a timing change and never create a second sale",()=>{
  const s=blank("Trial","trial");
  s.trialJobs=[{id:"1",name:"Test job",start:today,finish:"2031-03-31",collect:end,
    revenue:705,cost:605,office:0}];
  s.changes=[{id:invoice.id,date:end,skip:false}];
  const f=plan({...snapshot,moves:[invoice]},b,"Expected",s);
  const march=incomeFor(f,s,today,"2031-03-31","Expected",b.rules);
  const april=incomeFor(f,s,"2031-04-01",end,"Expected",b.rules);
  assert.equal(march.projectCash,0);
  assert.equal(march.revenue,705);
  assert.equal(april.revenue,0);
  assert.equal(april.projectCash,5705);
  assert.equal(april.unassignedCash,0);
  assert.deepEqual(april.receiptsByJob.map(j=>j.key).sort(),["job:1","trial:1"]);
  assert.ok(april.receipts.every(m=>m.date===end));
});

test("A conditional draw can change cash while the total earnings estimate remains unavailable",()=>{
  const d={...snapshot,jobs:[{...job,start:today,finish:end,incomePlan:{revenue:5000,cost:4050,office:0}}],moves:[invoice]};
  const f=plan(d,b,"Expected");
  for (const flags of [{incompleteReceipts:true},{conditionalReceipts:5000}]){
    const review={...f,...flags};
    const r=incomeFor(review,undefined,today,end,"Expected",b.rules);
    assert.equal(r.projectCash,5000);
    assert.equal(r.earningsComplete,false);
    assert.equal(r.closing,f.days.find(x=>x.date===end)?.cash);
  }
});

test("Progress payments count only what reaches our bank after advances and direct lender payments",()=>{
  const lender=receipt("stage:1:1",today,1500,{source:"Progress plan",projection:"Estimated timing",
    progress:{phase:"lender",gross:2200,direct:700,credit:0,condition:"Inspection",ref:"Sample!1"}});
  const progress=receipt("stage:1:2",end,1080,{source:"Progress plan",projection:"Expected",
    progress:{phase:"base",gross:1830,direct:0,credit:750,condition:"Completion",ref:"Sample!2"}});
  const f=plan({...snapshot,moves:[lender,progress]},b,"Expected");
  const r=incomeFor(f,undefined,today,end,"Expected",b.rules);
  assert.equal(r.clientCash,2580);
  assert.equal(r.receipts[0].status,"Estimated timing");
  assert.equal(r.receiptsByJob[0].amount,2580);
  assert.equal(r.incoming,2580);
  assert.equal(f.conditionalReceipts,1500);
  assert.equal(r.earningsComplete,false);
});

test("No unsupported sales target or profit advice if job estimates are missing",()=>{
  const book=defaults();
  book.rules.gross=25;
  const advice=analyzeDecision({...snapshot,moves:[invoice]},book,undefined,{kind:"profit",amount:1000});
  assert.equal(advice.provisional,true);
  assert.equal(advice.targets.safeSpend,null);
  assert.equal(advice.targets.additionalSales,null);
  assert.equal(advice.targets.breakEven,null);
  assert.ok(advice.calculations.some(x=>x.includes("scheduled job payments")));
  assert.ok(advice.calculations.every(x=>!x.includes("we expect sales of")&&!x.includes("projected operating loss")));
});
