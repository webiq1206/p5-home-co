"use client";
import Link from "next/link";
import {useRef,useState,type ReactNode} from "react";
import {money,cents,plan,type Book,type Scenario,type Forecast,type Job,type Snapshot,type Move,type Payer} from "./model.ts";
import {allocationMatches,allocationSource,attributedCosts,allocationTotals,effectiveAllocation,phaseBudget,type Allocation} from "./job-planning.ts";
import {jobCoverage,projectUrl} from "./projects.ts";
import {payerFor} from "./receipt-delay.ts";
import {validDay} from "../margins/model.ts";
import {CombinedBudget} from "./CombinedBudget.tsx";
import "./job-planning.css";

export {ExpensePlanner} from "./ExpensePlanner.tsx";
export type PlannerProps={
 d:Snapshot; f:Forecast; book:Book; scenario?:Scenario; job?:number;
 update:(patch:Partial<Scenario>)=>void;apply:(b:Book)=>void;
 items:(list:Move[])=>ReactNode;add:(date:string,label?:string,amount?:number)=>void;
};
const phases={base:"Original job",garage:"Garage",house:"House",planning:"Preconstruction",change:"Pending change"};
const dollars=(n:number)=>String(n/100);
const cash=(s:string)=>/^\d+(\.\d{1,2})?$/.test(s)&&cents(s)<=1e11;
const pct=(n:number,base:number)=>base>0?(n*100/base).toFixed(2)+"%":"Unknown";
const asText=(n:number|undefined)=>n===undefined?"":dollars(n);
function TextField({name,value,set,disabled=false}:{name:string;value:string;set:(s:string)=>void;disabled?:boolean}){
 return <label>{name}<input inputMode="decimal" value={value} disabled={disabled} autoComplete="off" onChange={e=>set(e.target.value.replace(/[$,]/g,""))}/></label>;
}
function Summary({name,children}:{name:string;children:ReactNode}){
 return <div className="jp-stat"><dt>{name}</dt><dd>{children}</dd></div>;
}

