import {useMemo,useState,type ReactNode,type RefObject} from "react";
import {money,plan,type Snapshot,type Book,type Scenario,type Forecast,type Move,type Mode} from "./model.ts";
import {decisions,type DecisionReport} from "./cfo.ts";
import {mapFor,period,type Period} from "./map-reserves.ts";
import {CoverageBar,CoverageDetails} from "./MapCoverage.tsx";
import {compareScope,checkMessages,type ScopeControl} from "./forecast-coverage.ts";
import {MapTable} from "./MapTable.tsx";
import {stamp,label} from "./MapChart.tsx";
import {MapDetails,Metric,type Focus} from "./MapDetails.tsx";
import {Comparison} from "./MapComparison.tsx";
import type {BankActivity} from "./map-bank.ts";
import "./money-map.css";
import {MapLightbox} from "./MapLightbox.tsx";

export type Selection={start:string;end:string;focus:Focus|"Forecast checks";low?:boolean};

type Props={
 raw:Snapshot;controls:ScopeControl;scope?:ReactNode;selected:Selection|null;setSelected:(selection:Selection|null)=>void;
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
export function MoneyMap({raw,controls,scope,selected,setSelected,trigger,more,toggle,confirmed,view,d,f,book,scenario,mode,report,original,dirty,busy,preview,message,revision,alerts,activity,items,inspect,navigate,draftTools,planTools}:Props){

 const originalView=useMemo(()=>{
   if(!dirty&&!scenario&&!preview&&mode==="Expected")return null;
   const saved=plan(confirmed,original,"Expected");
   return {f:saved,map:mapFor(confirmed,saved,original,undefined,decisions(confirmed,saved,original,"Expected",undefined,report.issues.length>0||!activity||activity.partial||!alerts||!!alerts.critical))};
 },[confirmed,original,dirty,scenario,mode,preview,report,activity,alerts]);
 const {construction,changes}=controls;
 const comparison=useMemo(()=>compareScope(raw,{map:view,f},book,mode,scenario,{construction,changes}),
   [raw,view,f,book,mode,scenario,construction,changes]);
 const reviews=useMemo(()=>[...new Set([...checkMessages(d,f,view),...comparison?.issues??[],...comparison?.reviews??[]])],
   [d,f,view,comparison]);
 const [date,setDate]=useState(d.today),[filterYear,filter]=useState("");
 const year=view.years.some(y=>y.start.slice(0,4)===filterYear)?filterYear:"";
 const row=view.months.find(p=>p.start===date)??view.months[0];
 const savedMonth=originalView?.map.months.find(p=>p.start===row.start);
 const span=view.years.find(y=>y.start.slice(0,4)===year)??view.near;
 const risk=span.low;
 const compareYear=year||comparison?.defaultYear;
 const annual=view.years.find(r=>r.start.startsWith(compareYear??""))??view.years[0];
 const broken=view.failures.length>0;
 const review=()=>setSelected({start:annual.start,end:annual.end,focus:"Forecast checks"});
 const future=span.first?null:view.days.find(p=>p.date>span.end&&p.short>0);
 const blocked=broken||!!comparison?.issues.length||!!preview||!!dirty||!!scenario||mode!=="Expected"||!activity||!!activity.partial||!!alerts?.critical||!alerts;
 const safe=blocked?null:view.available;
 const missing=!d.accounts.length;
 const planName=scenario?"What if · "+scenario.name:preview?"Scope preview":book.base.name;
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
 const checkRisk=()=>missing?visit("cash-checks"):!view.policy.minimum&&book.rules.minimum===undefined?visit("reserves"):show(span,"Low outside reserves");
 const close=()=>setSelected(null);
 const detailProps={scope,balanceSync:formatSync(d.balanceSync),view:blocked?{...view,available:null}:view,f,d,activity,items,navigate:visit,inspect};
 return <section className="mp" id="map-top" tabIndex={-1} aria-label="Money Map">
  <div className="mp-row mp-head">
    <h1>Money Map</h1>
    <div className="mp-switch">
      <button className="mp-link" onClick={()=>visit("advisor")}>Ask CFO</button>
      <button onClick={()=>visit("try")}>Try a change</button>
      <button className="cp-primary" aria-expanded={more} aria-controls="mp-options" onClick={()=>toggle(!more)}>{more?"Done":"Edit plan"}</button>
    </div>
  </div>
  <section id="mp-options" hidden={!more} className="mp-more">{planTools(visit)}</section>
  <div className="mp-source">
    {planName}{mode!=="Expected"?" · "+mode:""}{dirty?" · Draft":""} · {d.fresh?"QuickBooks":"Check QuickBooks"} · <time title={sync}>{sync.split(",").slice(0,2).join(",")}</time>
  </div>
  {(!d.connected||!d.fresh||missing)&&<p className="mp-warning" role="alert">{!d.connected?"QuickBooks is disconnected.":missing?"Bank balances unavailable.":"Using the last saved figures."} <a href="/admin/finance/health">Check sync</a></p>}
  {alerts?.critical&&<a className="mp-red" href="/admin/finance/alerts">{alerts.critical} · See all {alerts.count}</a>}
  {(message||dirty||scenario||busy)&&<div className="mp-draft">{savedMonth&&<div className="mp-row">
    <b>{label(row.start)} close {money(row.closing-savedMonth.closing)} vs saved</b>
    <button className="mp-link" onClick={()=>visit("mp-impact")}>View impact</button>
   </div>}
   {message&&<small role="status">{message}</small>}{draftTools}</div>}
  {broken?<div className="mp-warning" role="alert">
   <b>Forecast paused. The totals don’t match.</b><p>{view.failures[0]}</p>
   <button onClick={review}>Review forecast</button>
   </div>:<div className="mp-snapshot">
    <button className="mp-stat" onClick={()=>show(view.months[0],"In the bank")}>
      <span>In the bank ›</span><b>{missing?"Unavailable":money(d.bank)}</b>
    </button>
    <button className="mp-stat" onClick={()=>show(view.months[0],"Safe to use now")}>
      <span>Safe to use now ›</span><b className={safe===null?"mp-red":""}>{safe===null?"Needs review":money(safe)}</b>
    </button>
    <button className={"mp-callout"+(risk.short||risk.outside<0||missing?" mp-danger":"")} onClick={checkRisk}>
     <span>{year||"Next 90 days"} · Low outside reserves ›</span>
     <b>{missing?"Check bank balances":money(risk.outside)+" on "+stamp(risk.date,true)}</b>
     {!missing&&<small>{risk.short?
      money(risk.short)+" below minimum"+(span.first===risk.date?"":" · First dip "+stamp(span.first!,true)):
      view.policy.minimum?"Minimum "+money(view.policy.minimum)+(future?" · Next gap "+stamp(future.date,true):""):"Set a minimum to check for shortfalls"}</small>}
    </button>
  </div>}
  {!broken&&<CoverageBar comparison={comparison} controls={controls} row={annual} checks={reviews} review={review}/>}
  {selected&&detail&&<MapLightbox id="map-detail" trigger={trigger}
   title={selected.low?"Low outside reserves":selected.focus==="Net change"&&detail.start.slice(0,7)!==detail.end.slice(0,7)?"Cash flow explained":selected.focus}
   date={["Safe to use now","In the bank"].includes(selected.focus)?undefined:
     detail.start===detail.end?stamp(detail.start,true):
     detail.start.slice(0,7)===detail.end.slice(0,7)?stamp(detail.start)+"–"+Number(detail.end.slice(-2))+", "+detail.end.slice(0,4):
     stamp(detail.start,true)+" to "+stamp(detail.end,true)}
   onClose={close} onBack={()=>selected.low?setSelected({...selected,low:false}):close()}
   backLabel={selected.low?"Back to "+selected.focus:"Back to map"}
   secondary={selected.low?<MapDetails {...detailProps} row={detail} focus="Low outside reserves"/>:null}>
   <div className="mp-details">
    {selected.focus==="Forecast checks"?
     <CoverageDetails comparison={comparison} controls={controls} row={detail} checks={reviews} scope={scope} f={f} navigate={visit}/>:<>
    {["Opening cash","Closing cash","Net change","Days and weeks"].includes(selected.focus)&&<button className={"mp-low-link"+(detail.low.short?" is-short":"")} onClick={()=>setSelected({...selected,low:true})}>
      <span>Low outside reserves · {stamp(detail.low.date)}</span><b>{money(detail.low.outside)} ›</b>
    </button>}
    <MapDetails {...detailProps} row={detail} focus={selected.focus}/>
    {ledger?.length&&detail.start===d.today&&detail.end===view.months[0].end&&["Money in","Money out"].includes(selected.focus)?
     <details className="mp-posted"><summary>Posted in QuickBooks · {money(selected.focus==="Money in"?postedIn:postedOut)}</summary>
      <small>These amounts are already in the bank and excluded from the forecast above.</small>
      {ledger.filter(m=>selected.focus==="Money in"?m.amount>0:m.amount<0).map(m=><Metric key={m.id} label={stamp(m.date)+" · "+m.label} value={m.amount}/>)}
     </details>:null}
    </>}
    {dirty&&message&&<p role="status" className="mp-draft">{message}</p>}
   </div>
  </MapLightbox>}
  {!broken&&<>
  {originalView&&!originalView.map.failures.length&&<Comparison expanded={!!dirty||!!scenario||mode!=="Expected"} original={originalView.map} view={view} before={originalView.f} after={f} focus={row.start}/>}
  <MapTable view={view} selected={row.start} year={year} filter={y=>{filter(y);setDate(view.months.find(m=>m.start.startsWith(y))!.start);setSelected(null)}} select={v=>{setDate(v);setSelected(null)}} show={show}/>
  </>}
  <div className="mp-row mp-foot">
    <a href="/admin/finance/alerts">See all alerts{alerts?" ("+alerts.count+")":""}</a>
    {!broken&&view.all.first&&<button className="mp-link" onClick={()=>show(view.all,"Low outside reserves")}>Largest gap · {money(view.all.low.short)} on {stamp(view.all.low.date,true)}</button>}
    <button className="mp-link" onClick={()=>visit("reserves")}>Reserve plan</button>
    <button className="mp-link" onClick={()=>visit("jobs")}>Jobs</button>
    <button className="mp-link" onClick={()=>visit("expenses")}>Expenses</button>
  </div>
  <small>Plan revision {revision} · {stamp(view.all.start,true)} to {stamp(view.all.end,true)}. {view.days.findLast(p=>p.incoming)?"Last scheduled receipt "+stamp(view.days.findLast(p=>p.incoming)!.date,true)+".":"No further receipts scheduled."} Unbooked future sales are excluded.</small>
 </section>;
}
