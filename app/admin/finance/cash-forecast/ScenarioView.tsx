"use client";
import {useMemo} from "react";
import {money,type Forecast,type Scenario} from "./model.ts";
import {stamp} from "./FlowChart.tsx";
import {reserveCheck} from "./reserve-check.ts";
import {canCombine,combinedView,firstView} from "./scenario-view.ts";
import "./scenario-view.css";

export function ScenarioView({f,baseline,parts,cases,change,stale}:{
 f:Forecast;baseline:Forecast;parts:Scenario[];cases:Scenario[];
 change:(s:Scenario[])=>void;stale:boolean;
}){
 const result=useMemo(()=>reserveCheck(f),[f]);
 const original=useMemo(()=>f===baseline?result:reserveCheck(baseline),[f,baseline,result]);
 const {bankLow,low,limit,gap,firstReserve,firstNegative,firstUncovered,caveat}=result;
 const best=firstView(cases);
 const selected=cases.find(s=>s.id===best);
 const remaining=cases.filter(s=>s!==selected);
 const diff=gap-original.gap;
 const toggle=(s:Scenario)=>{
   const on=parts.includes(s);
   const next=on?parts.filter(item=>item!==s):[...parts,s];
   const conflict=!on&&parts.length>0&&!combinedView(next);
   return <div className="sv-row" key={s.id}>
    <button type="button" aria-label={s.name} aria-pressed={on} onClick={()=>change(conflict?[s]:next)}>
      <span className="sv-chip">{on?"On":conflict?"Solo":"Off"}</span><span>{s.name}</span>
    </button>
    {conflict&&<small>{parts.every(canCombine)&&canCombine(s)?"Same payment. Select to view this case alone.":"Select to view this case on its own."}</small>}
   </div>;
 };
 return <section className="cp-panel sv" aria-label="Cash and savings scenarios">
   <div className="cp-line"><h2>Will we have enough?</h2><span className="sv-term">Next 12 months</span></div>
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
    <div className="sv-grid">
     <div><small>Lowest bank balance</small><strong>{money(bankLow.bank)}</strong><small>{stamp(bankLow.date)} before deposits</small></div>
     <div><small>Left after job costs are set aside</small><strong>{money(low.available)}</strong><small>{stamp(low.date)} after setting aside {money(low.held)}</small></div>
     <div className={gap?"sv-warn":""}><small>Extra cash to keep our reserve</small><strong>{money(gap)}</strong><small>To keep {money(limit)} in reserve</small></div>
    </div>
    <p><b>{firstNegative?"Bank could go negative on "+stamp(firstNegative)+".":"Bank stays at or above zero on the dates shown."}</b>{" "}
     {firstUncovered&&firstUncovered!==firstNegative&&"We may lack cash for other bills starting "+stamp(firstUncovered)+". "}
     {firstReserve&&"We first dip into savings on "+stamp(firstReserve)+". "}
     {gap>0&&"The full "+money(gap)+" is the biggest gap to our goal, on "+stamp(low.date)+"."}</p>
    {parts.length>0&&<small>{diff?money(Math.abs(diff))+(diff>0?" more":" less")+" needed than in the operating plan.":"Same reserve gap as the operating plan."} This is a forecast. Confirm the work and funding before spending.</small>}
    {(stale||f.errors.length>0||f.incompleteReceipts)&&<small className="cp-bad">Some figures need review. The amounts cover scheduled items only.</small>}
    <details className="sv-explanation"><summary>How we figured this out</summary>
     <p>We subtract bills before counting deposits for the same day. On {stamp(low.date)}, {money(low.bank)} in the bank less {money(low.held)} for jobs leaves {money(low.available)}. Compare that with the {money(limit)} goal.</p>
     <p>Job money includes scheduled holds and estimated costs tied to lender payments. Other commitments may need more. Cash and savings can reach their lowest points on different days.</p>
     {caveat&&<p>{caveat}</p>}
    </details>
   </div>
 </section>;
}
