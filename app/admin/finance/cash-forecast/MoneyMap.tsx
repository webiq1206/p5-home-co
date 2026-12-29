import {useMemo,useState,type ReactNode,type RefObject} from "react";
import {money,plan,type Snapshot,type Book,type Scenario,type Forecast,type Move,type Mode} from "./model.ts";
import {decisions,type DecisionReport} from "./cfo.ts";
import {mapFor,period,type Period} from "./map-reserves.ts";
import {displayYear,savedNow} from "./map-summary.ts";
import {CoverageDetails} from "./MapCoverage.tsx";
import {compareScope,checkMessages} from "./forecast-coverage.ts";
import {MapPrior} from "./MapPrior.tsx";
import {buildSummary,invoiceContext} from "./map-job-cash.ts";
import type {FinancialDetails} from "./sources.ts";
import {MapTable} from "./MapTable.tsx";
import {stamp} from "./MapChart.tsx";
import {MapDetails,Metric,type Focus} from "./MapDetails.tsx";
import {Comparison} from "./MapComparison.tsx";
import type {BankActivity} from "./map-bank.ts";
import "./money-map.css";
import {CashRisk} from "./CashRisk.tsx";
import {statementMatches} from "./bank-opening.ts";
import {reviewLedger,cashOf} from "./job-register.ts";
import {JobLedger,ExpensesLedger} from "./LedgerDetails.tsx";
import {ProjectSheets,type BudgetState} from "./ProjectCostReview.tsx";
import {MapLightbox} from "./MapLightbox.tsx";

import {MapWhatIf} from "./MapWhatIf.tsx";
import {BankReview} from "./BankReview.tsx";
import {endAvailable,cardReview} from "./map-review.ts";
import "./map-overview.css";

export type Selection={start:string;end:string;focus:Focus|"Forecast checks"|"Job totals"|"Company expenses";low?:boolean};

