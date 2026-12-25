"use client";
import {useRef,useState, type ReactNode} from "react";
import {stamp} from "./FlowChart.tsx";
import {money,periods,sum,type Forecast,type Move,type Snapshot} from "./model.ts";
import {projectUrl,stages,type ForecastJob,type Stage} from "./projects.ts";

type Items = (list:Move[])=>ReactNode;
const label=(key:string, format:"long"|"short"="long")=>new Date(key+"-01T12:00:00Z")
 .toLocaleDateString("en-US",{month:format,year:"numeric",timeZone:"UTC"});
const short=(amount:number)=>new Intl.NumberFormat("en-US",{style:"currency",currency:"USD",notation:"compact",maximumFractionDigits:1}).format(amount/100);

export function Monthly({f,items,base}:{f:Forecast;items:Items;base:Forecast}){
 const months=periods(f.days,"Month");
 const [index,select]=useState(0);
 const summary=useRef<HTMLDivElement>(null);
 const viewMonth=(i:number)=>{
   select(i);
   requestAnimationFrame(()=>{
     const el=summary.current;
     if(!el)return;
     el.focus({preventScroll:true});
     if(el.getBoundingClientRect().bottom>window.innerHeight || el.getBoundingClientRect().top<64)
        el.scrollIntoView({block:"center"});
   });
 };
 const active=Math.min(index,months.length-1);
 const start=Math.floor(active/6)*6;
 const group=months.slice(start,start+6);
 const max=Math.max(1,...group.flatMap(m=>[m.incoming,m.outgoing]));
 const row=months[active], delta=row.cash-periods(base.days,"Month")[active].cash;
 const low=f.days.filter(d=>d.date.startsWith(row.label)).reduce((a,b)=>b.low<a.low?b:a);
 const known=row.items.filter(m=>m.source==="QuickBooks"||m.committed);
 return <section className="cp-panel cp-monthly" aria-label="Monthly cash flow">
  <div className="cp-line"><h2>Monthly cash flow</h2>
   <select aria-label="View month" value={active} onChange={e=>select(+e.target.value)}>{months.map((m,i)=>
    <option key={m.label} value={i}>{label(m.label)}</option>)}</select>
  </div>
  <div className="cf-key"><span>Money in</span><span>Money out</span><small>Scale to {short(max)}</small></div>
  <div className="cf-bars" role="group" aria-label="Select a month to see its payments">
   {group.map((m,i)=><button key={m.label} aria-pressed={m===row} onClick={()=>viewMonth(start+i)}
    aria-label={label(m.label)+", money in "+money(m.incoming)+", money out "+money(m.outgoing)+", change "+money(m.incoming-m.outgoing)+", left at the end "+money(m.cash)}>
    <span>{label(m.label,"short")}</span>
    <span className="cf-tracks" aria-hidden="true"><i style={{width:100*m.incoming/max+"%"}}/><i style={{width:100*m.outgoing/max+"%"}}/></span>
    <span>{short(m.incoming)}<br/>{short(m.outgoing)}</span>
    <span className={m.cash<(m.goal??f.floor)?"cp-bad":""}><small>At the end</small>{money(m.cash)}</span>
   </button>)}
  </div>
  <div className="cp-line"><button aria-label="Previous six months" disabled={!start} onClick={()=>select(start-6)}>Earlier</button>
   <small>{start+1} to {start+group.length} of {months.length}</small>
   <button aria-label="Next six months" disabled={start+6>=months.length} onClick={()=>select(start+6)}>Later</button></div>
  <div ref={summary} tabIndex={-1} className="cf-target" aria-live="polite" aria-atomic="true">
   <h3>{label(row.label)}{active===0?" from today":active===months.length-1?" through "+f.end:""}</h3>
   <div className="cf-totals">{[["Money in",row.incoming],["Money out",row.outgoing],["In minus out",row.incoming-row.outgoing],["Left at the end",row.cash]].map(([title,n])=>
    <div key={title}><small>{title}</small><b className={Number(n)<0?"cp-bad":""}>{money(Number(n))}</b></div>)}</div>
   <p className={low.low<(low.goal??f.floor)?"cp-bad":""}>We start with {money(row.opening)}. On {stamp(low.date)}, before deposits, we may {low.low<0?"be short by ":"have as little as "}<span className="cf-amount">{money(Math.abs(low.low))}</span>.{low.low<(low.goal??f.floor)?" That’s "+money((low.goal??f.floor)-low.low)+" below our savings and tax goal.":""}</p>
   {base!==f&&<p>Change in money left vs. the original plan <b className="cf-amount">{money(delta)}</b></p>}
  </div>
  <details className="cp-detail" key={row.label}><summary>View {row.items.length} scheduled items</summary>
   <p>Open bills, invoices and firm plans account for {money(sum(known.filter(m=>m.amount>0)))} in and {money(-sum(known.filter(m=>m.amount<0)))} out. Dates are estimates until the payments go through.</p>
   {items(row.items)}
  </details>
 </section>
}

