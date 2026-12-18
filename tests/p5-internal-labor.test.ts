import {test} from "node:test";
import assert from "node:assert/strict";
import {ownership, laborLine, laborTotals, validSplit} from "../app/lib/finance/p5-labor.ts";
import {defaults,plan,sum,type Snapshot,type Job,type Move} from "../app/admin/finance/cash-forecast/model.ts";
import {budgetSeeds} from "../app/lib/finance/project-registry.ts";
const base={title:"Project accounting",tagged:false,vendor:false,budget:1500,remaining:1500,committed:0,time:0,saved:null};
test("P5 services use cost, not price. A random SKU does not own the line",()=>{
  for(const title of ["Project management","Administration","Project admin","Project accounting","Div 01 | Construction management"]){
    const work=laborLine({...base,title});
    assert.equal(work.amount,1500);assert.equal(work.covered,1500);
  }
  const rows=budgetSeeds({lines:[{id:"x",sku:"m-4",title:"Floor tile"},{id:"y",sku:"01-31-04",title:"Office hours",cost:100,price:300}]},null);
  assert.equal(rows[0].internal,false);assert.equal(rows[1].internal,true);
  assert.equal(rows[1].costCode,"01-31-04");
  assert.equal(ownership("Project administration",null,false,true).internal,false);
  assert.equal(ownership("Subcontracted accounting","01-31-05").internal,false);
  assert.equal(ownership("General conditions").internal,false);
});
test("mixed lines require an explicit split, and the job salary total is inclusive",()=>{
  const mixed={...base,title:"Construction management and permit fees"};
  assert.equal(laborLine(mixed).amount,0);assert.ok(laborLine(mixed).review);
  const pm=laborLine({...mixed,saved:{amount:900,covered:900},time:250,remaining:1200});
  const field=laborLine({...base,title:"Trim",tagged:true,remaining:900,committed:250});
  const t=laborTotals([pm,field],900);
  assert.equal(t.salary,900);assert.equal(t.amount,2400);assert.equal(t.salaryOpen,650);
  assert.equal(field.open,650);assert.equal(t.review,1);assert.equal(field.covered,0);
  assert.equal(laborLine({...base,saved:{amount:0,covered:0}}).amount,0);
  for(const [amount,covered] of [[-1,0],[200,-1],[100,101],[1600,0],[NaN,0]]){
    assert.ok(!validSplit({amount,covered},1500));
    assert.ok(laborLine({...base,saved:{amount,covered}}).invalid);
  }
});
const job:Job={id:1,name:"Sample",brand:"X",stage:"Active",status:"Active",signed:true,contract:50000,approved:0,pending:0,
  collected:0,open:0,unbilled:0,budget:30000,actual:0,paid:0,committed:0,remaining:30000,salaryRemaining:10000,laborRemaining:15000,
  net:null,gross:20000,earned:0,held:0,start:"",finish:"",notes:[]};
const pay:Move={id:"pay",amount:-12000,job:0,label:"Pay",source:"QuickBooks",included:true,date:"2026-05-15",kind:"Owner pay",estimated:false};
const snapshot:Snapshot={today:"2026-05-01",sync:"",fresh:true,connected:true,warnings:[],bank:0,operating:0,savings:0,
  undeposited:0,held:0,tax:0,reserve:0,cards:0,taxDue:0,burn:0,ar:0,ap:0,overdue:0,ytd:null,
  jobs:[job],moves:[],accounts:[],pipeline:[],actuals:[]};
test("cash pays P5 once and never spends the same payroll pool twice",()=>{
  const forecast=(jobs:Job[],moves:Move[])=>plan({...snapshot,jobs,moves},defaults(),"Expected").events;
  const costs=(events:Move[])=>-sum(events.filter(e=>e.job>0&&e.amount<0));
  assert.equal(costs(forecast([job],[])),30000);
  assert.equal(costs(forecast([job],[pay])),20000);
  assert.equal(costs(forecast([job,{...job,id:2}],[pay])),48000);
  assert.equal(costs(forecast([job],[{...pay,date:"2027-01-01"}])),30000);
  const mixed:Move={...pay,id:"mix",kind:"Project cost",job:1,amount:-20000,source:"Job budget",salaryRemaining:10000,laborRemaining:10000};
  const vendor:Move={...pay,id:"bill",job:1,kind:"Bill",included:false,amount:-4000};
  const scheduled=forecast([job],[pay,mixed,vendor]);
  assert.equal(costs(scheduled),24000);
  assert.equal(scheduled.find(e=>e.id==="mix")?.amount,-10000);
  assert.equal(scheduled.find(e=>e.id==="bill")?.amount,-4000);
  assert.equal(costs(forecast([{...job,committed:27000}],[pay])),27000);
});
test("weekly payroll includes salary once, even with a real bill and a skipped payday",()=>{
  const b=defaults();
  b.budget={start:snapshot.today,payday:"2026-05-05",advertising:snapshot.today,annual:520000,monthly:[]};
  const one={...job,finish:"2026-05-10"};
  const run=()=>plan({...snapshot,jobs:[one]},b,"Expected").events.filter(e=>e.date<=one.finish);
  assert.equal(-sum(run()),30000);
  assert.equal(-sum(run().filter(e=>e.kind==="Job labor")),5000);
  b.base.changes.push({id:"payday:2026-05-05",skip:true,date:""});
  assert.equal(-sum(run()),30000);
  assert.equal(-sum(run().filter(e=>e.kind==="Job labor")),15000);
});
