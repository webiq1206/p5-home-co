import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {test} from "node:test";
import {projectBooks,type SalesDoc} from "../app/lib/finance/project-books.ts";
import {committedView,decisions} from "../app/admin/finance/cash-forecast/cfo.ts";
import {constructionInput,forecastConstructionInput,constructionSchedule,type ConstructionInput} from "../app/admin/finance/cash-forecast/construction-budget.ts";
import {incomeFor} from "../app/admin/finance/cash-forecast/income.ts";
import {blank,defaults,plan,type Job,type Snapshot,type Move} from "../app/admin/finance/cash-forecast/model.ts";
import {progressSnapshot,type ProgressPlan} from "../app/admin/finance/cash-forecast/progress-plan.ts";
import {phaseKey,projectView,switchProject} from "../app/admin/finance/cash-forecast/project-selection.ts";

const digest=(...fields:unknown[])=>createHash("sha256").update(JSON.stringify(fields)).digest("hex");
const identity=["example","309","27","Q2"];
const reference={job:digest("example"),document:digest(...identity,"1","4"),original:digest(...identity,60000,"1","4")};
const cap:SalesDoc={txn_type:"Estimate",qbo_id:"26",doc_number:"Q1",total:"60",balance:null,
 raw:{ProjectRef:{value:"309"},TxnStatus:"Accepted",Line:[{Id:"1",Amount:60}]}};
function quote(price=600,cost?:number):SalesDoc{
 return {...cap,qbo_id:"27",doc_number:"Q2",total:String(price),raw:{
   ProjectRef:{value:"309"},TxnStatus:"Pending",TotalCostAmount:cost,
   Line:[{Id:"1",Amount:price,SalesItemLineDetail:{Qty:1,ItemRef:{value:"4"}}},{DetailType:"SubTotalLineDetail",Amount:price}]
 }};
}
function books(doc=quote()){
 return {...projectBooks([cap,doc],[],[]),connected:true,stale:false,currentLink:true,project:"309",budgetId:""};
}
function evidence(price=600){
 return {linked:true,estimates:[{id:"26",number:"Q1",amount:"60",status:"Accepted"},
   {id:"27",number:"Q2",amount:String(price),status:"Pending"}],
   changes:[{qboEstimateId:"27",status:"pending" as const,price,cost:0}]};
}
const get=(b=books(),e:Parameters<typeof constructionInput>[2]=evidence())=>constructionInput("example",b,e,reference);
const guide=get()!;
const today="2031-01-01";
const schedule:ProgressPlan={asOf:today,jobs:[{
 key:"example",mode:"advance",invoice:"",contract:6000,received:6000,budget:44000,spent:0,held:6000,
 guide:{terms:"",notes:[],agreement:"",labor:[["planning",1000],["garage",1000],["house",1000]],
   statements:[["2031-01-04",2000,1000,1000]]},
 holds:[["2031-01-04",-4000,"Statement"],["2031-02-01",-2000,"Construction credit"]],
 draws:[["2031-02-01","Garage",11000,13000,"garage","Draw!1",""],["2031-03-01","Build",40000,40000,"house","Draw!2",""]],
 costs:[["2031-01-04","Plans",2000,"planning","Work!1"],["2031-02-12","Garage trade",6000,"garage","Work!2"],
   ["2031-02-25","Garage finish",3000,"garage","Work!3"],["2031-03-12","Trade",30000,"house","Work!4"]],
 lines:[["03",13000,9000,0,[1,2],"",""],["05",40000,30000,0,[3],"",""]]
}]};
const job:Job={id:8,registryKey:"example",name:"Example",brand:"Sample",status:"Active",signed:true,
 start:today,finish:"2031-07-15",contract:6000,approved:0,pending:60000,collected:6000,open:0,unbilled:0,
 budget:3000,actual:0,paid:0,committed:0,remaining:3000,net:null,gross:null,earned:0,held:6000,advanceBalance:6000,notes:[],
 estimates:[{url:"",number:"Q1",amount:6000,status:"Accepted"},{url:"",number:"Q2",amount:60000,status:"Pending"}],
 costLines:[{division:"03",price:13000,budget:9000,actual:0,committed:0,complete:false},
   {division:"05",price:40000,budget:30000,actual:0,committed:0,complete:false}]};
function snapshot(basis:ConstructionInput|null=guide,other:Partial<Job>={},moves:Move[]=[],source=schedule){
 const input:Snapshot={today,bank:200000,operating:200000,savings:0,undeposited:0,held:0,tax:0,reserve:0,cards:0,taxDue:0,
   burn:0,ar:0,ap:0,overdue:0,ytd:null,sync:today,connected:true,fresh:true,warnings:[],
   jobs:[{...job,...other}],moves,actuals:[],pipeline:[],accounts:[{name:"Example",balance:200000}]};
 return progressSnapshot(input,source,[],new Map([[job.id,basis]]));
}