export function Corrections({f,inspect,items,plans}:{f:Forecast;inspect:(id:number)=>void;items:Items;plans:()=>void}){
 const [count,show]=useState(5);
 if(!f.issues.length)return null;
 return <details className="cp-alert cf-fixes"><summary>Review {f.issues.length} cash flow {f.issues.length===1?"item":"items"}</summary>
  <p>Largest amounts first. Select a payment to change its date, then save the plan.</p>
  {f.issues.slice(0,count).map((issue,i)=>{
    const job=f.jobs.find(j=>j.id===issue.job);
    return <div className="cf-fix" key={(issue.move?.id??issue.job)+":"+i}>
     {job&&<small>{job.name}</small>}
     {issue.move?items([issue.move]):<div className="cp-line"><span>{issue.title}</span><b>{issue.amount?money(issue.amount):"Unknown"}</b></div>}
     <small>{issue.detail}</small>
     {issue.link?<a href={issue.link}>{issue.action}</a>:issue.action?<button onClick={plans}>{issue.action}</button>:!issue.move&&job?<button onClick={()=>inspect(job.id)}>Review project</button>:null}
    </div>
  })}
  {count<f.issues.length&&<button onClick={()=>show(count+10)}>Show more</button>}
 </details>
}

export function JobSelection({job:j,selected,change,toggle,reset,disabled}:{
 job:ForecastJob;selected:boolean;change:(stage:Stage)=>void;toggle:()=>void;reset:()=>void;disabled:boolean;
}){
 const locked=j.stage==="Cancelled"||j.stage==="Completed";
 return <div className="cf-job">
  <div className="cp-line"><span><b>{selected?"Included":locked?"Only open bills and payments":"Future work excluded"}</b>
   <small>P5 status · {j.status}{j.accepted?" · Estimate accepted":""}{j.reviewed?" · Finance reviewed":""}</small></span>
   {!locked&&<button disabled={disabled} onClick={toggle}>{selected?"Exclude in scenario":"Include in scenario"}</button>}
  </div>
  <label>Forecast status
   <select value={j.stage} onChange={e=>change(e.target.value as Stage)}>{stages.map(s=><option key={s} value={s}>{s==="Cancelled"?"Cancelled or lost":s}</option>)}</select>
  </label>
  <small>Active and Upcoming confirm a signed scope for all plans. This setting only changes the forecast.</small>
  {(j.reviewed||j.stale)&&<button onClick={reset}>Use source status</button>}
  <div className="cp-actions">
   <a href={projectUrl(j.id,"payments")}>Payment schedule</a>
   <a href={projectUrl(j.id,"setup")}>Dates and contract</a>
   <a href={projectUrl(j.id,"lines")}>Budget lines</a>
  </div>
 </div>
}
export function SourceCheck({d,f}:{d:Snapshot;f:Forecast}){
 const held=sum(f.pending.filter(m=>m.kind==="Invoice"&&m.source==="QuickBooks"));
 return <small className="cf-source">{f.selected.size} jobs in the plan · {d.jobs.length} total job records.
  {d.progressDate&&" Draw assumptions from "+d.progressDate+". Posted invoices update separately."}
  {held>0?" "+money(held)+" still needs a date for when we’ll get paid.":""}</small>
}
