"use client";
import {useState} from "react";
import {type Scenario,type Forecast,type Job} from "./model.ts";

export function JobDates({job,active,update}:{job:Job;active:Scenario;update:(change:Partial<Scenario>)=>void}){
 const [start,setStart]=useState(job.start),[finish,setFinish]=useState(job.finish);
 const others=(active.dates??[]).filter(a=>a.job!==job.id);
 return <details className="cp-detail"><summary>Work dates · {job.start||"Start unknown"} to {job.finish||"Finish unknown"}</summary>
  <p>Changing these dates moves planned work. Bills and customer payments with set dates stay put.</p>
  <form onSubmit={e=>{e.preventDefault();if(start&&finish>=start)update({dates:[...others,{job:job.id,start,finish}]})}}>
    <div className="fl-fields"><label>Estimated start<input required type="date" min="2000-01-01" max="2100-12-31" value={start} onChange={e=>setStart(e.target.value)}/></label>
    <label>Completion<input required type="date" min={start||"2000-01-01"} max="2100-12-31" value={finish} onChange={e=>setFinish(e.target.value)}/></label></div>
    <div className="cp-actions"><button>Use dates in plan</button>{others.length!==(active.dates??[]).length&&<button type="button" onClick={()=>update({dates:others})}>Reset dates</button>}</div>
  </form>
 </details>;
}

export function ScenarioCosts({f,scenario,update}:{f:Forecast;scenario:Scenario;update:(change:Partial<Scenario>)=>void}){
 const hidden=scenario.excludeKinds??[];
 const kinds=[...new Set([...hidden,...[...f.events,...f.removed].filter(m=>!m.job&&m.amount<0&&!m.committed&&m.source!=="QuickBooks"&&m.source!=="Reserve hold").map(m=>m.kind)])].sort();
 return <details className="cp-detail"><summary>Test overruns and overhead · {scenario.overrun||0}% extra job costs · {hidden.length} categories off</summary>
  <p>Choose how much more jobs might cost. This adds to the changes in your current plan. To test just one job, add an expense to that job.</p>
  <div className="cp-actions">{[0,5,10,15,20].map(n=><button key={n} aria-pressed={(scenario.overrun??0)===n} onClick={()=>update({overrun:n})}>+{n}%</button>)}</div>
  <p>Turn planned costs on or off. We still count bills we owe and money we’ve set aside.</p>
  <div className="cp-actions">{kinds.map(k=><button key={k} aria-pressed={!hidden.includes(k)} onClick={()=>update({excludeKinds:hidden.includes(k)?hidden.filter(v=>v!==k):[...hidden,k]})}>{k} · {hidden.includes(k)?"Off":"On"}</button>)}</div>
  <button onClick={()=>update({excludeKinds:[],overrun:0})}>Reset cost tests</button>
 </details>;
}
