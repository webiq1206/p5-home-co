import {useState} from "react";
import {money} from "./model.ts";
import {stamp,label} from "./MapChart.tsx";
import type {MapView,CashPoint,Period} from "./map-reserves.ts";
import {cashRisks,riskByMonth} from "./cash-risk.ts";
import "./cash-risk.css";

type Props={view:MapView;year:string;open:(p:Period)=>void;openDay:(day:CashPoint)=>void;
  setMinimum:()=>void;verified:boolean;missing:boolean;check:()=>void};
const date=(p:CashPoint)=>stamp(p.date,true);
export function CashRisk({view,year,open,openDay,setMinimum,verified,missing,check}:Props){
 const x=cashRisks(view,year);
 const {firstNegative,firstBelow}=x.all;
 const [allDates,expand]=useState(false);
 const days=allDates?view.days.filter(p=>p.outside<x.minimum):x.negative;
 const annual=x.year.span.start.slice(0,4);
 const partial=!x.year.span.start.endsWith("-01-01")||!x.year.span.end.endsWith("-12-31");
 const lastReceipt=view.days.findLast(p=>p.incoming);
 const first=firstNegative??firstBelow;
 const target=money(x.minimum).replace(/\.00$/,"");
 const gap=(r:typeof x.year)=>r.gap?money(r.gap)+" needed to keep "+target:"";
 if(missing)return <div className="cr" data-risk="watch"><button onClick={check}>Cash lows unavailable · Verify bank balances ›</button></div>;
 function row(r:typeof x.year,title:string,period:string){
   return <button className="cr-row" key={title} onClick={()=>open(r.span)}>
     <span>{title}<small>{period}</small></span>
     <span><b className={r.shortfall?"cr-negative":r.gap?"cr-watch":""}>{money(r.low.outside)} ›</b><small>{date(r.low)}</small></span>
     {!!r.gap&&<small className="cr-gap">{gap(r)}</small>}
   </button>;
 }
 return <section className="cr" data-risk={x.status} aria-label="Cash lows after savings">
   {first?<button className="cr-alert" onClick={()=>openDay(first)}>
      <span>{firstNegative?"First below $0":"First below "+(view.minimumSet?"minimum":"example cushion")}</span>
      <b>{money(first.outside)} · {date(first)} ›</b>
   </button>:<div className="cr-note">{!verified?"Check savings balances":x.all.low.outside===0?"Cash reaches $0":view.minimumSet?"No projected gap to minimum":"Choose a cash minimum"}</div>}
   <div className="cr-title"><strong>Lowest cash after savings</strong>
     <button onClick={setMinimum}>{view.minimumSet?"Minimum "+target:"Example "+target} ›</button>
   </div>
   {!view.minimumSet&&<p className="cr-help">No minimum set. The example only measures the gap.</p>}
   {!verified&&<p className="cr-help">Estimated until savings balances are verified.</p>}
   {row(x.near,"Next 90 days","Through "+stamp(view.near.end,true))}
   {row(x.year,annual+(partial?" remaining":""),stamp(x.year.span.start)+" to "+stamp(x.year.span.end))}
   {row(x.all,"Full forecast","Through "+stamp(view.all.end,true))}
   {(firstBelow||firstNegative)&&<details className="cr-dates">
     <summary>{x.negative.length?x.negative.length+" "+(x.negative.length===1?"day":"days")+" below $0":"Review gaps"} · See payments</summary>
     <div>
       {firstBelow&&firstNegative&&firstBelow.date!==firstNegative.date&&<button onClick={()=>openDay(firstBelow)}>First below {target} · {date(firstBelow)} ›</button>}
       {!!x.watch.length&&!!x.negative.length&&<button aria-pressed={allDates} onClick={()=>expand(!allDates)}>{allDates?"Only days below $0":"Include all days below "+target}</button>}
       {riskByMonth(x.negative.length?days:x.watch).map(group=>{
         const low=group.reduce((a,b)=>a.outside<=b.outside?a:b);
         return <details key={group[0].date}>
           <summary>{label(group[0].date)} · Low {money(low.outside)}</summary>
           {group.map(p=><button key={p.date} onClick={()=>openDay(p)}>{stamp(p.date)} <b>{money(p.outside)} ›</b></button>)}
         </details>;
       })}
     </div>
   </details>}
   {(!lastReceipt||lastReceipt.date<view.all.low.date)&&<p className="cr-help">{lastReceipt?"Last expected deposit · "+date(lastReceipt)+".":"No deposits scheduled."} Future sales without dates are excluded.</p>}
 </section>;
}
