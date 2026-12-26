"use client";

import {useEffect,useState} from "react";
import {assumptions,day,money,month,views,type Book,type Forecast,type Move,type Snapshot,type Mode,type Scenario} from "./model.ts";
import {cashWindow,percent,revenueGoal,type WindowUnit,type Tracker} from "./insights.ts";
import {compareTracker,logFinanceExport} from "./actions.ts";
import {forecastAmountBasis,incomeFor,receiptChecks} from "./income.ts";
import {FlowChart,stamp} from "./FlowChart.tsx";
import {LensDetails,Stat,show} from "./LensDetails.tsx";
import type {FinancialDetails} from "./sources.ts";

type Section=Parameters<typeof import("./reports.ts").exportFinance>[1]["sections"][number];
type Props={d:Snapshot; f:Forecast; detail:FinancialDetails|null; book:Book; mode:Mode; scenario?:Scenario;
  inspect:(job:number)=>void; viewer?:number; items:(rows:Move[])=>React.ReactNode; provisional:boolean};
const spans=["13 weeks","12 months","All dates","Custom"] as const;
type Span=typeof spans[number];
function niceTime(s:string){return s?new Date(s).toLocaleString("en-US",{timeZone:"America/Boise"})+" MT":"Unavailable"}
export function FinanceLens({d,f,detail,book,mode,scenario,viewer,items,inspect,provisional}:Props){
 const [tracker,setTracker]=useState<Tracker|null>(null),[compare,switchSource]=useState(false);
 const [priorRange,remember]=useState([f.start,f.end]);
 const [waiting,wait]=useState(false),[notice,tell]=useState("");
 const [span,setSpan]=useState<Span>("13 weeks"),[unit,setUnit]=useState<WindowUnit>("Week");
 const [start,from]=useState(f.start),[finish,until]=useState(f.end),[selected,select]=useState(0);
 const [target,setTarget]=useState("18");
 const key="finance-window-v1:"+viewer;
 useEffect(()=>{
  const id=requestAnimationFrame(()=>{
   try{
    const pref=JSON.parse(localStorage.getItem(key)??"null");
    if(pref&&views.includes(pref.unit)&&spans.includes(pref.span)){
      setSpan(pref.span);setUnit(pref.unit);
      if(pref.span==="Custom"&&pref.start>=f.start&&pref.finish<=f.end&&pref.finish>=pref.start){from(pref.start);until(pref.finish)}
    }
   }catch{}
  });
  return ()=>cancelAnimationFrame(id);
 },[key,f.start,f.end]);
 function saveView(){
   try{localStorage.setItem(key,JSON.stringify({span,unit,start,finish}));tell("Saved this date view on this device.")}
   catch{tell("This browser does not allow saved views.")}
 }
 async function load(){
   wait(true);tell("");
   try{
    const source=await compareTracker();
    if(!source)throw Error();
    if(!compare)remember([start,finish]);
    setTracker(source);switchSource(true);select(0);
    const lo=source.days[0].date,hi=source.days.at(-1)!.date;
    if(start<lo||finish>hi||start>finish){from(lo);until(hi);tell("The previous dates fall outside this workbook. Showing the full tracker range.")}
   }catch{setTracker(null);switchSource(false);tell("The Google tracker could not be verified. Check Drive access and the daily balances. Only the dashboard plan is shown.")}
   finally{wait(false)}
 }
 const sheet=compare?tracker:null;
 const days=sheet?.days??f.days,first=days[0].date,last=days.at(-1)!.date;
 const a=span==="Custom"?start:first;
 const b=span==="Custom"?finish:span==="13 weeks"?day(first,90):span==="12 months"?day(month(first,12),-1):last;
 const view=a>=first&&b<=last&&b>=a?cashWindow(days,a,b,unit):null;
 const index=Math.min(selected,(view?.rows.length??1)-1);
 const row=view?.rows[index];
 const name=sheet?"Tracker projection":(scenario?.name??book.base.name)+" · "+mode+(d.selectedDelay?" · ICCU +"+d.selectedDelay+" days":"");
 const params=assumptions(d,book.rules,book.budget,book.decisions);
 const plan=view&&!sheet?incomeFor(f,scenario,a,b,mode,book.rules):null;
 const checks=receiptChecks(f);
 const goalsReady=plan?.earningsComplete&&!provisional&&!plan.issues.length;
 const goal=plan&&goalsReady&&target!==""?revenueGoal(plan.expenses,params.gross,Number(target),plan.revenue,plan.net):null;
 const exportReport=async(format:"pdf"|"xlsx",sections:Section[],note:string)=>{
   wait(true);tell("Preparing report…");
   try{
    const source=sections[0]?.title==="Cash outlook"?(sheet?"tracker":"cash"):"detail";
    if(!await logFinanceExport(format,d.evidence?.revision??"unknown",source,!!provisional)){
      tell("The export could not be logged. Check your Finance access and try again.");return;
    }
    const {exportFinance}=await import("./reports.ts");
    await exportFinance(format,{name:sections[0]?.title==="Cash outlook"?name:"Financial detail",period:note,notes:[
      "QuickBooks sync "+niceTime(d.sync)+"."+(provisional?" Some numbers still need a check.":""),
      ...(sections[0]?.title==="Cash outlook"?[
        "All cash dates are estimates, including dates based on QuickBooks due dates. Only payments posted in QuickBooks count as actual.",
        "Contract prices can be fixed while individual lender draws and future costs are estimates. Open invoices and bills show outstanding amounts."
      ]:[]),
      "Money in and out tracks cash. Profit depends on the work earned. We count bills before deposits each day. A negative balance means we need more cash.",
      ...(sheet&&sections[0]?.title==="Cash outlook"?["Tracker read "+niceTime(sheet.readAt)+". Money left includes changes in how much we set aside."]:[]),
      ...(d.integrityChecks??[]),...d.warnings,...f.errors,...f.issues.map(x=>x.title+" · "+x.detail)
    ],sections});tell("Report prepared. Keep financial exports private.");
   }catch{tell("Report could not be created. Try a shorter date range.")}
   finally{wait(false)}
 };
 function exportWindow(format:"pdf"|"xlsx"){
   if(!view)return;
   void exportReport(format,[
    {title:"Cash outlook",headers:["From","Start","Money in","Money out","Set aside (+)","Est. day with least cash","Least left","End"],rows:view.rows.map(r=>[r.date,r.opening,r.incoming,r.outgoing,r.opening+r.incoming-r.outgoing-r.cash,r.lowDate,r.low,r.cash])},
    {title:"Schedule",headers:["Estimated cash date","Project","Item","Category","Source","Amount based on","Amount"],rows:view.rows.flatMap(r=>r.items.map(m=>[m.date,m.source==="Scenario job"?m.label:f.jobs.find(j=>j.id===m.job)?.name??"",m.label,m.kind,m.source,forecastAmountBasis(m),m.amount]))}
   ],unit+" · "+a+" to "+b);
 }
 const lowIndex=view?.rows.findIndex(r=>r.lowDate===view.low.date)??0;
 const firstShort=view&&view.low.low<0?days.find(r=>r.date>=view.from&&r.date<=view.through&&r.low<0):undefined;
 return <section className="cp-panel fl" aria-label="Company finances">
   <div className="cp-line"><h2>Cash flow</h2><div className="fl-quick">{spans.map(s=><button key={s} aria-pressed={span===s}
    onClick={()=>{setSpan(s);select(0);if(s==="13 weeks")setUnit("Week");if(s==="12 months"||s==="All dates")setUnit("Month");if(s==="Custom"){from(first);until(last)}}}>{s}</button>)}</div></div>
   <div className="fl-top">
     <span><b>{name}</b><small>{stamp(a)} to {stamp(b)} · {sheet?"Left after set-asides":"Bank balance before protected funds"}</small></span>
     <select aria-label="Group cash flow" value={unit} onChange={e=>{setUnit(e.target.value as WindowUnit);select(0)}}>{views.map(v=><option key={v}>{v}</option>)}</select>
   </div>
   <small>Dates are estimates until payments post. The bank chart uses the selected schedule. See the CFO check for delayed ICCU draws, customer funds and future tax estimates.</small>
   {span==="Custom"&&<div className="fl-fields"><label>From<input type="date" min={first} max={last} value={start} onChange={e=>{from(e.target.value);select(0)}}/></label>
    <label>Through<input type="date" min={first} max={last} value={finish} onChange={e=>{until(e.target.value);select(0)}}/></label></div>}
   {sheet&&<div className="fl-alert"><b>Tracker only · read {niceTime(sheet.readAt)}</b>
    <p>This chart uses the Google sheet and leaves out money set aside for jobs. To test a change, switch back to the dashboard plan.</p>
    <button onClick={()=>{switchSource(false);select(0);from(priorRange[0]);until(priorRange[1])}}>Back to dashboard plan</button></div>}
   {!view||!row?<p role="alert">Choose a valid range from {first} through {last}.</p>:<>
    <div className="fl-stats fl-head">
     <Stat title="Money in" n={view.incoming}/><Stat title="Money out" n={view.outgoing}/><Stat title="Money in minus out" n={view.net}/><Stat title="Left at the end" n={view.close}/>
    </div>
    <button className={"fl-low "+(view.low.low<(sheet?0:view.low.goal??f.floor)?"fl-risk":"")} onClick={()=>select(lowIndex)}>
     <span>{view.low.low<0?"Most extra cash we may need":"Least money we may have"} · {stamp(view.low.date)}</span><strong>{money(Math.abs(view.low.low))} ›</strong>
    </button>
    <small>We count bills before deposits each day. {firstShort?
      "We may first run short on "+stamp(firstShort.date)+". We’d need "+money(-firstShort.low)+" more that day to cover bills.":
      !sheet&&view.low.low<(view.low.goal??f.floor)?"We may still cover bills, but we’d fall "+money((view.low.goal??f.floor)-view.low.low)+" below the bank target before additional holds.":
      provisional||sheet?"Check all costs and dates before you count on this money.":"Scheduled bills fit in the bank balance. Check the CFO estimate before spending."}</small>
    <FlowChart rows={view.rows} index={index} onPick={select} through={view.through} floor={sheet?null:f.floor}/>
    <div className="fl-focus">
      <div className="cp-line"><strong>{stamp(row.date)}{unit!=="Day"?" to "+stamp(view.rows[index+1]?day(view.rows[index+1].date,-1):b):""}</strong>
       <small>Starting money {money(row.opening)}</small></div>
      <div className="fl-stats"><Stat title="Money in" n={row.incoming}/><Stat title="Money out" n={row.outgoing}/><Stat title={row.low<0?"Most extra cash needed":"Least money left"} n={Math.abs(row.low)} note={stamp(row.lowDate)+" before deposits"}/><Stat title="Left at the end" n={row.cash}/></div>
      {sheet&&<small>Change in money set aside · {money(row.opening+row.incoming-row.outgoing-row.cash)}. A minus sign here means we freed up money.</small>}
      <details className="cp-detail" key={name+row.date+unit}><summary>{sheet?"See daily totals":"Review payments and move dates"} · {row.items.length}</summary>
      {sheet?row.items.map(m=><div className="cp-line" key={m.id}><span>Estimated {m.date} · {m.label}</span><b>{money(m.amount)}</b></div>):items(row.items)}
      </details>
    </div>
    <details className="fl-expand"><summary>How much are we spending? <span>{money(view.week)} per week</span></summary>
      <p>We expect to pay {money(view.week)} a week or {money(view.month)} a month on average. That includes one-time costs and regular bills.</p>
      <p>We start with {money(view.open)}, take in {money(view.incoming)} and pay {money(view.outgoing)}.{sheet&&view.changeInHolds!==0?" We also "+(view.changeInHolds>0?"set aside ":"free up ")+money(Math.abs(view.changeInHolds))+".":""} That leaves {money(view.close)}.</p>
      <p>Each dot covers only the dates you picked. Weeks start on Monday.</p>
    </details>
    {plan&&<details className="fl-expand"><summary>How much work do we need? <span>{goal?money(goal.breakEven)+" to cover costs":"Check the plan"}</span></summary>
      <p>This plan assumes our regular costs stay the same. {params.gross?"For every $100 in new work, we expect to keep "+money(Math.round(params.gross*100))+" after job costs.":"Check how much we keep after job costs."} Clients may pay later.</p>
      <div className="fl-stats"><Stat title="Expected client payments" n={plan.clientCash} note="Included in money in"/>
        <Stat title="Estimated sales" n={plan.earningsComplete?plan.revenue:null}/>
        <Stat title="Gross profit" n={plan.earningsComplete?plan.profit:null} note={plan.earningsComplete?percent(plan.profit,plan.revenue):undefined}/>
        <Stat title="Estimated operating costs" n={plan.expenses}/>
        <Stat title="Net profit" n={plan.earningsComplete?plan.net:null} note={plan.earningsComplete?percent(plan.net,plan.revenue):undefined}/></div>
      {!plan.earningsComplete&&<p className="cp-bad">We can show payments before we know the profit. Check job amounts and dates in <a href="#income">Income</a>.</p>}
      {checks.conditional>0&&<p>Across the full plan, {money(checks.conditional)} depends on work or payments you still need to confirm.</p>}
      <label>Target net margin (%)<input type="number" min="0" max="100" step=".01" value={target} onChange={e=>setTarget(e.target.value)}/></label>
      <p>Extra sales needed to reach our goal · <strong>{!goalsReady?"Check the plan first":goal?.additional===null?"New work needs a higher margin":show(goal?.additional??null)}</strong></p>
      <small>To break even, we divide regular costs by the share of sales left after job costs. For extra sales, we divide the profit we still need by the share left after job costs and our profit goal. {plan.earningsComplete&&<>We add back {money(plan.office)} of office time so we count it only once.</>}</small>
      {(provisional||plan.issues.length>0)&&<p className="cp-bad">Planning estimate only. Review costs, timing and missing scope in Income before making a commitment.</p>}
    </details>}
   </>}
   <details className="fl-expand"><summary>Compare the Google tracker <span>Never added to QuickBooks</span></summary>
    <p>Load the sheet to compare job totals and see its cash plan above. This leaves QuickBooks, the sheet and the advisor’s plan unchanged.</p>
    <button disabled={waiting} onClick={load}>{waiting?"Working…":"Load tracker chart"}</button>
    {tracker&&<>
     <div className="fl-stats"><Stat title="Sheet starting cash" n={tracker.cash}/><Stat title="Deposits excluded" n={tracker.unknown}/><Stat title="Card payoffs" n={tracker.cards}/><Stat title="Customer money set aside" n={tracker.held}/></div>
     <p>Sheet starting cash minus QuickBooks bank balances · {money(tracker.cash-d.bank)}. Check the dates, bank balances and deposits.</p>
     <p>Project comparisons use exact QuickBooks project IDs. A working budget may include unsigned phases and cost allowances. Empty or different figures require review.</p>
     {tracker.jobs?.map(j=>{
       const links=detail?.jobs.filter(t=>j.project&&t.project===j.project)??[];
       const job=links.length===1?f.jobs.find(p=>p.id===links[0].id):undefined;
       const changed=!job||job.gross===null||job.budget!==j.budget||job.actual!==j.spent||job.contract+job.approved!==j.price;
       return <details className="cp-detail" key={j.name}><summary>{j.name} · {changed?"Review":"Totals agree"} · {j.lines.length} lines</summary>
         <p>{j.note} · {job?"Linked to "+job.name:"Unique project link unavailable"}</p>
         <div className="fl-stats"><Stat title="Tracker price" n={j.price}/><Stat title="Revised contract" n={job?job.contract+job.approved:null}/>
         <Stat title="Working budget" n={j.budget}/><Stat title="Sheet report cost" n={j.reported}/><Stat title="Dashboard budget" n={job?.budget||null}/>
         <Stat title="Sheet posted spend" n={j.spent}/><Stat title="Dashboard actual" n={job?.actual??null}/></div>
         {job&&<button onClick={()=>inspect(job.id)}>Review dashboard job</button>}
         {j.lines.map((l,i)=><details className="cp-detail" key={i}><summary>{l.code} · {l.label} · {show(l.budget)}</summary>
           <p>{l.item||"Product unknown"} · {l.status} · {l.basis}</p>
           <p>Working price {show(l.price)} · cost budget {show(l.budget)} · tracker spend {show(l.actual)}</p>
         </details>)}
       </details>;
     })}
     <a href={tracker.url} target="_blank" rel="noreferrer">Open source tracker</a>
    </>}
   </details>
   <div className="cp-actions"><button onClick={saveView}>Save date view</button>
     <button disabled={!view||waiting} onClick={()=>exportWindow("pdf")}>Cash PDF</button><button disabled={!view||waiting} onClick={()=>exportWindow("xlsx")}>Cash Excel</button></div>
   {notice&&<p role="status">{notice}</p>}
   <h2>Behind the numbers</h2>
   <LensDetails d={d} f={f} detail={detail} inspect={inspect} exportReport={exportReport} marginTarget={target&&+target>=0&&+target<=100?+target:18}/>
   <details className="fl-expand"><summary>Matched payments <span>{f.matches.length} adjustments</span></summary>
     <p>When a payment matches, we subtract it from the plan once. Check any unclear matches before removing a payment.</p>
     {f.matches.map(m=><p key={m.planned.id+":"+m.actual.id}>{m.planned.label} · {money(m.planned.amount)} planned. {m.actual.date} · {m.actual.label} · {money(m.actual.amount)}. Remaining {money(m.remaining)} · {m.reason}</p>)}
   </details>
 </section>;
}
