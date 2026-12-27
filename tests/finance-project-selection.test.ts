import {paymentPreview,paymentRows} from "../app/admin/finance/cash-forecast/payment-changes.ts";
import {test} from "node:test";
import assert from "node:assert/strict";
import {phaseKey,projectKey,projectView,switchProject,type ProjectChoices} from "../app/admin/finance/cash-forecast/project-selection.ts";
import {blank,defaults,plan,type Job,type Snapshot,type Move} from "../app/admin/finance/cash-forecast/model.ts";
import {incomeFor} from "../app/admin/finance/cash-forecast/income.ts";
import {committedView} from "../app/admin/finance/cash-forecast/cfo.ts";
import {progressSnapshot,type ProgressPlan} from "../app/admin/finance/cash-forecast/progress-plan.ts";

const today="2031-01-01",finish="2031-07-15";
const opening:Snapshot={
  today,bank:200000,operating:200000,savings:0,undeposited:0,held:0,tax:0,reserve:0,cards:0,taxDue:0,
  burn:0,ar:0,ap:0,overdue:0,ytd:null,sync:today,connected:true,fresh:true,warnings:[],
  jobs:[],moves:[],actuals:[],pipeline:[],accounts:[{name:"Example",balance:200000}]
};
const job=(id:number,other:Partial<Job>={}):Job=>({
  id,name:"Sample "+id,brand:"Sample",status:"Active",signed:true,start:today,finish,
  contract:6000,approved:0,pending:0,collected:0,open:0,unbilled:6000,budget:0,actual:0,paid:0,
  committed:0,remaining:0,net:null,gross:null,earned:0,held:0,notes:[],...other
});
const move=(id:string,job:number,amount:number,other:Partial<Move>={}):Move=>({
  id,label:id,date:"2031-05-12",job,amount,source:amount>0?"Milestone":"Registry",estimated:true,
  kind:amount>0?"Client payment":"Materials",...other
});
const input:ProgressPlan={asOf:today,jobs:[{
  key:"sample",mode:"advance",invoice:"",contract:6000,received:6000,budget:55000,spent:0,held:6000,
  guide:{terms:"",notes:[],agreement:"",labor:[["planning",1000],["garage",1000],["house",1000],["change",1000]],
    statements:[["2031-01-04",2000,1000,1000]]},
  holds:[["2031-01-04",-4000,"Statement"],["2031-02-01",-2000,"Construction credit"]],
  draws:[["2031-02-01","Garage",11000,13000,"garage","Draw!1",""],["2031-03-01","Build",40000,40000,"house","Draw!2",""],
    [finish,"Extra",15000,15000,"change","Draw!3",""]],
  costs:[["2031-01-04","Plans",2000,"planning","Work!1"],["2031-02-12","Garage trade",9000,"garage","Work!2"],
    ["2031-03-12","Trade",30000,"house","Work!3"],["2031-04-01","Extra cost",10000,"change","Work!4"]]
}]};
const raw=progressSnapshot({...opening,jobs:[job(8,{registryKey:"sample",pending:15000,collected:6000,unbilled:0,
  budget:55000,remaining:55000,held:6000,advanceBalance:6000})]},input);

test("independent phases preserve each deposit, credit, trade payment and income exactly once",()=>{
 const book=defaults(),before=structuredClone(raw);
 assert.deepEqual(projectView(raw,book).d,committedView(raw));
 for(const garage of [false,true])for(const house of [false,true])for(const change of [false,true]){
   const chosen={[phaseKey(8,"garage")]:garage,[phaseKey(8,"house")]:house,[phaseKey(8,"change")]:change};
   const s=projectView(raw,book,chosen);
   assert.equal(s.proposals,Number(garage)+Number(house)+Number(change));
   assert.equal(s.active,garage||house||change);
   const f=plan(s.d,book,"Expected");
   assert.equal(f.cash,opening.bank-2000+(garage?2000:0)+(house?10000:0)+(change?5000:0));
   const income=incomeFor(f,undefined,f.start,f.end,"Expected",book.rules);
   assert.equal(income.revenue,4000+(garage?13000:0)+(house?40000:0)+(change?15000:0));
   assert.ok(!income.issues.some(s=>s.includes("which work is still scheduled")));
   assert.equal(s.d.jobs[0].plannedReserve?.entries.length,garage?2:1);
   if(s.active)assert.equal(f.safe,0);
 }
 assert.deepEqual(raw,before);
});

test("switching one job off keeps posted and binding amounts, hides its affected preview entries, and is reversible",()=>{
 const book=defaults(),trial=blank("Trial","trial");
 trial.entries=[{id:"manual",job:1,amount:305,label:"More work",kind:"Client payment",repeat:"Once",date:finish,end:"",estimated:true,included:false}];
 const data={...opening,jobs:[job(1),job(2)],moves:[
   move("draw",1,6000),move("cost",1,-1000),move("confirmed",1,-500,{committed:true}),
   move("bill",1,-700,{source:"QuickBooks",kind:"Bill"}),move("sent",1,-100,{source:"Issued payment",issuedOn:today}),
   move("invoice",1,200,{source:"QuickBooks",kind:"Invoice"}),move("other",2,6000)
 ]};
 const before=structuredClone({book,trial,data}),initial=projectView(data,book,{},trial);
 const off=projectView(data,book,switchProject(initial,projectKey(1)),trial);
 const f=plan(off.d,book,"Expected",trial);
 assert.deepEqual(f.events.map(m=>m.id).sort(),["bill","confirmed","invoice","other","sent"]);
 assert.deepEqual([...f.selected],[2]);
 assert.equal(off.count,1);
 assert.ok(off.notes.includes("Excluded · Sample 1"));
 const again=projectView(data,book,switchProject(off,projectKey(1)),trial);
 assert.deepEqual(again,initial);
 assert.deepEqual({book,trial,data},before);
});