function AllocationForm({ctx,j,phase}:{ctx:PlannerProps;j:Job;phase:Allocation["phase"]}){
 const {book,f,scenario,update,d}=ctx, active=scenario??book.base;
 const original=d.jobs.find(row=>row.id===j.id)??j;
 const saved=effectiveAllocation(j.id,phase,book.base,scenario);
 const defaults=phaseBudget(original,phase)!;
 const price=defaults.price;
 const prior=saved?.price===price&&allocationMatches(original,saved)?saved:undefined;
 const [margin,changeMargin]=useState(prior?String(prior.margin):defaults.outside===null||!price?"":String(Number(((price-defaults.outside-defaults.labor)*100/price).toFixed(8))));
 const [labor,changeLabor]=useState(dollars(prior?.labor??defaults.labor));
 const [fixed,changeFixed]=useState(asText(prior?.fixed));
 const [hours,setHours]=useState(prior?.hours===undefined?"":String(prior.hours));
 const [rate,setRate]=useState(asText(prior?.rate));
 const [byRate,toggle]=useState(prior?.hours!==undefined);
 const [dates,setDates]=useState(false);
 const existingWindow=phase==="base"?(active.dates?.find(v=>v.job===j.id)??book.base.dates?.find(v=>v.job===j.id)):prior;
 const [start,begin]=useState(existingWindow?.start??defaults.start);
 const [finish,end]=useState(existingWindow?.finish??defaults.finish);
 const [preview,review]=useState<{patch:Partial<Scenario>;f:Forecast}|null>(null);
 const [applied,notice]=useState("");
 const [section,chooseSection]=useState("Margin and P5 labor");
 const panel=useRef<HTMLDivElement>(null);
 function reveal(){
   requestAnimationFrame(()=>panel.current?.scrollIntoView({block:"start"}));
 }
 const earned=byRate?Math.round(Number(hours)*cents(rate)):cents(labor);
 const marginOK=/^-?\d+(\.\d{1,8})?$/.test(margin)&&+margin>=-1000&&+margin<=100;
 const laborOK=(byRate?cash(hours)&&+hours<=1e5&&cash(rate):cash(labor))&&earned<=1e11;
 const lockStart=!!existingWindow?.start&&existingWindow.start<f.start.slice(0,7)+"-01";
 const dateOK=!dates||(validDay(start)&&validDay(finish)&&finish>=start&&finish<=f.end&&finish>=f.start&&(lockStart||start>=f.start));
 const amountOK=price>0&&marginOK&&laborOK&&(!fixed||cash(fixed));
 const allocation:Allocation={job:j.id,phase,price,margin:+margin,labor:earned,sourceBudget:allocationSource(original,phase),
   ...(fixed?{fixed:cents(fixed)}:{}),...(byRate?{hours:Number(hours),rate:cents(rate)}:{}),
   ...(phase==="base"||phase==="planning"?{}:dates?{start,finish}:{start:prior?.start,finish:prior?.finish})};
 const totals=allocationTotals(allocation);
 const valid=amountOK&&totals.outside>=0&&dateOK;
 const remaining=(active.allocations??[]).filter(a=>a.job!==j.id||a.phase!==phase);
 const resetWindow=active.dates?.filter(w=>w.job!==j.id);
 function check(reset:boolean,datesOnly=false){
  const patch:Partial<Scenario>=datesOnly?{}:{allocations:reset?remaining:[...remaining,allocation]};
  if(phase==="base"&&(reset||dates))patch.dates=reset?resetWindow:[...resetWindow??[],{job:j.id,start,finish}];
  const forecast=plan(d,scenario?book:{...book,base:{...book.base,...patch}},"Expected",scenario?{...scenario,...patch}:undefined);
  review({patch,f:forecast});reveal();
 }
 const nextJob=preview?.f.jobs.find(q=>q.id===j.id);
 const revised=nextJob&&phaseBudget(nextJob,phase);
 const before=new Map(f.events.filter(m=>m.job===j.id).map(m=>[m.id,m]));
 const after=preview?.f.events.filter(m=>m.job===j.id)??[];
 const changed=after.filter(m=>before.get(m.id)?.date!==m.date||before.get(m.id)?.amount!==m.amount);
 const removed=[...before.values()].filter(m=>!after.some(row=>row.id===m.id));
 const mandatory=phase==="base"?Math.max(original.actual,original.paid)+original.committed+(original.unpostedCost??0):0;
 if(!price)return <p>Confirm the contract amount for this job to estimate profit and labor.</p>;
 if(preview)return <div ref={panel} className="jp-edit jp-alloc" tabIndex={-1}>
  <h4>Review changes · Expected plan</h4>
  <dl className="jp-grid">
   <Summary name="Outside cost">{revised?.outside==null?"Unknown":money(revised.outside)}</Summary>
   <Summary name="Job profit">{revised?.outside==null?"Unknown":money(revised.price-revised.outside-revised.labor)}</Summary>
   <Summary name="P5 labor">{revised?money(revised.labor):"Unknown"}</Summary>
   <Summary name="Lowest bank balance">{money(preview.f.low)} · {preview.f.lowDate}</Summary>
  </dl>
  {preview.f.errors.filter(x=>!f.errors.includes(x)).map(x=><p key={x} role="alert">{x}</p>)}
  <details><summary>{changed.length+removed.length} dated items affected</summary>
   {changed.map(m=>{const was=before.get(m.id);return <p key={m.id}>{m.label} · {was?was.date+" "+money(was.amount):"New"} → {m.date} {money(m.amount)}</p>})}
   {removed.map(m=><p key={m.id}>{m.label} · {m.date} {money(m.amount)} removed</p>)}
  </details>
  <div className="jp-buttons"><button onClick={()=>{review(null);reveal()}}>Back</button><button className="jp-submit" onClick={()=>{update(preview.patch);review(null);notice("Draft updated. Save the plan to keep it.")}}>Apply to draft</button></div>
 </div>;
 return <div className="jp-edit jp-alloc" ref={panel} tabIndex={-1}>
  <div className="jp-line"><h4>{phases[phase]}</h4><strong>{money(price)}</strong></div>
  {saved&&!prior&&<p role="alert">The job figures changed. Current costs are shown. Review the previous margin and labor before saving a new plan.</p>}
  {prior&&<small>Using a manual forecast. Restore linked values to follow the source budget.</small>}
  <select aria-label="Job inputs" value={section} onChange={e=>{chooseSection(e.target.value);reveal()}}>
   <option>Margin and P5 labor</option>
   <option>Hours and hourly rate</option>
   <option>Outside cost</option>
   {phase!=="planning"&&<option>Project dates</option>}
  </select>
  {section==="Margin and P5 labor"&&<>
   <div className="jp-fields">
    <TextField name="Target margin (%)" value={margin} set={changeMargin}/>
    <TextField name="P5 labor income ($)" value={byRate&&laborOK?dollars(earned):labor} set={changeLabor} disabled={byRate}/>
   </div>
   {byRate&&<small>Labor comes from Hours and hourly rate.</small>}
  </>}
  {section==="Outside cost"&&<>
   <TextField name="Fixed outside cost ($, optional)" value={fixed} set={changeFixed}/>
   <small>Clear this field to use the target margin.</small>
  </>}
  {section==="Hours and hourly rate"&&<>
  <label className="jp-check"><input type="checkbox" checked={byRate} onChange={e=>{if(!e.target.checked&&laborOK)changeLabor(dollars(earned));toggle(e.target.checked)}}/>Use hours and hourly rate</label>
  {byRate&&<div className="jp-fields"><TextField name="Hours" value={hours} set={setHours}/><TextField name="Hourly rate ($)" value={rate} set={setRate}/></div>}
  </>}
  {section==="Project dates"&&phase!=="planning"&&<>
   <label className="jp-check"><input type="checkbox" checked={dates} onChange={e=>setDates(e.target.checked)}/>Move linked estimates together</label>
   {dates&&<div className="jp-fields"><label>Start<input type="date" disabled={lockStart} min={f.start} max={f.end} value={start} onChange={e=>begin(e.target.value)}/></label><label>Finish<input type="date" min={start>f.start?start:f.start} max={f.end} value={finish} onChange={e=>end(e.target.value)}/></label></div>}
   {!dateOK&&<p role="alert">Select future dates in the forecast, with finish on or after start.</p>}
  </>}
  {fixed&&<small>Outside cost sets the margin{amountOK?" to "+pct(totals.profit,price):""}.</small>}
  {!amountOK?<small role="alert">{!marginOK?"Enter a target margin in Margin and P5 labor.":!laborOK?byRate?"Check Hours and hourly rate.":"Check P5 labor income.":"Check Outside cost."}</small>:
   totals.outside<0?<p role="alert">Labor plus target profit exceeds the price.</p>:null}
  {!dateOK&&section!=="Project dates"&&<small role="alert">Check Project dates before previewing.</small>}
  {amountOK&&mandatory>totals.outside&&<p role="alert">Actuals and commitments are {money(mandatory-totals.outside)} above this budget. Those costs stay in the plan.</p>}
  <div className="jp-buttons">
   {dates&&phase==="base"&&section==="Project dates"&&<button disabled={!dateOK} onClick={()=>check(false,true)}>Preview dates only</button>}
   <button className="jp-submit" disabled={!valid} onClick={()=>check(false)}>Preview changes</button>
  </div>
  {amountOK&&totals.outside>=0&&<details className="jp-math">
   <summary>Profit + P5 labor · {money(totals.combined)}</summary>
   <dl className="jp-grid" aria-live="polite">
    <Summary name="Outside budget">{money(totals.outside)}</Summary>
    <Summary name="Target profit">{money(totals.profit)}</Summary>
    <Summary name="Effective margin">{pct(totals.profit,price)}</Summary>
    <Summary name="Profit + P5 labor">{money(totals.combined)}</Summary>
   </dl>
   <small>Labor is part of the price. Job profit excludes that labor. Payroll stays in the company schedule.</small>
  </details>}
   {(remaining.length!==(active.allocations?.length??0)||phase==="base"&&active.dates?.some(w=>w.job===j.id))&&<button onClick={()=>check(true)}>Restore linked values</button>}
  {applied&&<small role="status">{applied}</small>}
 </div>;
}

