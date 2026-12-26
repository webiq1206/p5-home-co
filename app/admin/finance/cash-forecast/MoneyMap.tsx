import {useMemo,useRef,useState,type ReactNode} from "react";
import {money,plan,type Snapshot,type Book,type Scenario,type Forecast,type Move,type Mode} from "./model.ts";
import {decisions,type DecisionReport} from "./cfo.ts";
import {mapFor,period,group,type Period} from "./map-reserves.ts";
import {MapTable} from "./MapTable.tsx";
import {MapChart,stamp,label} from "./MapChart.tsx";
import {MapDetails,Metric,type Focus} from "./MapDetails.tsx";
import {Comparison} from "./MapComparison.tsx";
import type {BankActivity} from "./map-bank.ts";
import "./money-map.css";

type Props={
 confirmed:Snapshot;view:ReturnType<typeof mapFor>;d:Snapshot;f:Forecast;book:Book;scenario?:Scenario;mode:Mode;report:DecisionReport;original:Book;
 dirty:boolean;busy:boolean;preview:boolean;message:string;revision:string;
 alerts?:{count:number;critical?:string}|null;activity?:BankActivity|null;
 items:(list:Move[])=>ReactNode;inspect:(id:number)=>void;
 navigate:(id:string)=>void;draftTools:ReactNode;planTools:ReactNode;
};
function formatSync(value?:string){
 if(!value||!Number.isFinite(Date.parse(value)))return "Not verified";
 if(value.length===10)return stamp(value,true);
 return new Date(value).toLocaleString("en-US",{timeZone:"America/Boise",month:"short",day:"numeric",year:"numeric",hour:"numeric",minute:"2-digit"})+" MT";
}
export function MoneyMap({confirmed,view,d,f,book,scenario,mode,report,original,dirty,busy,preview,message,revision,alerts,activity,items,inspect,navigate,draftTools,planTools}:Props){

 const originalView=useMemo(()=>{
   if(!dirty&&!scenario&&!preview&&mode==="Expected")return null;
   const saved=plan(confirmed,original,"Expected");
   return {f:saved,map:mapFor(confirmed,saved,original,undefined,decisions(confirmed,saved,original,"Expected",undefined,report.issues.length>0||!activity||activity.partial||!alerts||!!alerts.critical))};
 },[confirmed,original,dirty,scenario,mode,preview,report,activity,alerts]);
 const [date,setDate]=useState(d.today),[both,setBoth]=useState(false);
 const [selected,setSelected]=useState<{start:string;end:string;focus:Focus}|null>(null);
 const opener=useRef<HTMLElement|null>(null);
 const row=view.months.find(p=>p.start===date)??view.months[0];
 const savedMonth=originalView?.map.months.find(p=>p.start===row.start);
 const year=row.start.slice(0,4);
 const rows=view.months.filter(m=>m.start.startsWith(year));
 const today=row.start===d.today;
 const span=today?view.near:row;
 const risk=span.low;
 const future=span.first?null:view.days.find(p=>p.date>span.end&&p.short>0);
 const firstReceipt=risk.items.filter(i=>i.amount>0).sort((a,b)=>b.amount-a.amount)[0];
 const job=f.jobs.find(j=>firstReceipt?.job===j.id);
 const blocked=!!preview||!!dirty||!!scenario||mode!=="Expected"||!activity||!!activity.partial||!!alerts?.critical||!alerts;
 const safe=blocked?null:view.available;
 const missing=!d.accounts.length;
 const planName=scenario?"What if · "+scenario.name:preview?"Scope preview":book.base.name;
 const [more,toggle]=useState(false);
 const ledger=activity&&!activity.partial?activity.items:null;
 const postedIn=ledger?.reduce((n,m)=>n+Math.max(0,m.amount),0)??0;
 const postedOut=ledger?.reduce((n,m)=>n+Math.max(0,-m.amount),0)??0;
 const focused=selected&&view.days.filter(p=>p.date>=selected.start&&p.date<=selected.end);
 const detail=focused?.length?period(focused):null;
 function show(v:Period,focus:Focus){
   opener.current=document.activeElement as HTMLElement;
   setSelected({start:v.start,end:v.end,focus});
   requestAnimationFrame(()=>{const panel=document.getElementById("map-detail");panel?.focus({preventScroll:true});panel?.scrollIntoView({block:"start"})});
 }
 const visit=(id:string)=>{toggle(false);navigate(id)};
 const checkRisk=()=>missing?visit("cash-checks"):!view.policy.minimum&&book.rules.minimum===undefined?visit("reserves"):show(span,"Low outside reserves");
 const action=missing?"Verify balances":!view.policy.minimum&&book.rules.minimum===undefined?"Set a minimum":firstReceipt&&risk.short?"Check the payment":"See this day";
 function jump(v:string){
  setDate(view.months.find(p=>p.start<=v&&p.end>=v)?.start??d.today);setSelected(null);
  document.getElementById("map-top")?.scrollIntoView({block:"start"});
 }
 function close(){setSelected(null);requestAnimationFrame(()=>opener.current?.focus())}
 return <section className="mp" id="map-top" aria-label="Money Map">
  <div className="mp-row mp-head">
    <h1>Money Map</h1>
    <select aria-label="Forecast month" value={row.start} onChange={e=>jump(e.target.value)}>
      {view.months.map(p=><option key={p.start} value={p.start}>{label(p.start)}</option>)}
    </select>
    <div className="mp-switch">
      <button className="mp-link" onClick={()=>visit("advisor")}>Ask CFO</button>
      <button onClick={()=>visit("try")}>Try a change</button>
      <button aria-expanded={more} aria-controls="mp-options" onClick={()=>toggle(!more)}>More</button>
    </div>
  </div>
  <div className="mp-row mp-source">
    <small>{planName}{mode!=="Expected"?" · "+mode:""}{dirty?" · Draft":""} · {d.fresh?"QuickBooks":"Check QuickBooks"} · {formatSync(d.evidence?.lastComplete??d.sync)}</small>
    {!today&&<button className="mp-link" onClick={()=>jump(d.today)}>Today</button>}
  </div>
  <section id="mp-options" hidden={!more} className="mp-more">{planTools}</section>
  {(!d.connected||!d.fresh||missing)&&<p className="mp-warning" role="alert">{!d.connected?"QuickBooks is disconnected.":missing?"Bank balances unavailable.":"Using the last saved figures."} <a href="/admin/finance/health">Check sync</a></p>}
  {alerts?.critical&&<a className="mp-red" href="/admin/finance/alerts">{alerts.critical} · See all {alerts.count}</a>}
  {(message||dirty||scenario||busy)&&<div className="mp-draft">{savedMonth&&<div className="mp-row">
    <b>{label(row.start)} close {money(row.closing-savedMonth.closing)} vs saved</b>
    <button className="mp-link" onClick={()=>visit("mp-impact")}>View impact</button>
   </div>}
   {message&&<small role="status">{message}</small>}{draftTools}</div>}
  <div className="mp-snapshot">
    <button className="mp-stat" onClick={()=>show(row,"Safe to use now")}>
      <span>Safe to use now</span><b className={safe===null?"mp-red":""}>{safe===null?"Needs review":money(safe)}</b>
      <small>{safe===null?(scenario||dirty?"Preview only":!d.fresh?"Check sync":"See checks"):safe===0?"See what limits it":"After protection"}</small>
    </button>
    <button className="mp-stat" onClick={()=>show(row,"In the bank")}><span>In the bank</span>
      <b>{missing?"Unavailable":money(d.bank)}</b><small>{d.balanceSync?"As of "+formatSync(d.balanceSync).split(",").slice(0,2).join(","):"Check balance date"}</small>
    </button>
    <div className="mp-totals">
     {(["Money in","Money out","Projected close"] as const).map((title,i)=>
      <button key={title} className="mp-stat" onClick={()=>show(row,i===2?"Closing cash":i===1?"Money out":"Money in")}>
       <span>{title}</span><b className={!i?"mp-green":""}>{missing&&i===2?"Unknown":money([row.incoming+(today?postedIn:0),row.outgoing+(today?postedOut:0),row.closing][i])}</b>
       <small>{today?(ledger?"Posted + forecast":"From "+stamp(row.start)):label(row.start)}</small>
      </button>)}
    </div>
  </div>
  {today&&<details className="mp-posted"><summary>{ledger?"Posted through "+stamp(d.today)+" + forecast":"Partial month · showing forecast from "+stamp(d.today)}</summary>
    {ledger?<><Metric label="Implied opening from posted bank activity" value={d.bank-postedIn+postedOut}/><Metric label="Posted in" value={postedIn}/><Metric label="Posted out" value={postedOut}/><Metric label="Remaining in" value={row.incoming}/><Metric label="Remaining out" value={row.outgoing}/></>:<p>Bank activity could not be fully verified. Only remaining events appear.</p>}
    <p>Month rows start at the last bank snapshot. Posted cash appears in the headline once. Low days are forward-looking.</p>
  </details>}
  <div className={"mp-callout"+(risk.short||risk.outside<0?" mp-danger":"")}>
   <div><small className="mp-risk-window">{today?"Next 90 days":label(row.start)} · Low outside reserves</small>
   <button className="mp-risk-tap" onClick={checkRisk}>{action} › <span>{today?"90-day low":label(row.start)+" low"} outside reserves</span></button>
   <h2>{missing?"Opening cash needs review":money(risk.outside)+" on "+stamp(risk.date,true)}</h2>
   {missing?<p>Check the bank snapshot before relying on the forecast.</p>:risk.short?
    <p>Short <b>{money(risk.short)}</b> · First below {money(view.policy.minimum)} on {stamp(span.first!)}.<span className="mp-context">{firstReceipt?" Check when "+(job?.name??firstReceipt.label)+" clears.":""}</span></p>:
    <p>{view.policy.minimum?"No dip below "+money(view.policy.minimum)+" in this window.":"Set a minimum to measure the gap."} {future?"Next gap on "+stamp(future.date,true)+".":""}</p>}
   {today&&view.all.low.short>risk.short&&view.all.low.date>span.end&&<button className="mp-link" onClick={()=>jump(view.all.low.date)}>Larger gap · {stamp(view.all.low.date,true)} · {money(view.all.low.short)}</button>}
   </div>
   <button className="cp-primary" onClick={checkRisk}>{action}</button>
  </div>
  {selected&&detail&&<section className="mp-details" id="map-detail" tabIndex={-1} onKeyDown={e=>{if(e.key==="Escape")close()}}>
    <div className="mp-row"><h2>{selected.focus}</h2><button onClick={close}>Back to map</button></div>
    {!["Safe to use now","In the bank"].includes(selected.focus)&&<p>{stamp(detail.start,true)} to {stamp(detail.end,true)}</p>}
    {ledger&&detail.start===d.today&&detail.end===row.end&&today&&["Money in","Money out"].includes(selected.focus)&&<details><summary>Posted in QuickBooks · {money(selected.focus==="Money in"?postedIn:postedOut)}</summary>
      {ledger.filter(m=>selected.focus==="Money in"?m.amount>0:m.amount<0).map(m=><Metric key={m.id} label={stamp(m.date)+" · "+m.label} value={m.amount}/>)}
      <small>Already included in the bank. Remaining amounts follow.</small>
    </details>}
    <MapDetails row={detail} focus={selected.focus} view={view} f={f} d={d} activity={activity} items={items} navigate={visit} inspect={inspect}/>
  </section>}
  {originalView&&<Comparison original={originalView.map} view={view} before={originalView.f} after={f} focus={row.start}/>}
  <MapTable rows={rows} view={view} selected={row.start} allHalves={both} halves={setBoth} select={v=>{setDate(v);setSelected(null)}} show={show}/>
  <div className="mp-row mp-foot">
    <a href="/admin/finance/alerts">See all alerts{alerts?" ("+alerts.count+")":""}</a>
    {view.all.first&&<button className="mp-link" onClick={()=>jump(view.all.first!)}>First gap · {stamp(view.all.first,true)}</button>}
    <button className="mp-link" onClick={()=>visit("reserves")}>Reserve plan</button>
    <button className="mp-link" onClick={()=>visit("jobs")}>Jobs</button>
    <button className="mp-link" onClick={()=>visit("expenses")}>Expenses</button>
  </div>
  <MapChart key={year+String(both)} months={both?group(rows.flatMap(r=>r.points),"half"):rows} all={both?group(view.days,"half"):view.months} focus={row.start} minimum={view.policy.minimum} onSelect={r=>{setDate(view.months.find(m=>m.start<=r.start&&m.end>=r.start)!.start);show(r,"Net change")}}/>
  <small>Plan revision {revision} · {stamp(view.all.start,true)} to {stamp(view.all.end,true)}. {view.days.findLast(p=>p.incoming)?"Last scheduled receipt "+stamp(view.days.findLast(p=>p.incoming)!.date,true)+".":"No further receipts scheduled."} Unbooked future sales are excluded.</small>
 </section>;
}
