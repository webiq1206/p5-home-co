import {useState} from "react";
import type {Forecast} from "./model.ts";
import {stamp} from "./MapChart.tsx";
import {CombinedBudget} from "./CombinedBudget.tsx";
import {phaseKey,switchProject,type ProjectChoices,type ProjectView} from "./project-selection.ts";
import "./project-selection.css";

type Props={
 selection:ProjectView;
 onChange:(choices:ProjectChoices)=>void;
 forecast?:Forecast;
};

export function ProjectSelection({selection,onChange,forecast}:Props){
 const [search,find]=useState("");
 const {rows,closed,off,proposals}=selection;
 const total=rows.length,active=rows.filter(j=>j.stage!=="Potential");
 const visible=total>8&&search.trim()?rows.filter(j=>j.name.toLowerCase().includes(search.trim().toLowerCase())):rows;
 const first=new Map<number,string>(),deposits=new Set<string|number>();
 for(const m of forecast?.events??[]){
   if(!m.job||!m.amount||m.issuedOn||m.source==="Issued payment")continue;
   if(!first.has(m.job))first.set(m.job,(m.amount>0?"Deposit ":"Payment due ")+stamp(m.date,true));
   if(m.amount>0){
     deposits.add(m.job);
     if(m.optionalScope)deposits.add(phaseKey(m.job,m.progress?.phase??m.planPhase??"construction"));
   }
 }
 function toggle(key:string){onChange(switchProject(selection,key))}
 return <section className="pj-pick" aria-label="Choose projects">
   <p>Only the forecast changes. Recorded invoices, bills and commitments stay in.</p>
   <div className="pj-head">
    <strong>{active.length>0&&<span>{active.filter(j=>j.on).length} of {active.length} {active.length===1?"project":"projects"} on</span>}
      {proposals+off>0&&<span>{proposals} of {proposals+off} {proposals+off===1?"proposal":"proposals"} on</span>}</strong>
    <button type="button" disabled={!Object.keys(selection.choices).length} onClick={()=>onChange({})}>Reset selections</button>
   </div>
   {total>8&&<label>Find a project<input type="search" value={search} onChange={e=>find(e.target.value)}/></label>}
   {!visible.length&&<p>{total?"No matching projects.":"No open projects or proposals."}</p>}
   {visible.map(j=>{
    const next=first.get(j.id);
    const timing=j.stage==="Potential"&&!deposits.has(j.id)?"No deposits scheduled":next??"No payments scheduled";
    const status=j.stage==="Potential"?"Proposal":j.stage==="Upcoming"?"Upcoming project":"Active project";
    return <div key={j.key} className="pj-job">
      <button type="button" className="pj-switch" role="switch" aria-checked={j.on} aria-label={"Include "+j.name}
       onClick={()=>toggle(j.key)}>
       <span><b>{j.name}</b><small>{status}{j.on&&forecast?" · "+timing:""}</small></span>
       <span className="pj-state" aria-hidden="true">{j.on?"On":"Off"}</span>
      </button>
      {j.note&&<p className="pj-note">{j.note}</p>}
      {j.parts.length>0&&<div className="pj-parts">
       <strong>{j.on?"Proposed work":"Turn on this project to try proposed work"}</strong>
       {j.parts.map(p=><button type="button" key={p.key} className="pj-switch" role="switch" disabled={!j.on}
        aria-label={"Include "+j.name+" "+p.title} aria-checked={p.on} onClick={()=>toggle(p.key)}>
         <span>{p.title}{p.on&&forecast&&!deposits.has(p.key)&&<small>No deposits scheduled</small>}</span>
         <span className="pj-state" aria-hidden="true">{p.on?"On":"Off"}</span>
       </button>)}
      </div>}
      <CombinedBudget job={selection.d.jobs.find(job=>job.id===j.id)} selected={j.parts.filter(p=>p.on).map(p=>p.phase)}/>
    </div>;
   })}
   {closed.length>0&&<details><summary>Closed or canceled projects ({closed.length})</summary>
    <p>Only existing obligations remain in the forecast.</p>
    <ul>{closed.map(j=><li key={j.id}>{j.name}</li>)}</ul>
   </details>}
 </section>;
}