function DrawEdit({ctx,m}:{ctx:PlannerProps;m:Move}){
 const {f,scenario,book,apply,update}=ctx;
 const active=scenario??book.base;
 const prior=active.drawDates?.find(v=>v.id===m.id)??book.base.drawDates?.find(v=>v.id===m.id);
 const saved=payerFor(m,book.funds);
 const [ready,setReady]=useState(prior?.ready??"");
 const [submitted,submit]=useState(prior?.submitted??"");
 const [clearing,clear]=useState(m.date);
 const [reason,why]=useState(prior?.reason??"");
 const [payer,select]=useState<Payer["payer"]|"">(saved?.payer??"");
 const [message,say]=useState("");
 const dates=validDay(clearing)&&clearing>=f.start&&clearing<=f.end&&
   ((!ready&&!submitted)||(validDay(ready)&&validDay(submitted)&&ready<=submitted&&submitted<=clearing));
 const commit=(reset:boolean)=>{
   const dates=(active.drawDates??[]).filter(v=>v.id!==m.id);
   const changes=active.changes.filter(c=>c.id!==m.id);
   const existing=active.changes.find(c=>c.id===m.id);
   const patch={drawDates:reset||!ready?dates:[...dates,{id:m.id,ready,submitted,reason:reason.trim()}],changes:reset?changes:[...changes,{id:m.id,date:clearing,skip:false,amount:existing?.amount}]};
   if(!scenario&&(payer!==(saved?.payer??"")||reset&&saved)){
    const funds=(book.funds??[]).filter(v=>v.id!==m.id);
    if(payer&&!reset)funds.push({id:m.id,job:m.job,label:m.label,amount:m.amount,payer,lead:saved?.lead});
    apply({...book,base:{...book.base,...patch},funds});
   }else update(patch);
   say("Draft updated. Save the plan to keep it.");
 };
 return <details><summary>{m.label} · {money(m.amount)} · {m.date||"Needs date"}</summary>
  <small>{m.source} · {m.original||m.date||"Undated"} {m.progress?.condition}</small>
  <div className="jp-fields">
   <label>Ready for draw<input type="date" value={ready} onChange={e=>setReady(e.target.value)}/></label>
   <label>Submit on<input type="date" min={ready} value={submitted} onChange={e=>submit(e.target.value)}/></label>
   <label>Expected clearing<input type="date" value={clearing} min={f.start} max={f.end} onChange={e=>clear(e.target.value)}/></label>
   <label>Payer<select value={payer} disabled={!!scenario} onChange={e=>select(e.target.value as Payer["payer"]|"")}>
    <option value="">Unconfirmed</option><option>ICCU</option><option>Client</option><option>Other</option>
   </select></label>
  </div>
  {(ready||submitted)&&<label>Timing note<input maxLength={180} value={reason} onChange={e=>why(e.target.value)}/></label>}
  {!dates&&<small role="alert">Choose a clearing date in this forecast. If tracking a draw, set both dates in order.</small>}
  <div className="jp-buttons"><button disabled={!dates||!!ready&&!reason.trim()} className="jp-submit" onClick={()=>commit(false)}>Update timing</button>
   {active.changes.some(c=>c.id===m.id)&&<button onClick={()=>commit(true)}>Restore source</button>}</div>
  {message&&<small role="status">{message}</small>}
 </details>;
}