test("proposal selection can override a saved case locally and never reactivates closed work",()=>{
 const book=defaults(),trial=blank("Case","t");
 trial.cancel=[1];
 const data={...opening,jobs:[job(1),job(2,{stage:"Potential"}),job(3,{stage:"Completed"}),job(4,{stage:"Cancelled"})],
  moves:[move("one",1,3000),move("two",2,2000),move("three",3,1000),move("four",4,6000)]};
 const prior=structuredClone(trial);
 const choices:ProjectChoices=Object.fromEntries(data.jobs.map(j=>[projectKey(j.id),true]));
 const s=projectView(data,book,choices,trial);
 assert.equal(s.count,2);assert.equal(s.closed.length,2);assert.equal(s.proposals,1);
 const f=plan(s.d,book,"Expected",trial);
 assert.equal(f.cash,opening.bank+5000);
 assert.equal(f.jobs[1].signed,false);
 assert.deepEqual([...f.selected],[1,2]);
 assert.deepEqual(trial,prior);
 assert.equal(plan(projectView(data,book,{},trial).d,book,"Expected",trial).cash,opening.bank);
});

test("an unscheduled proposal can be selected but never generates imaginary payments",()=>{
 const book=defaults(),trial=blank("Test","test");
 const data={...opening,jobs:[job(5,{stage:"Potential",contract:0,offer:30000,unbilled:0,remaining:25000,start:"",finish:""})]};
 for(const scenario of [undefined,trial]){
   const s=projectView(data,book,{[projectKey(5)]:true},scenario);
   const f=plan(s.d,book,"Expected",scenario);
   assert.equal(f.events.length,0);
   assert.equal(f.cash,opening.bank);
   assert.ok(f.issues.some(i=>i.title==="No scenario receipts"));
   assert.ok(f.errors.some(s=>s.includes("Add dates")));
 }
});

test("turning off one part of a proposal suppresses both halves of its split receipt",()=>{
 const book=defaults(),trial=blank("Trial","trial");
 const stage=raw.moves.find(m=>m.progress?.phase==="house")!;
 trial.changes=[{id:stage.id,date:"2031-02-07",amount:32000,skip:false}];
 trial.entries=[{id:"part",job:8,label:"Part",kind:"Client payment",amount:8000,date:"2031-03-01",repeat:"Once",end:"",included:false,estimated:true}];
 const on={[phaseKey(8,"garage")]:true};
 const f=plan(projectView(raw,book,on,trial).d,book,"Expected",trial);
 assert.equal(f.events.some(m=>m.id==="part"||m.id===stage.id),false);
 assert.equal(f.cash,opening.bank);
 const full=plan(projectView(raw,book,{...on,[phaseKey(8,"house")]:true},trial).d,book,"Expected",trial);
 assert.equal(full.cash,f.cash+10000);
 assert.equal(full.events.find(e=>e.id==="part")?.splitOf,stage.id);
});

test("a new deposit and cost follow the proposal through reset, off and back on",()=>{
 const book=defaults(),key=projectKey(6);
 const data={...opening,jobs:[job(6,{stage:"Potential",contract:0,unbilled:0,offer:50000})]};
 const initial=projectView(data,book);
 const active=projectView(data,book,switchProject(initial,key));
 const {next}=paymentPreview(active.d,book,undefined,{id:"draft",edits:[],added:[
   {id:"client",label:"New deposit",job:6,dollars:"450",kind:"Client payment",date:today,repeat:"Once",end:""},
   {id:"cost",label:"New cost",job:6,dollars:"110",kind:"Project cost",date:finish,repeat:"Once",end:""},
   {id:"office",label:"Office",job:0,dollars:"37",kind:"Other expense",date:today,repeat:"Once",end:""}
 ]});
 const on=projectView(data,book,active.choices,next);
 assert.equal(plan(on.d,book,"Expected",next).cash,opening.bank+30300);
 for(const choices of [switchProject(on,key),{}, {[key]:false}]){
   const off=projectView(data,book,choices,next);
   const f=plan(off.d,book,"Expected",next);
   assert.deepEqual(f.events.map(m=>m.id),["office"]);
   assert.equal(f.cash,opening.bank-3700);
   assert.equal(paymentRows(f,book,next).some(r=>r.m.job===6),false);
   const again=projectView(data,book,switchProject(off,key),next);
   assert.equal(plan(again.d,book,"Expected",next).cash,opening.bank+30300);
 }
});
