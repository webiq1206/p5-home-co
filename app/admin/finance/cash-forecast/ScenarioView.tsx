"use client";
import {useMemo} from "react";
import {money,type Forecast,type Scenario,type Snapshot} from "./model.ts";
import {stamp} from "./FlowChart.tsx";

import {canCombine,combinedView,firstView} from "./scenario-view.ts";
import {cashBridge} from "./cash-bridge.ts";
import {OfficeDetail} from "./OfficeDetail.tsx";
import "./scenario-view.css";

export function ScenarioView({snapshot,f,baseline,parts,cases,change,stale}:{
 snapshot:Snapshot;f:Forecast;baseline:Forecast;parts:Scenario[];cases:Scenario[];
 change:(s:Scenario[])=>void;stale:boolean;
}){

 const bridge=useMemo(()=>cashBridge(f),[f]);
 const now=baseline.free;
 const funded=baseline.protectedToday-snapshot.tax;
 const best=firstView(cases);
 const selected=cases.find(s=>s.id===best);
 const remaining=cases.filter(s=>s!==selected);
 const extras=parts.flatMap(s=>s.entries).filter(e=>f.events.some(m=>m.id===e.id||m.id.startsWith(e.id+"@")));
 const shared=parts.flatMap(s=>s.changes);
 const toggle=(s:Scenario)=>{
   const on=parts.includes(s);
   const next=on?parts.filter(item=>item!==s):[...parts,s];
   const conflict=!on&&parts.length>0&&!combinedView(next);
   return <div className="sv-row" key={s.id}>
    <button type="button" aria-label={s.name} aria-pressed={on} onClick={()=>change(conflict?[s]:next)}>
      <span className="sv-chip">{on?"On":conflict?"Solo":"Off"}</span><span>{s.name}</span>
    </button>
    {conflict&&<small>{parts.every(canCombine)&&canCombine(s)&&s.changes.some(c=>shared.some(b=>b.id===c.id))?"Same payment. Select to view this case alone.":"Select to view this case on its own."}</small>}
   </div>;
 };
 return <section className="cp-panel sv" aria-label="Cash and savings scenarios">
   <div className="cp-line"><h2>Compare payment schedules</h2><span className="sv-term">Next 12 months</span></div>
   <div className={now<0?"sv-now sv-warn":"sv-now"}>
    <b>Today · {now<0?money(-now)+" more needed to protect all commitments":money(now)+" left after current commitments"}</b>
    <small>{now<0?"Hold off on extra spending. ":""}This protects all customer funds, taxes and savings already set aside. More bills may come later. Future savings are a goal.</small>
    <details className="sv-today"><summary>Check today’s numbers</summary>
     <p>Start with {money(snapshot.bank)} in the books. Set aside {money(baseline.customerFunds.opening)} for customers, {money(snapshot.cards)} for cards, {money(snapshot.ap+snapshot.taxDue)} for bills and taxes due, and {money(baseline.plannedHolds)} for other commitments in the next 30 days.</p>
     <p>Keep {money(funded)} in protected savings and {money(snapshot.tax)} for estimated taxes. That leaves {money(now)} in the operating plan. Switching scenarios does not change today’s check.</p>
    </details>
   </div>
   {cases.length>0&&<>
    {selected&&toggle(selected)}
    <div className="sv-tools">
     <button type="button" aria-pressed={!parts.length} onClick={()=>change([])}>Operating plan</button>
     {selected&&<button type="button" onClick={()=>change([selected])}>Best case only</button>}
    </div>
    {!!remaining.length&&<details className="sv-switches">
      <summary>Test other scenarios · {remaining.filter(s=>parts.includes(s)).length} on</summary>
      <small>Turn on more than one to see their combined effect. Solo opens one plan at a time.</small>
      {remaining.map(toggle)}
    </details>}
   </>}
   <div aria-live="polite" aria-atomic="true">
    <p className="sv-caption">{parts.length?parts.map(s=>s.name).join(" + "):"Operating plan · Current expected dates and costs"}</p>
    {extras.length>0&&<details className="sv-proposed">
     <summary>Payments added for this test · {extras.length}</summary>
     {extras.map(e=><p key={e.id}>{e.label} · {stamp(e.date)} · {e.repeat} · <b>{money(e.amount)}</b></p>)}
     <small>These are proposals only. Confirm terms before relying on them.</small>
    </details>}
    <p>This view explains changes to the bank balance. Check the CFO summary for taxes, job money and savings.</p>
    {(stale||f.errors.length>0||f.incompleteReceipts)&&<small className="cp-bad">Some figures need review. The amounts cover scheduled items only.</small>}
    {bridge.conditional>0&&<p className="sv-warn sv-risk"><b>{money(bridge.conditional)} depends on approvals or funding.</b> Check lender payments, changes and future construction before committing to expenses.</p>}
    {!bridge.matches?<p className="cp-bad">The next 12 months do not match the daily balances. Check the date range and payment plan.</p>:
     <details className="sv-bridge">
      <summary>{bridge.change===0?"Why cash stays the same":"Why cash "+(bridge.change<0?"falls":"rises")+" by "+money(Math.abs(bridge.change))}</summary>
      <p>{stamp(f.start)} to {stamp(bridge.through)} · Open a row to see where the money goes.</p>
      <div className="cp-line"><b>Starting bank balance in QuickBooks</b><b>{money(bridge.opening)}</b></div>
      {bridge.lines.map(line=><details className="sv-block" key={line.name}><summary><span>{line.name}</span><b>{money(line.amount)}</b></summary>
       {line.reasons.map(([reason,value])=><div key={reason} className="cp-line"><span>{reason}</span><b>{money(value)}</b></div>)}
      </details>)}
      <div className="cp-line"><b>Change in cash</b><b>{money(bridge.change)}</b></div>
      <div className="cp-line"><b>Bank balance at the end</b><b>{money(bridge.ending)}</b></div>
      <p>We subtract payments already sent if the books have yet to show them. Do not pay them again.</p>
      <p>A job can make a profit while cash goes down. Earlier deposits are in the starting balance. The bills they pay can come later. Our share for office work is already in client payments.</p>
     </details>}
    <details className="sv-jobs"><summary>What each job covers for P5 office work</summary>
     <p>Check each job’s hours and rate. These amounts help pay for owner time. Counting them again as deposits would overstate cash.</p>
     {f.jobs.map(job=><details className="sv-block" key={job.id}><summary>{job.name} · {job.officePlan?(job.officePlan.draft?"Draft ":"Budget ")+money(job.officePlan.total):"Check hours"}{!f.selected.has(job.id)&&" · Outside this plan"}</summary>
       <OfficeDetail job={job}/>
     </details>)}
    </details>
   </div>
 </section>;
}