test("one pending registry change mirrors the quote, never a second contract or a second cost",()=>{
 assert.deepEqual(guide,{number:"Q2",price:60000,cost:48000,labor:6000,linkedPending:60000,source:"guide"});
 assert.equal(get(books(),{...evidence(),changes:[]})?.linkedPending,0);
 const linked=evidence().changes[0];
 for(const changes of [[linked,linked],[{...linked,price:777}],[{...linked,cost:99}],
   [{...linked,status:"approved" as const}],[{...linked,status:"rejected" as const}]]){
   assert.equal(get(books(),{...evidence(),changes}),null);
 }
 assert.equal(constructionInput("other",books(),evidence(),reference),undefined);
 for(const change of [{currentLink:false},{project:"310"},{stale:true},{budgetId:"other"},{connected:false}]){
   assert.equal(get({...books(),...change}),null);
 }
 assert.equal(get(books(),{...evidence(),linked:false}),null);
 assert.equal(get(books(),{...evidence(),estimates:[]}),null);
 assert.equal(get(books(),evidence(601)),null);
 assert.equal(get(books(quote(601)),evidence(601)),null);
 const refreshed=get(books(quote(601,470.91)),evidence(601));
 assert.deepEqual(refreshed,{number:"Q2",price:60100,cost:47091,labor:6010,linkedPending:60100,source:"qbo"});
 const changed=quote(601,470.91);
 changed.raw.Line![0].SalesItemLineDetail!.ItemRef!.value="another";
 assert.equal(get(books(changed),evidence(601)),null);
});

const saved={active:true,lastComplete:"2030-12-31T19:00:00.000Z",contract:6000};
const proposal=(b:ReturnType<typeof books>,e:Parameters<typeof constructionInput>[2]=evidence(),
 proof:Parameters<typeof forecastConstructionInput>[3]=saved)=>forecastConstructionInput("example",b,e,proof,reference);

test("an interrupted or stale check preserves both planned phases and their cost, credit and cap, without certifying them",()=>{
 const source=structuredClone(schedule);
 source.jobs[0].draws[1][2]=source.jobs[0].draws[1][3]=46000;
 const fresh=snapshot(guide,{},[],source),b=defaults();
 for(const [currentLink,stale] of [[false,false],[false,true],[true,true]]){
   const docs={...books(),currentLink,stale};
   const original=structuredClone(docs);
   assert.equal(get(docs),null);
   const provisional=proposal(docs)!;
   assert.deepEqual(provisional,{...guide,provisionalAsOf:saved.lastComplete});
   const raw=snapshot(provisional,{},[],source);
   assert.equal(raw.jobs[0].constructionPlan?.provisionalAsOf,saved.lastComplete);
   assert.ok(raw.integrityChecks?.some(s=>s.includes("saved estimate")));
   assert.equal(raw.jobs[0].constructionReview,undefined);
   assert.deepEqual(raw.moves,fresh.moves);
   assert.deepEqual(raw.jobs[0].phasePlans,fresh.jobs[0].phasePlans);
   assert.deepEqual(raw.jobs[0].drawLedger,fresh.jobs[0].drawLedger);
   const expected=projectView(raw,b);
   assert.deepEqual(expected.rows[0].parts.map(p=>[p.title,p.on]),[["Garage",true],["House",true]]);
   assert.equal(expected.d.moves.filter(m=>m.amount>0).reduce((n,m)=>n+m.amount,0),54000);
   assert.equal(plan(expected.d,b,"Expected").safe,0);
   for(const garage of [true,false])for(const house of [true,false]){
     const choices={[phaseKey(8,"garage")]:garage,[phaseKey(8,"house")]:house};
     assert.deepEqual(projectView(raw,b,choices).d.moves,projectView(fresh,b,choices).d.moves);
   }
   const excluded=blank("Example","example");
   excluded.cancel=[8];
   assert.ok(!projectView(raw,b,{},excluded).rows[0].on);
   assert.deepEqual(original,docs);
 }
});

