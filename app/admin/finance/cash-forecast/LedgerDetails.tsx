import type {ReactNode} from "react";
import {money,type Snapshot,type Move} from "./model.ts";
import {cashOf,type reviewLedger} from "./job-register.ts";
import {stamp,label} from "./MapChart.tsx";
import {Metric} from "./MapDetails.tsx";
import {titles,bucket,type Bucket} from "./monthly-money.ts";
import {ProjectCostReview,SheetReadStatus,useProjectBudgets} from "./ProjectCostReview.tsx";
import {compareBudget} from "./project-sheet.ts";
import "./ledger-details.css";

type Audit=ReturnType<typeof reviewLedger>;
type Items=(rows:Move[])=>ReactNode;
function Flow({rows}:{rows:Move[]}){
 const c=cashOf(rows);
 return <div className="jl-pair"><span>Money in<b>{money(c.incoming)}</b></span><span>Money out<b>{money(c.outgoing)}</b></span></div>;
}
function Documents({list}:{list:Audit["unlinked"]}){
 return <>{list.map(v=><div key={v.kind+v.id} className="jl-doc">
   <b>{v.kind} #{v.number} · {v.name}</b>
   <Metric label={v.kind==="Estimate"?v.status||"Check status":"Invoice amount"} value={v.amount??"Unknown"}/>
   {v.kind==="Invoice"&&<Metric label="Still owed" value={v.balance??"Unknown"}/>}
   {v.problem&&<small>{v.problem}</small>}
 </div>)}</>;
}

const phases:Record<string,string>={garage:"Garage",house:"House",planning:"Preconstruction",change:"Change order"};
function Schedule({rows,items}:{rows:Move[];items:Items}){
 const groups=new Map<string,Move[]>();
 for(const m of rows){
   const phase=phases[m.progress?.phase??m.planPhase??""]??"Other job payments";
   const list=groups.get(phase)??[];
   list.push(m);
   groups.set(phase,list);
 }
 return <>{[...groups].map(([name,moves])=><details key={name} className="jl-part">
   <summary>{name==="Other job payments"&&groups.size===1?"Payment dates":name} ({moves.length})</summary>
   {(groups.size>1||name!=="Other job payments")&&<Flow rows={moves}/>}
   {items(moves)}
 </details>)}</>;
}

