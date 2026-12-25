"use client";
import {useMemo} from "react";
import {goalOn,money,type Forecast,type Scenario,type Snapshot} from "./model.ts";
import {stamp} from "./FlowChart.tsx";
import {reserveCheck} from "./reserve-check.ts";
import {canCombine,combinedView,firstView} from "./scenario-view.ts";
import {cashBridge,lenderDelay} from "./cash-bridge.ts";
import {OfficeDetail} from "./OfficeDetail.tsx";
import "./scenario-view.css";

export function ScenarioView({snapshot,f,baseline,parts,cases,change,stale}:{
 snapshot:Snapshot;f:Forecast;baseline:Forecast;parts:Scenario[];cases:Scenario[];
 change:(s:Scenario[])=>void;stale:boolean;
}){
 const delay=useMemo(()=>lenderDelay(f),[f]);
 const bridge=useMemo(()=>cashBridge(f),[f]);
 const build=snapshot.reserveBuild;
 const result=useMemo(()=>reserveCheck(f,build?.finish),[f,build?.finish]);
 const original=useMemo(()=>f===baseline?result:reserveCheck(baseline),[f,baseline,result]);
 const {bankLow,low,limit,gap,firstReserve,firstNegative,firstUncovered,caveat,monthly,worstGoal}=result;
 const best=firstView(cases);
 const selected=cases.find(s=>s.id===best);
 const remaining=cases.filter(s=>s!==selected);
 const diff=gap-original.gap;
 const now=baseline.free;
 const funded=baseline.protectedToday-snapshot.tax;
 const finalGoal=limit-snapshot.tax;
 const billGap=Math.max(0,-bankLow.bank);
 const shortProtected=Math.max(0,baseline.protectedToday-low.available);
 const close=build?result.deadline:monthly.at(-1);
 const lastAvailable=close?close.available-snapshot.tax:null;
 const targets=[finalGoal,...(f.stretch&&f.stretch>finalGoal?[f.stretch]:[])];
 const tax=snapshot.taxBasis;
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
   <div className="cp-line"><h2>Will we have enough?</h2><span className="sv-term">Next 12 months</span></div>
   <div className={now<0?"sv-now sv-warn":"sv-now"}>
    <b>Today · {now<0?money(-now)+" more needed to protect all commitments":money(now)+" left after current commitments"}</b>
    <small>{now<0?"Hold off on extra spending. ":""}This protects all customer funds, taxes and savings already set aside. More bills may come later. Future savings are a goal.</small>
    <details className="sv-today"><summary>Check today’s numbers</summary>
     <p>Start with {money(snapshot.bank)} in the books. Set aside {money(snapshot.held)} for customers, {money(snapshot.cards)} for cards, {money(snapshot.ap+snapshot.taxDue)} for bills and taxes due, and {money(baseline.plannedHolds)} for other commitments in the next 30 days.</p>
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
    <div className="sv-grid">
     <div><small>Least money in the bank</small><strong>{money(bankLow.bank)}</strong><small>{stamp(bankLow.date)} before deposits</small></div>
     <div><small>Left after job costs are set aside</small><strong>{money(low.available)}</strong><small>{stamp(low.date)} after setting aside {money(low.held)}</small></div>
     <div className={billGap?"sv-warn":""}><small>Most we could be short on bills</small><strong>{money(billGap)}</strong><small>{billGap?"Before deposits on "+stamp(bankLow.date):"Based on the dates shown"}</small></div>
    </div>
    <p><b>{firstNegative?"Bank could go negative on "+stamp(firstNegative)+".":"Scheduled payments keep the bank at or above zero."}</b>{" "}
     {firstUncovered&&firstUncovered!==firstNegative&&"After protecting job money, we may run short on "+stamp(firstUncovered)+". "}
     {shortProtected>0&&"We need up to "+money(shortProtected)+" to protect job money, taxes and current savings. This includes any shortage on bills."}</p>
    <div className="sv-saving">
     <b>{build?"Build savings as cash allows":"Savings goal"}</b>
     <div className="sv-targets">{targets.map((amount,i)=><div key={i}>
      <small>{i?"Stretch goal":"First goal"}</small><strong>{money(amount)}</strong>
      {close&&lastAvailable!==null&&<small>{lastAvailable>=amount?"Covered in this forecast":money(amount-Math.max(0,lastAvailable))+" left to save"} by {stamp(close.date)}</small>}
     </div>)}</div>
     {close&&lastAvailable!==null&&<p>At {stamp(close.date)}, we expect {lastAvailable<0?money(-lastAvailable)+" short of covering job money and taxes":money(lastAvailable)+" left after protecting job money and taxes"}. This forecast holds today’s tax estimate constant. Actual savings and future taxes will change.</p>}
     <p>{build?(build.finish<f.start?"Review the savings goal. Its target date has passed. ":"Aim for "+stamp(build.finish)+". "):""}Protect {money(funded)} in savings and {money(snapshot.tax)} for taxes today. Cover bills and customer work before saving more.</p>
     {tax&&<details className="sv-block"><summary>Where the tax estimate comes from</summary>
      <p>Year-to-date net income · {snapshot.ytd===null?"Check the report":money(snapshot.ytd)} ({tax.source}). We multiply positive income by {Number((100*tax.rate).toFixed(4))}% for a planning estimate of {money(tax.calculated)}.</p>
      <p>The tax account shows {money(tax.book)}. We protect the larger amount once. {tax.confirmed?"":"The CPA still needs to confirm the rate."} Check estimated payments and last year’s unpaid taxes separately. This is not a tax bill.</p>
     </details>}
     {firstReserve&&<p>We could fall behind the goal on {stamp(firstReserve)}. {gap>0&&"At most, we’d be "+money(gap)+" below the goal on "+stamp(worstGoal.date)+". "}This includes any shortage on bills. Count it once.</p>}
     {!gap&&<small>These dates leave room for the first savings goal. Check that deposits have cleared before moving money.</small>}
     <details className="sv-block"><summary>See monthly savings targets</summary>
      <p>{build?"The goal rises in 12 monthly steps, including savings already set aside. ":""}Taxes are protected the whole time. If cash is tight, pause new savings. No money moves automatically.</p>
      {monthly.map(m=><div className="cp-line" key={m.date}>
       <span>{stamp(m.date)}<small>After job money and taxes · {money(m.available-snapshot.tax)}</small></span>
       <b>Goal {money(m.goal-snapshot.tax)}{f.stretch&&<small>Stretch {money(goalOn(snapshot,f.stretch,m.date)-snapshot.tax)}</small>}<small>{m.short?money(m.short)+" below goal":"Goal covered at close"}</small></b></div>)}
      <p>Each row shows the closing balance for the last day shown that month. Bills can leave us with less earlier in the day or month.</p>
     </details>
    </div>
    {parts.length>0&&<small>{diff?money(Math.abs(diff))+(diff>0?" more":" less")+" needed to reach the savings goal than in the operating plan.":"Same savings gap as the operating plan."} Confirm the work and funding before spending.</small>}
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
    {delay&&bridge.matches&&<details className="sv-delay">
      <summary>What if lender payments are 30 days late?{delay.first&&" · Short on "+stamp(delay.first)}</summary>
      <p>We moved {money(delay.amount)} in payments on lender-funded jobs back 30 days and kept every bill on its current date. This is a test. It does not change your plan.</p>
      <p>The bank could reach <b>{money(delay.lowest)}</b> on {stamp(delay.date)} before deposits. This only checks the bank balance. It does not protect the reserve or other jobs’ money.</p>
      <p>Get the lender’s draw dates in writing. Confirm who receives each payment before ordering materials or scheduling the next trade.</p>
    </details>}
    <details className="sv-jobs"><summary>What each job covers for P5 office work</summary>
     <p>Check each job’s hours and rate. These amounts help pay for owner time. Counting them again as deposits would overstate cash.</p>
     {f.jobs.map(job=><details className="sv-block" key={job.id}><summary>{job.name} · {job.officePlan?(job.officePlan.draft?"Draft ":"Budget ")+money(job.officePlan.total):"Check hours"}{!f.selected.has(job.id)&&" · Outside this plan"}</summary>
       <OfficeDetail job={job}/>
     </details>)}
    </details>
    <details className="sv-explanation"><summary>How we figured this out</summary>
     <p>We subtract bills before counting deposits for the same day. On {stamp(low.date)}, {money(low.bank)} in the bank less {money(low.held)} for jobs leaves {money(low.available)}. We compare each day with its own target. On {stamp(worstGoal.date)}, the target including taxes is {money(worstGoal.goal)} and the plan leaves {money(worstGoal.available)} after job costs are protected.</p>
     <p>Job money includes scheduled holds and estimated costs tied to lender payments. Other commitments may need more. Cash and savings can reach their lowest points on different days.</p>
     {caveat&&<p>{caveat}</p>}
    </details>
   </div>
 </section>;
}