test("an outdated check never revives a changed or unverified estimate, or overrides current QuickBooks pricing",()=>{
 const old={...books(),currentLink:false};
 assert.equal(forecastConstructionInput("other",old,evidence(),saved,reference),undefined);
 assert.deepEqual(proposal(books()),guide);
 for(const proof of [{...saved,active:false},{...saved,lastComplete:null},{...saved,lastComplete:"invalid"}])
   assert.equal(proposal(old,evidence(),proof),null);
 for(const currentLink of [false,true]){
   const stale={...old,currentLink,stale:true};
   assert.equal(proposal(stale,evidence(),{...saved,contract:6001}),null);
   for(const amount of ["59.99","60.01","invalid"]){
     const changed=evidence();
     changed.estimates[0].amount=amount;
     assert.equal(proposal(stale,changed),null);
   }
 }
 const duplicate=evidence().changes[0];
 for(const e of [{...evidence(),linked:false},{...evidence(),estimates:[]},{...evidence(),changes:[duplicate,duplicate]},
   {...evidence(),changes:[{...duplicate,status:"approved" as const}]},evidence(601)])assert.equal(proposal(old,e),null);
 for(const change of [{project:"310"},{budgetId:"other"},{connected:false}])assert.equal(proposal({...old,...change}),null);
 assert.equal(proposal({...books(quote(601)),currentLink:false},evidence(601)),null);
 const refreshed=books(quote(601,470.91));
 assert.equal(proposal({...refreshed,currentLink:false},evidence(601)),null);
 assert.deepEqual(proposal(refreshed,evidence(601)),get(refreshed,evidence(601)));
 for(const data of [snapshot(null),snapshot(proposal(old),{contract:6200}),snapshot(proposal(old),{uniqueCustomer:false})]){
   assert.equal(data.jobs[0].constructionReview,true);
   assert.ok(!data.moves.some(m=>m.ownerExpected));
 }
});

test("rescaling preserves schedule keys, indexed obligations and dates, with no undated receipt",()=>{
 const original=schedule.jobs[0],before=structuredClone(original);
 for(const basis of [get(books(quote(601,470.91)),evidence(601))!]){
   const {planned,summary,prices}=constructionSchedule(original,basis)!;
   assert.equal(planned.budget,3000+basis.cost);
   assert.equal(summary.scheduled,53000);
   assert.equal(summary.credit,2000);
   assert.equal(prices.garage+prices.house,basis.price);
   assert.deepEqual(planned.draws,original.draws);
   assert.deepEqual(planned.lines,original.lines);
   assert.deepEqual(planned.costs.map(([date,label,,phase,key])=>[date,label,phase,key]),
      original.costs.map(([date,label,,phase,key])=>[date,label,phase,key]));
   assert.equal(planned.costs.filter(c=>c[3]!=="planning").reduce((n,c)=>n+c[2],0),basis.cost-basis.labor);
   assert.equal(planned.guide!.labor.reduce((n,c)=>n+c[1],0),1000+basis.labor);
   assert.deepEqual(original,before);
 }
 assert.equal(constructionSchedule(original,{...guide,price:52000}),undefined);
 assert.equal(constructionSchedule({...original,lines:[["03",9000,8000,200,[1],"",""]]},guide),undefined);
 const raw=snapshot();
 // A price-only quote must leave the more detailed saved costs, draw
 // dates, labor allocation and advance credit intact.
 const unpriced=constructionSchedule(original,guide)!;
 assert.deepEqual(unpriced.planned,original);
 assert.equal(unpriced.summary.quotePrice,60000);
 assert.equal(unpriced.summary.received,6000);
 assert.equal(unpriced.summary.price,53000);
 assert.equal(unpriced.summary.cost,41000);
 assert.equal(unpriced.summary.labor,2000);
 assert.equal(unpriced.summary.credit,2000);
 assert.equal(raw.jobs[0].constructionPlan?.quotePrice,60000);
 assert.deepEqual(raw.moves.filter(m=>m.amount>0).map(m=>m.amount),[11000,40000]);
 assert.equal(raw.jobs[0].phasePlans!.filter(r=>r.phase!=="planning").reduce((n,r)=>n+r.revenue,0),53000);
 assert.equal(raw.jobs[0].phasePlans!.filter(r=>r.phase!=="planning").reduce((n,r)=>n+r.direct+r.office,0),41000);
});