function JobDetail({ctx,j}:{ctx:PlannerProps;j:Job}){
 const {f,d,items}=ctx;
 const price=j.contract+j.approved;
 const rows=[...f.events,...f.pending].filter(m=>m.job===j.id&&m.source!=="Possible duplicate");
 const coverage=jobCoverage(j,f.events);
 const options=(Object.keys(phases) as Allocation["phase"][]).filter(phase=>phaseBudget(j,phase));
 const [choice,select]=useState(options[0]);
 const phase=options.includes(choice)?choice:options[0];
 const original=d.jobs.find(row=>row.id===j.id)??j;
 const sourceBudget=original.budget;
 const variance=sourceBudget-j.actual;
 const extra=-rows.reduce((n,m)=>m.amount<0&&(m.source==="What-if"||m.source==="Operating plan"&&!m.included)?n+m.amount:n,0);
 const draws=rows.filter(m=>m.amount>0&&!m.issuedOn&&m.source!=="Issued payment");
 const shares=new Map([...ctx.book.base.entries,...ctx.scenario?.entries??[]]
   .filter(e=>e.shares?.some(s=>s.job===j.id)).map(e=>[e.id,e.shares!]));
 const attributed=shares.size?f.events.reduce((n,m)=>{
   if(m.job||m.amount>=0)return n;
   const parts=shares.get(m.id.replace(/@\d{4}-\d{2}-\d{2}$/,""));
   return n+(parts?attributedCosts(-m.amount,parts).find(a=>a.job===j.id)?.amount??0:0);
 },0):0;
 const final=j.incomePlan?.cost;
 const uncommitted=Math.max(0,j.remaining-j.committed);
 const active=f.selected.has(j.id);
 const preconstruction=j.progressBasis==="advance"&&!j.approved;
 const seen=ctx.scenario??ctx.book.base;
 const prior=phase&&effectiveAllocation(j.id,phase,ctx.book.base,ctx.scenario);
 return <>
  <dl className="jp-grid">
   <Summary name={preconstruction?"Preconstruction cap":"Signed price"}>{j.signed&&price?money(price):"Check scope"}</Summary>
   <Summary name="Received">{money(j.collected)}</Summary>
   {preconstruction?<Summary name="Open invoices">{money(j.open)}</Summary>:<Summary name="To collect">{price?money(Math.max(0,price-j.collected)):"Unknown"}</Summary>}
   <Summary name="Actual costs">{money(j.actual)}</Summary>
   <Summary name="Work remaining">{money(j.remaining)}</Summary>
   <Summary name="Unscheduled draws">{money(coverage.missingDraws)}</Summary>
  </dl>
  {f.issues.filter(x=>x.job===j.id).slice(0,1).map(x=><p key={x.title} className="jp-warning">{x.title} · {x.detail}</p>)}
  <CombinedBudget job={original} selected={active&&!j.constructionExcluded?["garage","house"].filter(key=>!j.previewHiddenPhases?.includes(key)):[]}/>
  {options.length>1&&<label>Scope<select value={phase} onChange={e=>select(e.target.value as Allocation["phase"])}>{options.map(p=><option value={p} key={p}>{phases[p]}</option>)}</select></label>}
  {active&&phase?<AllocationForm key={JSON.stringify([j.id,phase,seen.id,prior,seen.dates?.find(v=>v.job===j.id),phaseBudget(original,phase),allocationSource(original,phase)])} ctx={ctx} j={j} phase={phase}/>:<p>Check the signed scope and project status to edit remaining work.</p>}
  <details><summary>Draw dates and approvals · {draws.length}</summary>
   {draws.map(m=><DrawEdit key={m.id+m.date+seen.id} m={m} ctx={ctx}/>)}
   <a href={projectUrl(j.id,"payments")}>Review milestones and billing</a>
  </details>
  <details><summary>Receipts and costs by date · {rows.length}</summary>{items(rows)}</details>
  <details><summary>{preconstruction?"Preconstruction and recorded costs":"Costs and margins"}</summary>
   <dl className="jp-grid">
    <Summary name={preconstruction?"Preconstruction cap":"Contract"}>{money(j.contract)}</Summary><Summary name="Approved changes">{money(j.approved)}</Summary>
    <Summary name="Source budget">{sourceBudget?money(sourceBudget):"Unknown"}</Summary>
    <Summary name="Paid costs">{money(j.paid)}</Summary><Summary name="Incurred, unpaid">{money(Math.max(0,j.actual-j.paid))}</Summary>
    <Summary name="Open commitments">{money(j.committed)}</Summary><Summary name="Uncommitted estimate">{money(uncommitted)}</Summary>
    <Summary name="Additional entries">{money(extra)}</Summary>
    {shares.size>0&&<Summary name="Shared overhead through forecast">{money(attributed)}</Summary>}
    {!preconstruction&&<Summary name="Price less actual cost">{price?money(price-j.actual)+" · "+pct(price-j.actual,price):"Unknown"}</Summary>}
    <Summary name="Budget less actual cost">{sourceBudget?money(variance)+" · "+pct(variance,sourceBudget):"Unknown"}</Summary>
    <Summary name="Planned final cost">{final===undefined?"Unknown":money(final+extra)}</Summary>
    <Summary name="Planned profit after extras">{final===undefined||!price?"Unknown":money(price-final-extra)+" · "+pct(price-final-extra,price)}</Summary>
   </dl>
   {shares.size>0&&<small>Shared overhead is reported here for reference. The company pays it once.</small>}
   <small>Actual cost comparisons show work to date. The final estimate includes P5 labor and additional entries.</small>
   <div className="jp-buttons"><a href={projectUrl(j.id,"lines")}>Cost codes</a><a href={projectUrl(j.id,"costs")}>Recorded costs</a><a href="/admin/finance/margins">Job margins</a></div>
  </details>
 </>;
}

export function JobPlanner(ctx:PlannerProps){
 const [search,set]=useState("");
 const [id,pick]=useState(ctx.job);
 const choices=ctx.f.jobs.filter(j=>j.name.toLowerCase().includes(search.trim().toLowerCase()));
 const current=choices.find(j=>j.id===id)??choices.find(j=>ctx.f.selected.has(j.id))??choices[0];
 return <section className="jp" aria-label="Job planning">
   <div className="jp-line"><h3>Job planning</h3><Link href="/admin/finance/projects" prefetch={false}>All jobs</Link></div>
   <div className="jp-fields">
    <label>Find a job<input type="search" value={search} placeholder="Customer or project" onChange={e=>set(e.target.value)}/></label>
    <label>Project<select value={current?.id??""} onChange={e=>pick(+e.target.value)}>{choices.map(j=><option value={j.id} key={j.id}>{j.name}</option>)}</select></label>
   </div>
   {current?<JobDetail key={current.id} ctx={ctx} j={current}/>:<p>{ctx.f.jobs.length?"No matching jobs.":"No projects available. Check the QuickBooks connection."}</p>}
 </section>;
}
