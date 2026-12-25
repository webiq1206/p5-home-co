import test from "node:test";
import assert from "node:assert/strict";
import {incomeFor} from "../app/admin/finance/cash-forecast/income.ts";
import {defaults,plan,type Job,type Snapshot} from "../app/admin/finance/cash-forecast/model.ts";
import {progressSnapshot,type ProgressPlan} from "../app/admin/finance/cash-forecast/progress-plan.ts";

const today="2031-01-01",end="2031-04-30",b=defaults();
const job:Job={id:1,registryKey:"sample",name:"Example",brand:"Test",status:"Active",signed:true,
  start:"",finish:"",contract:20000,collected:20000,approved:0,pending:0,unbilled:0,open:0,
  budget:0,actual:0,paid:0,committed:0,remaining:0,net:null,gross:null,earned:0,held:20000,advanceBalance:20000,notes:[]};
const snapshot:Snapshot={today,sync:"",connected:true,fresh:true,warnings:[],bank:50000,operating:50000,
  savings:0,undeposited:0,held:20000,tax:0,reserve:0,cards:0,taxDue:0,burn:0,ar:0,ap:0,overdue:0,ytd:null,
  jobs:[job],moves:[{id:"pay",kind:"Owner pay",date:"2031-01-10",source:"Registry",job:0,
    label:"Team",amount:-6400,estimated:false}],pipeline:[],accounts:[],actuals:[]};
const planning:ProgressPlan["jobs"][number]={
  key:"sample",mode:"advance",invoice:"",contract:20000,received:20000,budget:76200,spent:0,held:20000,
  guide:{terms:"",notes:[],agreement:"",labor:[["planning",1200],["garage",5000]],
    statements:[["2031-01-31",5000,1000,500],["2031-02-28",5000,1000,700]]},
  draws:[["2031-03-01","Build starts",43200,50000,"garage","G!1",""],["2031-04-30","Finish",40000,40000,"garage","G!2",""]],
  costs:[["2031-01-10","Design",10000,"planning","P!1"],["2031-03-10","Trade",60000,"garage","G!3"]],
  holds:[]};
function calculate(d:Snapshot){
  const f=plan(d,b,"Expected");
  return (from=today,through=end)=>incomeFor(f,undefined,from,through,"Expected",b.rules);
}
test("A funded planning statement earns its fee and labor once, with no construction or new deposit",()=>{
  const d=progressSnapshot(snapshot,{asOf:today,jobs:[planning]});
  d.jobs[0].constructionExcluded=true;
  d.moves=d.moves.filter(m=>m.progress?.phase!=="garage"&&m.planPhase!=="garage");
  const r=calculate(d)();
  assert.deepEqual([r.revenue,r.profit,r.office,r.before,r.expenses,r.net],[13200,2000,1200,3200,6400,-3200]);
  assert.equal(r.incoming,0);
  assert.equal(r.outgoing,16400);
  assert.equal(r.earningsComplete,false);
});
test("Unsigned builds use gross phase prices once while cash deducts prior credit. Monthly slices tie.",()=>{
  const d=progressSnapshot(snapshot,{asOf:today,jobs:[planning]});
  const calc=calculate(d),r=calc();
  assert.deepEqual([r.incoming,r.revenue,r.profit,r.office,r.before,r.net],[83200,103200,27000,6200,33200,26800]);
  assert.equal(r.provisionalLabor,6200);
  assert.equal(r.jobs.length,2);
  const pieces=[calc(today,"2031-02-28"),calc("2031-03-01","2031-03-31"),calc("2031-04-01",end)];
  for(const k of ["revenue","profit","office","before","incoming","outgoing","net"] as const)
    assert.equal(pieces.reduce((n,x)=>n+x[k],0),r[k]);
  assert.deepEqual([pieces[0].incoming,pieces[0].profit,pieces[0].office],[0,2000,1200]);
  const moved=plan(d,{...b,base:{...b.base,changes:[{id:"stage:1:1",date:"2031-04-15",skip:false}]}},"Expected");
  const test=incomeFor(moved,undefined,"2031-03-01","2031-03-31","Expected",b.rules);
  assert.equal(test.before,pieces[1].before);
  assert.equal(test.incoming,0);
});
test("A changed advance blocks unverified statements without dropping dated cash",()=>{
  const r=calculate(progressSnapshot({...snapshot,jobs:[{...job,advanceBalance:10000}]},{asOf:today,jobs:[planning]}))();
  assert.equal(r.missingEarnings.length,1);
  assert.equal(r.revenue,90000);
  assert.equal(r.incoming,83200);
  assert.equal(r.earningsComplete,false);
});
test("Draft office hours split the lender contribution without releasing trade cash or raising profit plus labor",()=>{
  const loan:ProgressPlan["jobs"][number]={key:"sample",mode:"bank",invoice:"",contract:100000,received:0,budget:80000,
    spent:0,held:0,draws:[["2031-02-01","Draw",100000,100000,"lender","L!1",""]],
    costs:[["2031-02-10","Trade",80000,"lender","L!2"]],holds:[]};
  const build={...job,contract:100000,collected:0,unbilled:100000,held:0,budget:80000};
  const officePlan={management:1,admin:0,accounting:0,rate:5000,total:5000,included:0,draft:true,basis:"Review"};
  const result=(j:Job)=>calculate(progressSnapshot({...snapshot,jobs:[j]},{asOf:today,jobs:[loan]}))();
  const initial=result(build),draft=result({...build,officePlan});
  assert.deepEqual(initial.unsplitKeys,["job:1"]);
  assert.deepEqual(draft.unsplitKeys,[]);
  assert.deepEqual([draft.profit,draft.office,draft.before],[15000,5000,20000]);
  assert.equal(initial.before,draft.before);
  assert.equal(initial.outgoing,draft.outgoing);
  assert.equal(draft.outgoing,86400);
  assert.equal(draft.earningsComplete,false);
});