test("the price-only all-in limit scales gross draws, then deducts each original advance credit once",()=>{
 const source=structuredClone(schedule),p=source.jobs[0];
 p.draws=[
   ["2031-02-01","Garage",11800,13000,"garage","Draw!1","Start"],
   ["2031-03-01","Build",21201,22001,"house","Draw!2","Framing"],
   ["2031-04-01","Finish",23999,23999,"house","Draw!3","Close"]
 ];
 const before=structuredClone(p);
 const {planned,prices,summary}=constructionSchedule(p,guide)!;
 assert.deepEqual(p,before);
 assert.deepEqual({...planned,draws:p.draws},before);
 assert.deepEqual(planned.draws,p.draws.map((r,i)=>[r[0],r[1],[11139,20082,22779][i],
   [12339,20882,22779][i],r[4],r[5],r[6]]));
 assert.deepEqual(prices,{garage:12339,house:43661});
 assert.equal(summary.scheduled,56000);
 assert.equal(summary.price,prices.garage+prices.house);
 assert.equal(summary.cost,41000);
 assert.equal(summary.labor,2000);
 assert.equal(summary.received,6000);
 assert.equal(summary.credit,2000);
 assert.equal(p.received+summary.scheduled-summary.credit,summary.quotePrice);
 const d=snapshot(guide,{},[],source);
 const phases=d.jobs[0].phasePlans!;
 assert.equal(phases.reduce((n,r)=>n+r.revenue,0),60000);
 assert.equal(d.moves.filter(m=>m.amount>0).reduce((n,m)=>n+m.amount,0),54000);
 assert.deepEqual(d.jobs[0].drawLedger!.stages.map(s=>[s.ref,s.gross,s.cash]),
   planned.draws.map(d=>[d[5],d[3],d[2]]));
 const b=defaults();
 for(const [garage,house,cash] of [[true,true,54000],[true,false,11139],[false,true,42861],[false,false,0]] as const){
   const step=projectView(d,b,{[phaseKey(job.id,"garage")]:garage,[phaseKey(job.id,"house")]:house});
   const f=plan(step.d,b,"Expected");
   assert.equal(f.events.filter(m=>m.amount>0).reduce((n,m)=>n+m.amount,0),cash);
 }
 // A project with an explicit cost still follows its own existing schedule.
 const priced=get(books(quote(600,475)))!;
 assert.deepEqual(constructionSchedule(p,priced)!.planned.draws,p.draws);
});

test("a used advance remains paid, while a credit larger than its own repriced draw requires review",()=>{
 const source=structuredClone(schedule.jobs[0]);
 source.received=11000;
 source.contract=11000;
 const {summary}=constructionSchedule(source,guide)!;
 assert.equal(summary.scheduled,51000);
 assert.equal(summary.scheduled-summary.credit,49000);
 assert.equal(summary.received,11000);
 const excess=structuredClone(schedule.jobs[0]);
 excess.draws[0][2]=1;
 excess.held=16999;
 excess.holds[1][1]=-12999;
 excess.received=excess.contract=22000;
 assert.equal(constructionSchedule(excess,guide),undefined);
});

test("44 cost lines covering 83 installments keep their order, dates and complete cent totals",()=>{
 const source=structuredClone(schedule.jobs[0]);
 source.costs=source.costs.slice(0,1);
 source.lines=[];
 for(const phase of ["garage","house"] as const){
   const size=phase==="garage"?36:47,combined=phase==="garage"?9000:30000;
   let allocated=0;
   for(let i=0;i<size;i++){
     const next=Math.round(combined*(i+1)/size);
     const key="T"+source.costs.length;
     const groups=phase==="garage"?19:25;
     if(i===0||Math.floor(i*groups/size)!==Math.floor((i-1)*groups/size))
       source.lines.push([key,0,0,0,[],"",""]);
     const group=source.lines.at(-1)!;
     group[1]+=next-allocated;
     group[2]+=next-allocated;
     group[4].push(source.costs.length);
     source.costs.push([phase==="garage"?"2031-02-12":"2031-03-12",key,next-allocated,phase,key]);
     allocated=next;
   }
 }
 const planned=constructionSchedule(source,guide)!.planned;
 assert.equal(planned.lines?.length,44);
 assert.deepEqual(planned.lines,source.lines);
 assert.equal(planned.costs.length,84);
 assert.equal(planned.costs.reduce((n,r)=>n+r[2],0),2000+39000);
 planned.costs.forEach(([date,label,amount,phase,key],i)=>{
   assert.ok(amount>0);
   assert.deepEqual([date,label,phase,key],source.costs[i].filter((_,index)=>index!==2));
 });
});