type Props={
 budgets:BudgetState;
 documents?:FinancialDetails["documents"];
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
export function MoneyMap({budgets,documents,raw,projects,mapYear,setMapYear,scope,selected,setSelected,trigger,more,toggle,confirmed,view,d,f,book,scenario,mode,report,original,dirty,busy,preview,message,revision,alerts,activity,items,inspect,navigate,draftTools,planTools}:Props){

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
 const [panel,setPanel]=useState<"Expected"|"Bank check"|"What if?">("Expected");
 const [date,setDate]=useState(d.today);
 function filterYear(next:string){
   const first=view.months.find(m=>m.start.startsWith(next));
   if(first){setMapYear(next);setDate(first.start);setSelected(null)}
 }
 const year=view.years.some(y=>y.start.slice(0,4)===mapYear)?mapYear:"";
 const row=view.months.find(p=>p.start===date)??view.months[0];
 const record=d.bankRecord;
 const checked=statementMatches(d);
 const comparisonYear=displayYear(view,"");
 const annual=displayYear(view,year);
 const savedYear=originalView&&!originalView.map.failures.length?displayYear(originalView.map,year):null;
 const saving=savedNow(d);
 const changeInCash=savedYear?annual.closing-savedYear.closing:null;
 const audit=useMemo(()=>reviewLedger(d,f,annual),[d,f,annual]);
 const cards=cardReview(d,f);
 const checks=[...new Set([...reviews,...audit.issues,...cards.issues,...d.integrityChecks??[]])];
 const closing=endAvailable(annual);
 const estimated=!d.accounts.length||!checked||saving.tax===null;
 const inPlan=panel==="Expected";
 const inBank=panel==="Bank check";
 const broken=view.failures.length>0||!audit.matched;
 const companyOut=cashOf(audit.company).outgoing;
 const jobOut=annual.outgoing-companyOut;
 const endPlan=annual.points.at(-1)!;
 const yearLabel=annual.start.slice(0,4);
 const full=annual.start.endsWith("-01-01")&&annual.end.endsWith("-12-31");
 const range=full?yearLabel:stamp(annual.start)+" to "+stamp(annual.end,true);
 const review=()=>setSelected({start:annual.start,end:annual.end,focus:"Forecast checks"});
 const receipts=view.months[0].points.flatMap(p=>p.items.filter(m=>m.amount>0));
 const blocked=!!checks.length||!checked||saving.tax===null||broken||!!comparison?.issues.length||!!preview||!!dirty||!!scenario||mode!=="Expected"||!activity||!!activity.partial||!!alerts?.critical||!alerts;
 const safe=blocked?null:view.available;
 const missing=!d.accounts.length;
 const fundsKnown=!missing&&saving.tax!==null&&!broken;
 const planName=scenario?"Preview · "+scenario.name:preview?"Preview":book.base.name;
 const sync=formatSync(d.evidence?.lastComplete??d.sync);

 const ledger=activity&&!activity.partial?activity.items:null;
 const postedIn=ledger?.reduce((n,m)=>n+Math.max(0,m.amount),0)??0;
 const postedOut=ledger?.reduce((n,m)=>n+Math.max(0,-m.amount),0)??0;
 const focused=selected&&view.days.filter(p=>p.date>=selected.start&&p.date<=selected.end);
 const detail=focused?.length?period(focused):null;
 const credits=detail&&detail.start.slice(0,7)!==detail.end.slice(0,7)?invoiceContext(documents,raw,detail,f):undefined;
 const builds=buildSummary(f,annual);
 function show(v:Period,focus:Selection["focus"]){
   setSelected({start:v.start,end:v.end,focus});
 }
 const visit=navigate;
 const close=()=>setSelected(null);
 const detailProps={scope,credits,preview:!!(dirty||scenario||preview||mode!=="Expected"),balanceSync:formatSync(d.balanceSync),view:blocked?{...view,available:null,problems:[...new Set([...view.problems,...checks])]}:view,f,d,activity,items,navigate:visit,inspect};
 return <section className="mp" id="map-top" tabIndex={-1} aria-label="Money Map">
  <div className="mp-row mp-head">
    <h1>Money Map</h1>
    <div className="mp-switch">
      <button onClick={()=>visit("project-list")} className={projects.active?"ps-active":""}>Jobs{projects.off>0&&<small>{projects.off} {projects.off===1?"proposal":"proposals"} off</small>}</button>
      <button onClick={()=>visit("expenses")}>Expenses</button>
      <button className="cp-primary" onClick={()=>visit("timing")} aria-label="Edit payments">Payments</button>
      <button aria-label={more?"Done":"More tools"} aria-expanded={more} aria-controls="mp-options" onClick={()=>toggle(!more)}>{more?"Done":"…"}</button>
    </div>
  </div>
  <section id="mp-options" hidden={!more} className="mp-more">{planTools(visit)}</section>
  <div className="mp-source">
    <span><span className="mm-plan">{planName}{mode!=="Expected"?" · "+mode:""}{dirty?" · Draft":""} · </span>{d.fresh?"QuickBooks":"Check QuickBooks"} · <time title={sync}>{sync}</time></span>
    {!broken&&<button className="mv-check" onClick={review}>{checks.length?"Review forecast":"Forecast checks"} ›</button>}
  </div>
  <ProjectSheets state={budgets}/>
  {(!d.connected||!d.fresh||missing)&&<p className="mp-warning" role="alert">{!d.connected?"QuickBooks is disconnected.":missing?"Bank balances unavailable.":"Using the last saved figures."} <a href="/admin/finance/health">Check sync</a></p>}
  {!missing&&saving.tax===null&&<p className="mp-warning" role="alert">Check both savings accounts. Projected cash after savings is an estimate until the balances are verified.</p>}
  {alerts?.critical&&<a className="mp-red" href="/admin/finance/alerts">{alerts.critical} · See all {alerts.count}</a>}
  {(message||dirty||scenario||busy||projects.active)&&<div className="mp-draft">
   {projects.active&&<button onClick={()=>visit("project-list")} className="mp-link">{projects.summary} · Adjust projects</button>}
   {message&&<small role="status">{message}</small>}{draftTools}</div>}
  {!broken&&<div className="mm-modes" role="group" aria-label="Money Map views">
   {(["Bank check","Expected","What if?"] as const).map(name=><button key={name} aria-pressed={panel===name} onClick={()=>setPanel(name)}>{name}</button>)}
  </div>}
  {broken?<div className="mp-warning" role="alert">
   <b>Forecast paused. The totals don’t match.</b><p>{view.failures[0]??"Check the payments assigned to each job."}</p>
   <button onClick={review}>Review forecast</button>
   </div>:<>
   {!inPlan&&<div className="mm-range">
     <strong>{inBank?"Bank and books":"Test a change"}</strong>
     <label>Year <select aria-label="Year" value={yearLabel} onChange={e=>filterYear(e.target.value)}>
       {view.years.map(y=><option key={y.start}>{y.start.slice(0,4)}</option>)}
     </select></label>
   </div>}
   {panel==="What if?"&&blocked&&<p className="mp-warning">Provisional forecast. Review open items before using these estimates for spending.</p>}
   {panel==="What if?"?<MapWhatIf view={view} annual={annual} d={d} f={f} edit={()=>visit("timing")}/>:<>
   <section className="mm-balance" aria-label="Cash at a glance">
     <button className="mp-stat" onClick={()=>show(view.months[0],"In the bank")}>
       <span>{d.bankPreview?"Bank preview":record?"Checking available":checked?"Checked bank total":"QuickBooks total"}</span>
       <small>{record&&!d.bankPreview?stamp(record.date,true):checked||d.bankPreview?stamp(d.today,true):"Bank unverified"}</small>
       <b>{missing?"Unavailable":money(!d.bankPreview&&record?record.available:d.bank)}</b>
     </button>
     <button className="mm-end" onClick={()=>show(annual,"Savings and available cash")}>
       <span>{stamp(annual.end,true)}</span><small>{closing<0&&fundsKnown?"Gap after reserves & holds":"After reserves & holds"}</small>
       <b className={closing<0?"mp-red":""}>{!fundsKnown?"Check balances":money(closing)}</b>
     </button>
     {fundsKnown?<button className={"mm-low"+(annual.low.outside<0?" mm-negative":annual.low.short||estimated?" mm-watch":"")} onClick={()=>show(annual,"Lowest cash after savings")}>
       <span>{range} low after savings · {stamp(annual.low.date)}</span>
       <b>{money(annual.low.outside)} ›</b>
       <small>{annual.low.outside<0?"First funding gap "+stamp(annual.points.find(p=>p.outside<0)!.date,true)+".":!view.minimumSet?"Set a cash minimum.":annual.low.short?money(annual.low.short)+" below minimum. First gap "+stamp(annual.first!,true)+".":"Minimum "+money(view.policy.minimum)+"."} {blocked?"Provisional forecast.":""}</small>
     </button>:<button className="mm-low mm-watch" onClick={()=>visit("cash-checks")}>
       <span>Verify balances to see the lowest available cash ›</span>
     </button>}
   </section>
   {inBank&&<>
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
   <div className="mp-snapshot mm-check-limit">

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
    <BankReview d={d} f={f} activity={activity} visit={visit} bank={()=>show(view.months[0],"In the bank")} review={review} jobs={()=>show(annual,"Job totals")}/>
   </>}
   {inPlan&&<section className="mm-review">
    <button onClick={()=>setPanel("Bank check")}>
     <strong>Review payments ›</strong>
     <small>Cards {money(d.cards)}{cards.unconfirmed.length?" · Check dates":""}</small>
     <small>{safe===null?"Spending limit unverified":"Safe to spend "+money(safe)}</small>
    </button>
    <button onClick={()=>visit("reserves")}>
     <strong>Savings plan ›</strong>
     {saving.operating===null||broken?<small>Check savings balances</small>:<>
       <small>{yearLabel} operating reserve · {money(endPlan.plannedOperating)}</small>
       <small>{view.taxReview?"Tax plan incomplete":"Estimated tax"} · {money(endPlan.plannedTax)}</small>
       <small>{endPlan.opGap||endPlan.taxGap?"Check transfer coverage":"Transfers covered in plan"}</small>
     </>}
    </button>
   </section>}
   <section className="jl-summary" aria-label={"Forecast breakdown for "+range}>
    <button onClick={()=>show(annual,"Job totals")}>
      <strong>Job costs ›</strong>
      <small>{range} · {audit.jobs.filter(j=>j.active).length} jobs</small>
      <span>{money(jobOut)}</span>
      {!!audit.issues.length&&<small className="mp-red">Check figures</small>}
    </button>
    <button onClick={()=>show(annual,"Company expenses")}>
      <strong>Company costs ›</strong>
      <small>{range}</small>
      <span>{money(companyOut)}</span>
    </button>
    {inPlan&&builds.map(build=><button key={build.id} className="jl-reserve" onClick={()=>visit("project-list")}>
      <strong>{build.name} · {range} ›</strong>
      <small>{build.phases.map(p=>p.title+" "+p.state.toLowerCase()).join(" · ")}</small>
      {build.asOf&&<small>Using the saved estimate from {formatSync(build.asOf)}. Check QuickBooks.</small>}
    </button>)}
    {inBank&&view.operatingGoal>0&&<button className="jl-reserve" onClick={()=>visit("reserves")}>
      <strong>Operating reserve goal · {money(view.operatingGoal)} ›</strong>
      <small>{saving.operating===null||missing?"Check savings balance":range+" · "+money(annual.toOperating)+" added · "+money(Math.max(0,view.operatingGoal-endPlan.operating))+" left to save"}</small>
    </button>}
   </section>
   {(inBank||changeInCash!==null)&&<div className="ps-close">
    <button onClick={()=>show(annual,"Net change")}><span>{d.bankPreview?"Preview on ":"Projected bank on "}{stamp(annual.end,true)}</span>
      <b className={annual.closing<0?"mp-red":""}>{missing?"Unavailable":money(annual.closing)} ›</b>
    </button>
    {changeInCash!==null&&<button className="ps-diff" aria-label="View impact" onClick={()=>visit("mp-impact")}>
     <span>Bank change from saved plan</span><b>{changeInCash>0?"+":""}{money(changeInCash)} ›</b>
    </button>}
   </div>}
   </>}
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
    {selected.focus==="Job totals"?<JobLedger budgets={budgets} audit={audit} register={d.register} current={!!d.budgetCoverage?.current} items={items} inspect={inspect} choose={()=>visit("project-list")}/>:
     selected.focus==="Company expenses"?<ExpensesLedger audit={audit} items={items} edit={()=>visit("expenses")}/>:
     selected.focus==="Forecast checks"?
     <CoverageDetails notes={projects.notes} checks={checks} scope={scope} f={f} navigate={visit}/>:<>
    {fundsKnown&&["Opening cash","Closing cash","Net change","Days and weeks"].includes(selected.focus)&&<button className={"mp-low-link"+(detail.low.short?" is-short":"")} onClick={()=>setSelected({...selected,low:true})}>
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
  {!broken&&(inBank||inPlan)&&<>
  {originalView&&!originalView.map.failures.length&&<Comparison expanded={false} original={originalView.map} view={detailProps.view} before={originalView.f} after={f} focus={row.start}/>}
  {inPlan&&(!year||comparisonYear.start.startsWith(year)||Number(year)===Number(comparisonYear.start.slice(0,4))-1)&&
    <MapPrior raw={raw} f={f} documents={documents} range={comparisonYear}/>}
  {inPlan&&<MapTable view={view} known={fundsKnown} selected={row.start} year={year} filter={filterYear} select={v=>{setDate(v);setSelected(null)}} show={show}/>}
  </>}
  <div className="mp-row mp-foot">
    <button className="mp-link" onClick={()=>visit("advisor")}>Ask CFO</button>
    <a href="/admin/finance/alerts">See all alerts{alerts?" ("+alerts.count+")":""}</a>
    {fundsKnown&&view.all.first&&<button className="mp-link" onClick={()=>show(view.all,"Lowest cash after savings")}>{view.policy.minimum?"Largest gap to minimum":"Largest gap to zero"} · {money(view.all.low.short)} on {stamp(view.all.low.date,true)}</button>}
    <button className="mp-link" onClick={()=>visit("reserves")}>Reserve plan</button>
    <button className="mp-link" onClick={()=>visit("jobs")}>Jobs</button>
    <button className="mp-link" onClick={()=>visit("expenses")}>Expenses</button>
  </div>
  <small>Plan revision {revision} · {stamp(view.all.start,true)} to {stamp(view.all.end,true)}. {view.days.findLast(p=>p.incoming)?"Last scheduled receipt "+stamp(view.days.findLast(p=>p.incoming)!.date,true)+".":"No further receipts scheduled."} Unbooked future sales are excluded.</small>
 </section>;
}
