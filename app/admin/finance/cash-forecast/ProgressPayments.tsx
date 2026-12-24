"use client";

import {useState, type ReactNode} from "react";
import {day, money, type Forecast, type Move} from "./model.ts";
import {stamp} from "./FlowChart.tsx";
import "./progress.css";

const kinds=new Set(["Client payment","Invoice","Lender draw"]);
const uncertain=new Set(["change","garage","house","lender"]);
const isPayment=(m:Move)=>m.amount>0 && kinds.has(m.kind);
const byDate=(a:Move,b:Move)=>a.date.localeCompare(b.date);

function breakdown(rows:Move[]){
 let gross=0,direct=0,credit=0,cash=0,conditional=0;
 for(const m of rows){
  const p=m.progress;
  gross+=p?.gross??m.amount;
  direct+=p?.direct??0;
  credit+=p?.credit??0;
  cash+=m.amount;
  if(p && uncertain.has(p.phase))conditional+=m.amount;
 }
 return {gross,direct,credit,cash,conditional,difference:cash-(gross-direct-credit)};
}

function Split({rows}:{rows:Move[]}){
 const {gross,direct,credit,cash,difference}=breakdown(rows);
 if(!direct&&!credit&&!difference)return null;
 return <dl className="pp-split">
  <div><dt>Full payments</dt><dd>{money(gross)}</dd></div>
  {!!direct&&<div><dt>Lender pays vendors</dt><dd>{money(-direct)}</dd></div>}
  {!!credit&&<div><dt>Already paid in advance</dt><dd>{money(-credit)}</dd></div>}
  {!!difference&&<div className="pp-caution"><dt>Difference to check</dt><dd>{money(difference)}</dd></div>}
  <div><dt>Money coming to P5</dt><dd>{money(cash)}</dd></div>
 </dl>;
}

export function ProgressPayments({f,items,goJobs}:{f:Forecast;items:(rows:Move[])=>ReactNode;goJobs:()=>void}){
 const [all,setAll]=useState(false);
 const end=all?f.end:day(f.start,90);
 const payments=f.events.filter(m=>isPayment(m)&&m.date>=f.start&&m.date<=end).sort(byDate);
 const pending=f.pending.filter(isPayment);
 const removed=f.removed.filter(isPayment);
 const {cash,conditional,difference}=breakdown(payments);
 const names=new Map(f.jobs.map(j=>[j.id,j.name]));
 const jobs=new Map<string,Move[]>();
 for(const m of payments){
  const key=m.source==="Scenario job"?m.id:String(m.job);
  const rows=jobs.get(key)??[];
  rows.push(m);
  jobs.set(key,rows);
 }
 return <section className="cp-panel pp" aria-labelledby="pp-title">
  <div className="pp-heading">
   <h2 id="pp-title">Progress payments</h2>
   <div className="pp-switch" role="group" aria-label="Payment dates">
    <button type="button" aria-pressed={!all} onClick={()=>setAll(false)}>Next 13 weeks</button>
    <button type="button" aria-pressed={all} onClick={()=>setAll(true)}>All dates</button>
   </div>
  </div>
  <div className="pp-total" aria-live="polite">
   <span>Money coming to P5<strong>{!cash&&f.incompleteReceipts?"Check dates":money(cash)}</strong></span>
   <small>{stamp(f.start)} to {stamp(end)}<br/>{payments.length} {payments.length===1?"payment":"payments"} in this plan</small>
  </div>
  {!!conditional&&<p className="pp-caution">{money(conditional)} of this amount depends on a new agreement, approval or lender payment. Check before spending it.</p>}
  {(f.incompleteReceipts||difference!==0)&&<p className="pp-caution">{difference?"Some amounts differ from the payment schedule. Check changes in this plan.":"Some payments still need a check. This total may be incomplete."}</p>}
  <Split rows={payments}/>
  {f.jobs.some(j=>j.plannedReserve&&f.selected.has(j.id))&&<details className="pp-other"><summary>How much belongs to these jobs?</summary>
    <p>These amounts are part of the bank balance. Setting money aside and using it later do not create extra payments. The amounts below use the original draw dates.</p>
    {f.jobs.map(j=>{
      const reserve=j.plannedReserve;
      if(!reserve||!f.selected.has(j.id)||(!reserve.start&&!reserve.entries.length))return null;
      const total=reserve.entries.filter(x=>x.date<=end).reduce((n,x)=>n+x.amount,reserve.start);
      return <p key={j.id}>{j.name} · {money(Math.max(0,total))} set aside by {stamp(end)}</p>
    })}
    <small>Confirm restricted funds after any date or price change before using this money.</small>
  </details>}
  {payments.length?<small className="pp-guide">Open a job to see each payment and change the date in this plan. See Income for earnings.</small>:
   <p>No client payments are scheduled in this period.</p>}
  {[...jobs].map(([key,rows])=>{
    const first=rows[0];
    const name=first.source==="Scenario job"?first.label:names.get(first.job)??"No job linked";
    return <details key={key} className="pp-job">
     <summary><span className="pp-row">
      <span>{name}<small>Next · {stamp(first.date)}{rows.length>1?" · "+money(first.amount):""}</small></span>
      <b>{money(breakdown(rows).cash)}</b>
     </span></summary>
     {rows.map(m=><div key={m.id} className="pp-payment">
      <small>{m.simulation?"What if":m.projection||(m.kind==="Invoice"?"Open invoice":m.estimated?"Estimated":"Scheduled")}{m.progress?.ref?" · "+m.progress.ref:""}</small>
      {m.progress?.condition&&<p>{m.progress.condition}</p>}
      <Split rows={[m]}/>
      {items([m])}
     </div>)}
    </details>;
   })}
  {!!(pending.length+removed.length)&&<details className="pp-other">
   <summary>Left out of the total · All dates ({pending.length+removed.length})</summary>
   {!!pending.length&&<><h3>Needs a date or a check</h3>
    <p>Check for a matching payment before adding one to the plan.</p>{items(pending)}</>}
   {!!removed.length&&<><h3>Switched off in this plan</h3>{items(removed)}</>}
  </details>}
  <button type="button" className="pp-jobs" onClick={goJobs}>Review jobs</button>
 </section>;
}