test("expected, committed-only and every independent phase switch use one payment and profit plan",()=>{
 const b=defaults(),raw=snapshot(),before=structuredClone(raw);
 const selection=projectView(raw,b);
 assert.equal(selection.rows[0].note,undefined);
 assert.equal(selection.active,false);
 assert.deepEqual(selection.rows[0].parts.map(p=>[p.title,p.on]),[["Garage",true],["House",true]]);
 assert.deepEqual(committedView(raw),selection.d);
 assert.deepEqual(committedView(raw,false,false).moves.map(m=>m.amount),[-2000]);
 const garageToggle=phaseKey(8,"garage");
 const withoutGarage=projectView(raw,b,switchProject(selection,garageToggle));
 assert.deepEqual(projectView(raw,b,switchProject(withoutGarage,garageToggle)),selection);
 const phasePlans=raw.jobs[0].phasePlans!;
 for(const garage of [true,false])for(const house of [true,false]){
   const view=projectView(raw,b,{[garageToggle]:garage,[phaseKey(8,"house")]:house});
   const selected=phasePlans.filter(r=>r.phase==="planning"||(r.phase==="garage"?garage:house));
   const f=plan(view.d,b,"Expected");
   assert.equal(view.active,!garage||!house);
   assert.equal(f.cash,200000+(garage?11000:0)+(house?40000:0)-selected.reduce((n,r)=>n+r.direct,0));
   assert.equal(view.d.jobs[0].plannedReserve?.entries.length,garage?2:1);
   const income=incomeFor(f,undefined,f.start,f.end,"Expected",b.rules);
   assert.equal(income.revenue,selected.reduce((n,r)=>n+r.revenue,0));
   assert.equal(income.cost,selected.reduce((n,r)=>n+r.office+r.direct,0));
 }
 assert.deepEqual(raw,before);
});

test("expected proposals keep the spending warning without overriding a saved exclusion",()=>{
 const b=defaults(),raw=snapshot();
 const expected=committedView(raw);
 const report=decisions(expected,plan(expected,b,"Expected"),b,"Expected",undefined,false);
 assert.equal(report.safe,0);
 assert.ok(report.issues.some(text=>text.includes("proposed construction")));
 assert.ok(!report.issues.some(text=>text.includes("Switch back")));
 const committed=committedView(raw,false,false);
 const comparison=decisions(committed,plan(committed,b,"Expected"),b,"Expected",undefined,false);
 assert.ok(!comparison.issues.some(text=>text.includes("proposed construction")));
 const trial=blank("Example","example");
 trial.cancel=[8];
 const excluded=projectView(raw,b,{},trial);
 assert.ok(!excluded.rows[0].on);
 assert.equal(excluded.proposals,0);
 assert.ok(!plan(excluded.d,b,"Expected",trial).events.some(m=>m.job===8));
});

test("posted costs, committed costs and open bills reduce a linked allowance once across its installments",()=>{
 const [g,h]=job.costLines!;
 const bill:Move={id:"bill",job:8,source:"QuickBooks",label:"Garage bill",date:"2031-02-03",amount:-500,kind:"Bill",included:true};
 const order:Move={...bill,id:"order",kind:"Materials",source:"Registry",date:"2031-02-04",amount:-300,committed:true};
 const projections=snapshot(guide,{actual:5500,paid:5000,committed:300,
   costLines:[{...g,actual:5500,committed:300},h]},[bill,order]);
 const garage=projections.jobs[0].phasePlans!.find(r=>r.phase==="garage")!;
 const remaining=projections.moves.filter(m=>m.planPhase==="garage").reduce((n,m)=>n-m.amount,0);
 assert.equal(remaining+5500+300,garage.direct);
 assert.deepEqual(committedView(projections,false,false).moves.map(m=>m.id).slice(0,2),["bill","order"]);
 assert.equal(projections.moves.filter(m=>m.amount<0).reduce((n,m)=>n-m.amount,0),2000+39000-5000);
 const finished=snapshot(guide,{costLines:[{...g,complete:true},h]},[bill,order]);
 assert.ok(!finished.moves.some(m=>m.planPhase==="garage"));
 assert.deepEqual(finished.moves.slice(0,2),[bill,order]);
});

test("approval or mismatched evidence cannot leave the provisional estimate active",()=>{
 const accepted=quote();
 accepted.raw.TxnStatus="Accepted";
 assert.equal(get(books(accepted)),null);
 for(const data of [snapshot(null),snapshot(guide,{approved:60000,pending:0,unbilled:60000})]){
   assert.equal(data.jobs[0].constructionPlan,undefined);
   assert.ok(!data.moves.some(m=>m.ownerExpected));
   assert.ok(!data.jobs[0].phasePlans?.some(r=>r.phase==="garage"||r.phase==="house"));
   assert.ok(!committedView(data).moves.some(m=>m.optionalScope));
   assert.ok(data.progressFailed);
 }
 const missing=snapshot(guide,{budget:0});
 assert.equal(missing.jobs[0].phasePlans?.length,2);
 assert.ok(missing.warnings.some(w=>w.includes("preconstruction budget")));
});