export function JobLedger({audit,register,current,items,inspect,choose}:{audit:Audit;register:Snapshot["register"];current:boolean;items:Items;inspect:(id:number)=>void;choose:()=>void}){
 const {jobs,trial,other,unlinked}=audit;
 const rows=[...jobs.flatMap(v=>v.moves),...trial,...other];
 const counted=jobs.filter(r=>r.moves.length>0).length;
 const docs=register?.documents??[];
 const proposals=docs.filter(d=>d.kind==="Estimate");
 const budgets=useProjectBudgets(register,jobs.map(({j})=>j.id));
 return <section className="md-sheet jl">
   <Flow rows={rows}/>
   <p>{counted} of {jobs.length} jobs have payments in these dates. Expand a job for its full budget and QuickBooks records.</p>
   <button onClick={choose}>Choose projects and proposals</button>
   {register?<p>{register.linked} of {register.active} active QuickBooks projects linked · {proposals.length} estimates · {docs.length-proposals.length} invoices</p>:<p className="mp-warning">The QuickBooks job list is unavailable. Totals are unverified.</p>}
   {register&&<SheetReadStatus state={budgets}/>}
   {unlinked.length>0&&<details className="jl-card jl-check">
     <summary>Check project links ({unlinked.length})</summary>
     <p>These documents have no unique match. Quotes alone add no cash. Verify the job before assigning payments.</p>
     <Documents list={unlinked}/>
   </details>}
   {other.length>0&&<details className="jl-card jl-check"><summary>Payments without a matching job</summary><Flow rows={other}/>{items(other)}</details>}
   {trial.length>0&&<details className="jl-card"><summary>What-if jobs</summary><Flow rows={trial}/>{items(trial)}</details>}
   {[...jobs].sort((a,b)=>Number(!!b.moves.length)-Number(!!a.moves.length)||a.j.name.localeCompare(b.j.name)).map(({j,active,cap,flags,source,moves,totals,base,audit:budget})=>
    <details className="jl-card" key={j.id}>
     <summary><span>{j.name}<small>{j.stage||j.status} · {active?"Included":moves.length?"Existing obligations only":"Excluded"}{flags.length?" · Check figures":""}</small></span><Flow rows={moves}/></summary>
     {budgets.jobs.get(j.id)?.map(tab=><ProjectCostReview key={tab.tabId} job={tab} url={budgets.sheet!.url} comparison={compareBudget(tab,j,register,current)}/>)}
     {flags.length>0&&<ul className="jl-check">{flags.map(flag=><li key={flag}>{flag}</li>)}</ul>}
     {!!budget?.items.length&&<details className="jl-part"><summary>Budget lines to check ({budget.items.length})</summary>
       {budget.items.map((v,i)=><p key={i}>{v.estimate} · {v.label} · {v.reason}</p>)}</details>}
     {!!j.notes.length&&<details className="jl-part"><summary>How we counted this job</summary>
      {j.notes.map((v,i)=><p key={i}>{v}</p>)}</details>}
     <Schedule rows={moves} items={items}/>
     <h3>Whole job · QuickBooks and forecast</h3>
     <Metric label={cap?"Price limit":"Contract with approved changes"} value={totals.price||"Check price"}/>
     <Metric label="Recorded as collected" value={j.collected}/>
     <Metric label="Open invoices" value={j.open}/>
     {cap?<Metric label="Advance left" value={j.advanceBalance??"Check balance"}/>:<Metric label="Still to bill" value={j.unbilled}/>}
     <Metric label="Internal budget" value={j.budget||"Check budget"}/>
     <Metric label="Costs recorded" value={j.actual}/>
     {!!(j.actual-j.paid)&&<Metric label="Of that, still unpaid" value={j.actual-j.paid}/>}
     <Metric label="Estimated cost left" value={j.remaining||j.budget?j.remaining:"Check budget"}/>
     <Metric label="Of that, already committed" value={j.committed}/>
     {!!(j.plannedPayroll??j.salaryRemaining)&&<Metric label="Covered by payroll" value={j.plannedPayroll??j.salaryRemaining!}/>}
     {base&&active&&<>
      <h3>Base job cost check</h3>
      <Metric label={j.liveCost?"Current projected cost":"Budget before changes"} value={j.liveCost?j.actual+j.remaining:j.budget}/>
      <Metric label="Recorded costs" value={-base.posted}/>
      {!!base.issued&&<Metric label="Issued, awaiting book match" value={-base.issued}/>}
      <Metric label={base.provisional?"Estimated payroll share":"Remaining payroll share"} value={-base.plannedLabor}/>
      <Metric label="Left for outside costs" value={base.remaining}/>
      <Metric label="Scheduled outside costs" value={base.scheduled}/>
      <Metric label={base.difference>0?"Over budget":"Unallocated budget"} value={Math.abs(base.difference)}/>
      <small>All dates. Bills already recorded and change orders are separate. This difference does not create a payment.</small>
     </>}
     {j.progressBasis==="bank"&&j.officePlan&&<>
      <h3>Office labor</h3>
      <Metric label="Planned labor" value={j.officePlan.total}/>
      <Metric label="In the job budget" value={j.officePlan.included}/>
      <small>{j.officePlan.draft?"Estimate. Check the overlap with payroll.":"Review the payroll split before changing outside costs."}</small>
     </>}
     {j.constructionPlan&&<>
      <h3>Construction plan</h3>
      <Metric label={"Price #"+j.constructionPlan.number} value={j.constructionPlan.quotePrice??j.constructionPlan.price}/>
      {j.constructionPlan.received!==undefined&&<>
       <small>The estimate provisionally includes planning. Future deposits use the lower of the saved schedule and the price left after the advance.</small>
       <Metric label="Advance already received" value={j.constructionPlan.received}/>
      </>}
      <Metric label={j.constructionPlan.source==="guide"?"Estimated cost":"Budget"} value={j.constructionPlan.cost}/>
      <Metric label="Includes P5 labor" value={j.constructionPlan.labor}/>
      <h3>Original garage and house schedule</h3>
      <Metric label="Scheduled price" value={j.constructionPlan.scheduled}/>
      <Metric label="Price without dates" value={j.constructionPlan.price-j.constructionPlan.scheduled}/>
      <Metric label="Credit from earlier payments" value={j.constructionPlan.credit}/>
      <Metric label="Deposits after credit" value={j.constructionPlan.scheduled-j.constructionPlan.credit}/>
      <small>The money in above uses only selected phases and dates.</small>
     </>}
     {source.length>0&&<details className="jl-part"><summary>QuickBooks records ({source.length})</summary>
       <p>Reference only. The cash totals use scheduled payments.</p><Documents list={source}/></details>}
     <button onClick={()=>inspect(j.id)}>Review job</button>
    </details>)}
 </section>;
}
export function ExpensesLedger({audit,items,edit}:{audit:Audit;items:Items;edit:()=>void}){
 const paid=audit.company.filter(m=>m.amount<0);
 const incoming=audit.company.filter(m=>m.amount>0);
 const groups=new Map<Bucket,Move[]>();
 for(const m of paid){
   const key=bucket(m),list=groups.get(key)??[];
   list.push(m);groups.set(key,list);
 }
 return <section className="md-sheet jl">
   <div className="md-total md-out"><Metric label="Company payments" value={cashOf(paid).outgoing}/></div>
   <p>Includes payments without a job assignment. Job costs and savings transfers are shown separately.</p>
   <button onClick={edit}>Review expense settings</button>
   {[...groups].sort((a,b)=>cashOf(b[1]).outgoing-cashOf(a[1]).outgoing).map(([key,rows])=>{
     const months=new Map<string,Move[]>();
     for(const m of rows){
       const month=m.date.slice(0,7),list=months.get(month)??[];
       list.push(m);months.set(month,list);
     }
     return <details className="jl-card" key={key}>
       <summary><span>{titles[key]}<small>{months.size} {months.size===1?"month":"months"} · From {stamp(rows[0].date)}</small></span>
         <strong>{money(cashOf(rows).outgoing)}</strong></summary>
       {key==="vehicles"&&<p>This category combines fuel and other vehicle costs. A combined allowance has no confirmed split by truck.</p>}
       {key==="truckPayments"&&<p>If a payment covers both trucks, it counts once. Expand the month to see each entry.</p>}
       {[...months].map(([month,moves])=><details key={month} className="jl-part">
        <summary>{label(moves[0].date)} · {money(cashOf(moves).outgoing)}</summary>{items(moves)}
       </details>)}
     </details>;
   })}
   {incoming.length>0&&<details className="jl-card"><summary>Separate receipts · {money(cashOf(incoming).incoming)}</summary>{items(incoming)}</details>}
 </section>;
}
