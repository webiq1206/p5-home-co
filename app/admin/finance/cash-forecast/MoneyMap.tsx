import {useMemo,useState,type ReactNode,type RefObject} from "react";
import {money,plan,type Snapshot,type Book,type Scenario,type Forecast,type Move,type Mode} from "./model.ts";
import {decisions,type DecisionReport} from "./cfo.ts";
import {mapFor,period,type Period} from "./map-reserves.ts";
import {displayYear,savedNow} from "./map-summary.ts";
import {CoverageDetails} from "./MapCoverage.tsx";
import {compareScope,checkMessages} from "./forecast-coverage.ts";
import {MapTable} from "./MapTable.tsx";
import {stamp} from "./MapChart.tsx";
import {MapDetails,Metric,type Focus} from "./MapDetails.tsx";
import {Comparison} from "./MapComparison.tsx";
import type {BankActivity} from "./map-bank.ts";
import "./money-map.css";
import {CashRisk} from "./CashRisk.tsx";
import {statementMatches} from "./bank-opening.ts";
import {MapLightbox} from "./MapLightbox.tsx";

export type Selection={start:string;end:string;focus:Focus|"Forecast checks";low?:boolean};

type Props={
 raw:Snapshot;projects:{off:number;active:boolean;summary:string;count:number;total:number;notes:string[];proposals:number};mapYear:string;setMapYear:(year:string)=>void;scope?:ReactNode;selected:Selection|null;setSelected:(selection:Selection|null)=>void;
 trigger:RefObject<HTMLElement|null>;more:boolean;toggle:(open:boolean)=>void;
 confirmed:Snapshot;view:ReturnType<typeof mapFor>;d:Snapshot;f:Forecast;book:Book;scenario?:Scenario;mode:Mode;report:DecisionReport;original:Book;
 dirty:boolean;busy:boolean;preview:boolean;message:string;revision:string;
 alerts?:{count:number;critical?:string}|null;activity?:BankActivity|null;
 items:(list:Move[])=>ReactNode;inspect:(id:number)=>void;
 navigate:(id:string)=>void;draftTools:ReactNode;planTools:(visit:(id:string)=>void)=>ReactNode;
};
function formatSync(value?:string){
 if(!value||!Number.isFinite(Date.parse(value)))return "Not verified";
 if(value.length===10)return stamp(value,true);
 return new Date(value).toLocaleString("en-US",{timeZone:"America/Boise",month:"short",day:"numeric",year:"numeric",hour:"numeric",minute:"2-digit"})+" MT";
}
export function MoneyMap({raw,projects,mapYear,setMapYear,scope,selected,setSelected,trigger,more,toggle,confirmed,view,d,f,book,scenario,mode,report,original,dirty,busy,preview,message,revision,alerts,activity,items,inspect,navigate,draftTools,planTools}:Props){

 const originalView=useMemo(()=>{
   if(!dirty&&!scenario&&!preview&&mode==="Expected")return null;
   const saved=plan(confirmed,original,"Expected");
   return {f:saved,map:mapFor(confirmed,saved,original,undefined,decisions(confirmed,saved,original,"Expected",undefined,report.issues.length>0||!activity||activity.partial||!alerts||!!alerts.critical))};
 },[confirmed,original,dirty,scenario,mode,preview,report,activity,alerts]);
 // Check all proposed schedules for missing dates without adding any
 // excluded receipts or costs to the displayed totals.
 const comparison=useMemo(()=>projects.active?null:compareScope(raw,{map:view,f},book,mode,scenario,{construction:false,changes:false}),
   [raw,view,f,book,mode,scenario,projects.active]);
 const reviews=useMemo(()=>[...new Set([...checkMessages(d,f,view),...comparison?.issues??[],...comparison?.reviews??[]])],
   [d,f,view,comparison]);
 const [date,setDate]=useState(d.today);
 const year=view.years.some(y=>y.start.slice(0,4)===mapYear)?mapYear:"";
 const row=view.months.find(p=>p.start===date)??view.months[0];
 const record=d.bankRecord;
 const checked=statementMatches(d);
 const annual=displayYear(view,year);
 const savedYear=originalView&&!originalView.map.failures.length?displayYear(originalView.map,year):null;
 const saving=savedNow(d);
 const changeInCash=savedYear?annual.closing-savedYear.closing:null;
 const broken=view.failures.length>0;
 const review=()=>setSelected({start:annual.start,end:annual.end,focus:"Forecast checks"});
 const receipts=view.months[0].points.flatMap(p=>p.items.filter(m=>m.amount>0));
 const blocked=!checked||saving.tax===null||broken||!!comparison?.issues.length||!!preview||!!dirty||!!scenario||mode!=="Expected"||!activity||!!activity.partial||!!alerts?.critical||!alerts;
 const safe=blocked?null:view.available;
 const missing=!d.accounts.length;
 const planName=scenario?"Preview · "+scenario.name:preview?"Preview":book.base.name;
 const sync=formatSync(d.evidence?.lastComplete??d.sync);

 const ledger=activity&&!activity.partial?activity.items:null;
 const postedIn=ledger?.reduce((n,m)=>n+Math.max(0,m.amount),0)??0;
 const postedOut=ledger?.reduce((n,m)=>n+Math.max(0,-m.amount),0)??0;
 const focused=selected&&view.days.filter(p=>p.date>=selected.start&&p.date<=selected.end);
 const detail=focused?.length?period(focused):null;
 function show(v:Period,focus:Focus){
   setSelected({start:v.start,end:v.end,focus});
 }
 const visit=navigate;
 const close=()=>setSelected(null);
 const detailProps={scope,preview:!!(dirty||scenario||preview||mode!=="Expected"),balanceSync:formatSync(d.balanceSync),view:blocked?{...view,available:null}:view,f,d,activity,items,navigate:visit,inspect};
 return <section className="mp" id="map-top" tabIndex={-1} aria-label="Money Map">
  <div className="mp-row mp-head">
    <h1>Money Map</h1>
    <div className="mp-switch">
      <button onClick={()=>visit("project-list")} className={projects.active?"ps-active":""}>Projects{projects.off>0&&<small>{projects.off} {projects.off===1?"proposal":"proposals"} off</small>}</button>
      <button className="cp-primary" onClick={()=>visit("timing")}>Edit payments</button>
      <button aria-label={more?"Done":"More tools"} aria-expanded={more} aria-controls="mp-options" onClick={()=>toggle(!more)}>{more?"Done":"More"}</button>
    </div>
  </div>
  <section id="mp-options" hidden={!more} className="mp-more">{planTools(visit)}</section>
  <div className="mp-source">
    <span>{planName}{mode!=="Expected"?" · "+mode:""}{dirty?" · Draft":""} · {d.fresh?"QuickBooks":"Check QuickBooks"} · <time title={sync}>{sync}</time></span>
    {!broken&&<button className="mv-check" onClick={review}>{reviews.length?"Review forecast":"Forecast checks"} ›</button>}
  </div>
  {(!d.connected||!d.fresh||missing)&&<p className="mp-warning" role="alert">{!d.connected?"QuickBooks is disconnected.":missing?"Bank balances unavailable.":"Using the last saved figures."} <a href="/admin/finance/health">Check sync</a></p>}
  {!missing&&saving.tax===null&&<p className="mp-warning" role="alert">Check both savings accounts. Projected cash after savings is an estimate until the balances are verified.</p>}
  {alerts?.critical&&<a className="mp-red" href="/admin/finance/alerts">{alerts.critical} · See all {alerts.count}</a>}
  {(message||dirty||scenario||busy||projects.active)&&<div className="mp-draft">
   {projects.active&&<button onClick={()=>visit("project-list")} className="mp-link">{projects.summary} · Adjust projects</button>}
   {message&&<small role="status">{message}</small>}{draftTools}</div>}
  {broken?<div className="mp-warning" role="alert">
   <b>Forecast paused. The totals don’t match.</b><p>{view.failures[0]}</p>
   <button onClick={review}>Review forecast</button>
   </div>:<>
   {!missing&&<section className="cr-opening" aria-label="Source of starting cash">
    <button onClick={()=>visit("opening")}>
     <span><b>{d.bankPreview?"Bank preview · "+stamp(d.today,true):record?"Bank as of "+stamp(record.date,true):checked?"Statement checked":"Bank balance unverified"}</b>
     <small>{d.bankPreview?"Review payments already deducted by the bank.":record?money(record.current+record.share)+" total · "+money(record.hold+record.share-record.shareAvailable)+" unavailable. "+(d.holdRelease?"Hold release estimated "+stamp(d.holdRelease)+". ":"")+"Check cards and later activity.":checked?"Pending items can change what’s available.":"All projections use QuickBooks records. Available cash may differ."}</small></span>
     <strong>{d.bankPreview?"Edit":"Check cash"} ›</strong>
    </button>
    <button onClick={()=>show(view.months[0],"Money in")}>
     <span>{receipts.length===1?"Only receipt expected":"Expected receipts ("+receipts.length+")"} through {stamp(view.months[0].end)}
     {receipts.length===1&&<small>{d.jobs.find(j=>j.id===receipts[0].job)?.name??receipts[0].label} · {stamp(receipts[0].date)}</small>}</span>
     <b>{money(view.months[0].incoming)} ›</b>
    </button>
   </section>}
   <div className="mp-snapshot">
    <button className="mp-stat" onClick={()=>show(view.months[0],"In the bank")}>
      <span>{d.bankPreview?"Bank preview":record?"Bank available":"QuickBooks total"} ›</span><b>{missing?"Unavailable":money(!d.bankPreview&&record?record.available:d.bank)}</b>
    </button>
    <button className="mp-stat" onClick={()=>show(view.months[0],"Safe to spend now")}>
      <span>Safe to spend now&nbsp;›</span><b className={safe===null?"mp-red":""}>{safe===null?"Needs review":money(safe)}</b>
    </button>
    <button className="ps-savings" onClick={()=>visit("reserves")} aria-label="View savings and reserve plan">
      <span>Tax savings<b>{saving.tax===null?"Check split":money(saving.tax)}</b></span>
      <span>Operating savings<b>{saving.operating===null?"Check split":money(saving.operating)}</b></span>
      <span>{d.bankPreview||record?"After savings":"Book cash less savings"} ›<b>{saving.remaining===null?"Unavailable":money(saving.remaining)}</b></span>
    </button>
    <CashRisk view={view} year={year} open={p=>show(p,"Lowest cash after savings")}
      openDay={p=>show(period([p]),"Lowest cash after savings")} setMinimum={()=>visit("minimum")}
      verified={saving.tax!==null} missing={missing} check={()=>visit("cash-checks")}/>
   </div>
   <div className="ps-close">
    <button onClick={()=>show(annual,"Net change")}><span>{d.bankPreview?"Preview on ":"Projected bank on "}{stamp(annual.end,true)}</span>
      <b className={annual.closing<0?"mp-red":""}>{missing?"Unavailable":money(annual.closing)} ›</b>
    </button>
    {changeInCash!==null&&<button className="ps-diff" aria-label="View impact" onClick={()=>visit("mp-impact")}>
     <span>Change from saved plan</span><b>{changeInCash>0?"+":""}{money(changeInCash)} ›</b>
    </button>}
   </div>
  </>}
  {selected&&detail&&<MapLightbox id="map-detail" trigger={trigger}
   title={selected.focus==="In the bank"?"Starting cash":selected.low?"Lowest cash after savings":selected.focus==="Net change"&&detail.start.slice(0,7)!==detail.end.slice(0,7)?"Cash flow explained":selected.focus}
   date={["Safe to spend now","In the bank"].includes(selected.focus)?undefined:
     detail.start===detail.end?stamp(detail.start,true):
     detail.start.slice(0,7)===detail.end.slice(0,7)?stamp(detail.start)+"–"+Number(detail.end.slice(-2))+", "+detail.end.slice(0,4):
     stamp(detail.start,true)+" to "+stamp(detail.end,true)}
   onClose={close} onBack={()=>selected.low?setSelected({...selected,low:false}):close()}
   backLabel={selected.low?"Back to "+selected.focus:"Back to map"}
   secondary={selected.low?<MapDetails {...detailProps} row={detail} focus="Lowest cash after savings"/>:null}>
   <div className="mp-details">
    {selected.focus==="Forecast checks"?
     <CoverageDetails notes={projects.notes} checks={reviews} scope={scope} f={f} navigate={visit}/>:<>
    {["Opening cash","Closing cash","Net change","Days and weeks"].includes(selected.focus)&&<button className={"mp-low-link"+(detail.low.short?" is-short":"")} onClick={()=>setSelected({...selected,low:true})}>
      <span>Lowest cash after savings · {stamp(detail.low.date)}</span><b>{money(detail.low.outside)} ›</b>
    </button>}
    <MapDetails {...detailProps} row={detail} focus={selected.focus}/>
    {ledger?.length&&detail.start===d.today&&detail.end===view.months[0].end&&["Money in","Money out"].includes(selected.focus)?
     <details className="mp-posted"><summary>Posted in QuickBooks · {money(selected.focus==="Money in"?postedIn:postedOut)}</summary>
      <small>Already recorded in QuickBooks and excluded above. Bank clearance may differ.</small>
      {ledger.filter(m=>selected.focus==="Money in"?m.amount>0:m.amount<0).map(m=><Metric key={m.id} label={stamp(m.date)+" · "+m.label} value={m.amount}/>)}
     </details>:null}
    </>}
    {dirty&&message&&<p role="status" className="mp-draft">{message}</p>}
   </div>
  </MapLightbox>}
  {!broken&&<>
  {originalView&&!originalView.map.failures.length&&<Comparison expanded={false} original={originalView.map} view={view} before={originalView.f} after={f} focus={row.start}/>}
  <MapTable view={view} selected={row.start} year={year} filter={y=>{setMapYear(y);setDate(view.months.find(m=>m.start.startsWith(y))!.start);setSelected(null)}} select={v=>{setDate(v);setSelected(null)}} show={show}/>
  </>}
  <div className="mp-row mp-foot">
    <button className="mp-link" onClick={()=>visit("advisor")}>Ask CFO</button>
    <a href="/admin/finance/alerts">See all alerts{alerts?" ("+alerts.count+")":""}</a>
    {!broken&&view.all.first&&<button className="mp-link" onClick={()=>show(view.all,"Lowest cash after savings")}>Largest gap · {money(view.all.low.short)} on {stamp(view.all.low.date,true)}</button>}
    <button className="mp-link" onClick={()=>visit("reserves")}>Reserve plan</button>
    <button className="mp-link" onClick={()=>visit("jobs")}>Jobs</button>
    <button className="mp-link" onClick={()=>visit("expenses")}>Expenses</button>
  </div>
  <small>Plan revision {revision} · {stamp(view.all.start,true)} to {stamp(view.all.end,true)}. {view.days.findLast(p=>p.incoming)?"Last scheduled receipt "+stamp(view.days.findLast(p=>p.incoming)!.date,true)+".":"No further receipts scheduled."} Unbooked future sales are excluded.</small>
 </section>;
}
