"use client";

import {useEffect,useState} from "react";
import {assumptions,day,money,month,views,type Book,type Forecast,type Move,type Snapshot,type Mode,type Scenario} from "./model.ts";
import {cashWindow,percent,revenueGoal,type WindowUnit,type Tracker} from "./insights.ts";
import {compareTracker} from "./actions.ts";
import {incomeFor} from "./income.ts";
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
 const name=sheet?"Tracker projection":(scenario?.name??book.base.name)+" · "+mode;
 const params=assumptions(d,book.rules,book.budget,book.decisions);
 const plan=view&&!sheet?incomeFor(f,scenario,a,b,mode,book.rules):null;
 const goal=plan&&target!==""?revenueGoal(plan.expenses,params.gross,Number(target),plan.revenue,plan.net):null;
 const exportReport=async(format:"pdf"|"xlsx",sections:Section[],note:string)=>{
   wait(true);tell("Preparing report…");
   try{
    const {exportFinance}=await import("./reports.ts");
    await exportFinance(format,{name:sections[0]?.title==="Cash outlook"?name:"Financial detail",period:note,notes:[
      "QuickBooks sync "+niceTime(d.sync)+". "+(provisional?"Provisional. Check missing records and assumptions.":"Forecast figures are estimates."),
      "Money in and burn are cash movements. Profit is earned separately. Low assumes payments clear before receipts.",
      ...(sheet&&sections[0]?.title==="Cash outlook"?["Tracker read "+niceTime(sheet.readAt)+". Available cash includes changes to funds held."]:[]),
      ...d.warnings,...f.errors,...f.issues.map(x=>x.title+" · "+x.detail)
    ],sections});tell("Report prepared. Keep financial exports private.");
   }catch{tell("Report could not be created. Try a shorter date range.")}
   finally{wait(false)}
 };
 function exportWindow(format:"pdf"|"xlsx"){
   if(!view)return;
   void exportReport(format,[
    {title:"Cash outlook",headers:["From","Opening","In","Burn","Hold change","Low date","Low","Closing"],rows:view.rows.map(r=>[r.date,r.opening,r.incoming,r.outgoing,r.opening+r.incoming-r.outgoing-r.cash,r.lowDate,r.low,r.cash])},
    {title:"Schedule",headers:["Date","Project","Item","Category","Source","Status","Amount"],rows:view.rows.flatMap(r=>r.items.map(m=>[m.date,f.jobs.find(j=>j.id===m.job)?.name??"",m.label,m.kind,m.source,m.simulation?"What if":m.estimated?"Estimate":"Scheduled",m.amount]))}
   ],unit+" · "+a+" to "+b);
 }
 const lowIndex=view?.rows.findIndex(r=>r.lowDate===view.low.date)??0;
 return <section className="cp-panel fl" aria-label="Company finances">
   <div className="cp-line"><h2>Cash flow</h2><div className="fl-quick">{spans.map(s=><button key={s} aria-pressed={span===s}
    onClick={()=>{setSpan(s);select(0);if(s==="13 weeks")setUnit("Week");if(s==="12 months"||s==="All dates")setUnit("Month");if(s==="Custom"){from(first);until(last)}}}>{s}</button>)}</div></div>
   <div className="fl-top">
     <span><b>{name}</b><small>{stamp(a)} to {stamp(b)} · {sheet?"Available after holds":"Bank projection"}</small></span>
     <select aria-label="Group cash flow" value={unit} onChange={e=>{setUnit(e.target.value as WindowUnit);select(0)}}>{views.map(v=><option key={v}>{v}</option>)}</select>
   </div>
   {span==="Custom"&&<div className="fl-fields"><label>From<input type="date" min={first} max={last} value={start} onChange={e=>{from(e.target.value);select(0)}}/></label>
    <label>Through<input type="date" min={first} max={last} value={finish} onChange={e=>{until(e.target.value);select(0)}}/></label></div>}
   {sheet&&<div className="fl-alert"><b>Tracker only · read {niceTime(sheet.readAt)}</b>
    <p>This chart shows the separate Google forecast. It includes working assumptions and restricted cash. Dashboard scenarios apply to the bank projection only.</p>
    <button onClick={()=>{switchSource(false);select(0);from(priorRange[0]);until(priorRange[1])}}>Back to dashboard plan</button></div>}
   {!view||!row?<p role="alert">Choose a valid range from {first} through {last}.</p>:<>
    <div className="fl-stats fl-head">
     <Stat title="Money in" n={view.incoming}/><Stat title="Burn" n={view.outgoing}/><Stat title="Net movement" n={view.net}/><Stat title="Closing cash" n={view.close}/>
    </div>
    <button className={"fl-low "+(view.low.low<(sheet?0:f.floor)?"fl-risk":"")} onClick={()=>select(lowIndex)}>
     <span>Lowest before receipts · {stamp(view.low.date)}</span><strong>{money(view.low.low)} ›</strong>
    </button>
    <FlowChart rows={view.rows} index={index} onPick={select} through={view.through} floor={sheet?null:f.floor}/>
    <div className="fl-focus">
      <div className="cp-line"><strong>{stamp(row.date)}{unit!=="Day"?" to "+stamp(view.rows[index+1]?day(view.rows[index+1].date,-1):b):""}</strong>
       <small>Opens at {money(row.opening)}</small></div>
      <div className="fl-stats"><Stat title="Money in" n={row.incoming}/><Stat title="Burn" n={row.outgoing}/><Stat title="Before receipts" n={row.low} note={stamp(row.lowDate)}/><Stat title="Close" n={row.cash}/></div>
      {sheet&&<small>Change in money held · {money(row.opening+row.incoming-row.outgoing-row.cash)}. A release increases available cash.</small>}
      <details className="cp-detail" key={name+row.date+unit}><summary>{sheet?"See daily totals":"Review payments and move dates"} · {row.items.length}</summary>
      {sheet?row.items.map(m=><div className="cp-line" key={m.id}><span>{m.date} · {m.label}</span><b>{money(m.amount)}</b></div>):items(row.items)}
      </details>
    </div>
    <details className="fl-expand"><summary>How much are we spending? <span>{money(view.week)} per week</span></summary>
      <p>Average cash out over this range is {money(view.week)} per seven days, or {money(view.month)} per average month. This includes large one-time payments. It differs from recurring overhead.</p>
      <p>{money(view.open)} opening + {money(view.incoming)} in, less {money(view.outgoing)} out{sheet?", less the change in funds held of "+money(view.changeInHolds):""}, leaves {money(view.close)}.</p>
      <p>Low is the smallest daily balance before incoming cash clears. Grouping changes the totals per point. Weekly periods begin Monday. Partial periods use only selected dates.</p>
    </details>
    {plan&&<details className="fl-expand"><summary>How much work do we need? <span>{show(goal?.breakEven??null)} break-even sales</span></summary>
      <p>Expected earnings for this range. The sales target assumes operating costs stay fixed and new work contributes {params.gross||"an unknown "}% before overhead. Collections may arrive later.</p>
      <div className="fl-stats"><Stat title="Earned sales" n={plan.revenue}/><Stat title="Gross profit" n={plan.profit} note={percent(plan.profit,plan.revenue)}/><Stat title="Operating costs" n={plan.expenses}/><Stat title="Net profit" n={plan.net} note={percent(plan.net,plan.revenue)}/></div>
      <label>Target net margin (%)<input type="number" min="0" max="100" step=".01" value={target} onChange={e=>setTarget(e.target.value)}/></label>
      <p>Additional sales at this margin · <strong>{goal?.additional===null?"New work needs a higher margin":show(goal?.additional??null)}</strong></p>
      <small>Break-even equals operating costs divided by the expected contribution margin. Additional sales divide the profit gap by the difference between contribution and target margins. Owner time included in both project costs and payroll is added back once ({money(plan.office)}).</small>
      {(provisional||plan.issues.length>0)&&<p className="cp-bad">Planning estimate only. Review costs, timing and missing scope in Income before making a commitment.</p>}
    </details>}
   </>}
   <details className="fl-expand"><summary>Compare the Google tracker <span>Never added to QuickBooks</span></summary>
    <p>Check the approved workbook’s daily figures against its project holds. This replaces only the chart above. It does not import ledger entries or update the spreadsheet.</p>
    <button disabled={waiting} onClick={load}>{waiting?"Working…":"Load tracker chart"}</button>
    {tracker&&<>
     <div className="fl-stats"><Stat title="Tracker opening" n={tracker.cash}/><Stat title="Deposits excluded" n={tracker.unknown}/><Stat title="Cards to settle" n={tracker.cards}/><Stat title="Customer hold" n={tracker.held}/></div>
     <p>Opening difference versus QuickBooks banks · {money(tracker.cash-d.bank)}. Compare cutoffs, feed balances and deposits before relying on either figure.</p>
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
     <p>Each confirmed match reduces a scheduled amount once. Unclear matches stay flagged. Verify records before removing an item.</p>
     {f.matches.map(m=><p key={m.planned.id}>{m.planned.label} · {money(m.planned.amount)} planned. {m.actual.date} · {m.actual.label} · {money(m.actual.amount)}. Remaining {money(m.remaining)} · {m.reason}</p>)}
   </details>
 </section>;
}
