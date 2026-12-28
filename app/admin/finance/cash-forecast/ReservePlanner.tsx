import {fundingPace,fundingSteps} from "./funding-plan.ts";
import {useState} from "react";
import {money,type Book,type Scenario,type Snapshot} from "./model.ts";
import {distribute,type CashPoint,type MapView,type Policy} from "./map-reserves.ts";
import type {PositionDay} from "./cfo.ts";
import {stamp} from "./MapChart.tsx";
import {savedNow} from "./map-summary.ts";
import {readMoney} from "./statement.ts";
import {reserveBalance,reserveDraft,reserveLimitInput,reserveProgress} from "./reserve-summary.ts";
import "./reserve-planner.css";

type Props={
  initialFrom?:string;initialThrough?:string;minimumOnly?:boolean;d:Snapshot;view:MapView;book:Book;scenario?:Scenario;coverage?:PositionDay[];preview?:boolean;
  returnToForm:()=>void;apply:(b:Book)=>void;update:(s:Partial<Scenario>)=>void;
};
type Screen="Balances"|"Schedule"|"Adjust";
type Edits={tax?:string;operating?:string};
const format=(v:number|string)=>typeof v==="number"?money(v):v;
const asDate=(date:string)=>stamp(date,true);

function Amount({name,value}:{name:string;value:number|string}){
 return <div className="rv-amount"><span>{name}</span><b className={typeof value==="number"&&value<0?"rv-loss":undefined}>{format(value)}</b></div>;
}

function TransferNote({point,kind,days}:{point:CashPoint;kind:"operating"|"tax";days:number}){
 const transfer=point.transfer;
 if(!transfer)return null;
 const operating=kind==="operating";
 const reason=operating?transfer.operatingReason:transfer.taxReason;
 if(!reason)return null;
 const requested=operating?transfer.operatingRequested:transfer.taxRequested;
 const sent=operating?point.toOperating:point.toTax;
 const limit=operating?transfer.operatingLimit:transfer.taxLimit;
 return <div className="rv-note">
   <p><strong>{operating?"Operating":"Tax"} · {asDate(point.date)}</strong><br/>
     {sent?money(sent)+" of "+money(requested)+" planned. ":"No transfer planned. "}{reason}</p>
   {limit&&sent===Math.max(0,limit.room)&&point.cap[kind]!==0&&<details>
     <summary>What limits this transfer?</summary>
     <p>The {days}-day forecast has the least room on {asDate(limit.date)} {limit.beforeDeposits?"before deposits":"after deposits"}.</p>
     <Amount name="Bank balance after bills" value={limit.bank}/>
     {limit.restricted>0&&<Amount name="Holds and unmatched deposits" value={-limit.restricted}/>}
     {limit.jobs>0&&<Amount name="Customer funds" value={-limit.jobs}/>}
     {limit.principal>0&&<Amount name="Borrowed funds" value={-limit.principal}/>}
     {limit.minimum>0&&<Amount name="Cash minimum" value={-limit.minimum}/>}
     {limit.operating>0&&<Amount name="Operating savings" value={-limit.operating}/>}
     {limit.tax>0&&<Amount name="Protected for taxes" value={-limit.tax}/>}
     <Amount name={limit.room<0?"Shortfall before transfer":"Room for this transfer"} value={limit.room}/>
   </details>}
 </div>;
}

export function ReserveProgress({view,point}:{view:MapView;point:CashPoint}){
 const progress=reserveProgress(view,point);
 const pace=fundingPace(view);
 const deadline=view.operatingDeadline;
 return <>
   {view.operatingGoal>0&&<div className="rv-total">
     <Amount name={"Operating goal"+(deadline?" by "+asDate(deadline):"")} value={view.operatingGoal}/>
     <Amount name={"Required by "+asDate(point.date)} value={point.plannedOperating}/>
     <Amount name="Covered by projected savings" value={point.operating}/>
   </div>}
   {pace.remaining>0&&<div className="rv-path">
     <h4>Operating reserve schedule</h4>
     {pace.average!==null&&<p>To reach the goal, average <b>{money(pace.average)}</b> over {pace.count} remaining {pace.count===1?"date":"dates"} on the 1st and 15th.</p>}
     {pace.next&&<Amount name="Next check" value={asDate(pace.next.date)}/>}
     {pace.first?<Amount name={"Next projected addition · "+asDate(pace.first.date)} value={pace.first.toOperating}/>:
       <p>The cash check finds no room for an operating transfer through {asDate(view.all.end)}. The full requirement stays in the plan.</p>}
     <small>Each check includes missed amounts. Only cash left after protected funds, the cash minimum and {view.policy.lookAhead} days of bills can move to savings.</small>
   </div>}
   {!!progress.deadlineGap&&deadline&&progress.deadlineGap!==progress.remaining&&<p>Projected savings gap on {asDate(deadline)} is {money(progress.deadlineGap)}.</p>}
   {progress.remaining>0&&progress.reached&&<p>Projected to reach the goal on {asDate(progress.reached)}.</p>}
   {progress.operatingMiss&&<TransferNote point={progress.operatingMiss} kind="operating" days={view.policy.lookAhead}/>}
   {point.opGap>0&&progress.next&&<p>The plan tries again on {asDate(progress.next)}, including {money(point.opGap)} still needed.
     {progress.operatingCatchUp&&" Operating savings catch up to schedule on "+asDate(progress.operatingCatchUp)+"."}</p>}
   {progress.taxMiss&&<TransferNote point={progress.taxMiss} kind="tax" days={view.policy.lookAhead}/>}
 </>;
}

function Balances({d,view,preview,through,select}:{d:Snapshot;view:MapView;preview:boolean;through:string;select:(date:string)=>void}){
 const totals=reserveBalance(d,view.days,through);
 const spend=preview||!totals||!d.fresh||!d.connected?null:view.available;
 const point=totals?.point;
 const rows=totals&&point?[
   ["Saved now",totals.openingTax,totals.openingOperating],
   ["Required",point.plannedTax,point.plannedOperating],
   ["Transfers that fit",totals.addedTax,totals.addedOperating],
   ["Savings used",-totals.paid,0],
   ["Covered",point.tax,point.operating],
   ["Still to fund",point.taxGap,point.opGap]
 ] as const:null;
 return <>
   <div className="rv-now">
     <Amount name="Saved now" value={savedNow(d).total??"Check bank"}/>
     <Amount name="Safe to spend now" value={spend??"Needs review"}/>
   </div>
   {(!d.fresh||!d.connected)&&<p role="alert">Check QuickBooks. These are the last saved balances.</p>}
   {spend===null&&<small>{view.problems[0]??(preview?"Check the saved plan before spending.":"Check the bank balances before spending.")}</small>}
   <label className="rv-through">Forecast through
     <select value={through} onChange={e=>select(e.target.value)}>
       {view.months.map(m=><option key={m.end} value={m.end}>{asDate(m.end)}</option>)}
     </select>
   </label>
   {rows&&totals&&point?<>
     {view.taxReview&&<p role="alert">{view.taxReview}</p>}
     <p>Both reserves count in full. Covered amounts include only savings already in the bank and projected transfers that fit after bills.</p>
     <div role="table" aria-label={"Savings from "+asDate(d.today)+" through "+asDate(through)}
       className={"rv-ledger"+(rows.some(([,a,b])=>Math.max(Math.abs(a),Math.abs(b))>=10000000)?" rv-wide":"")}>
       <div role="row"><span role="columnheader">Reserve</span><b role="columnheader">Tax</b><b role="columnheader">Operating</b></div>
       {rows.map(([name,tax,operating])=><div role="row" className={name==="Required"?"rv-balance":undefined} key={name}>
         <span role="rowheader">{name}</span><span role="cell">{money(tax)}</span><span role="cell">{money(operating)}</span>
       </div>)}
     </div>
     <div className="rv-total">
       <Amount name="Projected bank balance" value={point.cash}/>
       <Amount name="Required reserves" value={-point.plannedTax-point.plannedOperating}/>
       {point.restricted>0&&<Amount name="Holds and unmatched deposits" value={-point.restricted}/>}
       <Amount name={totals.after<0?"Funding gap":"Available operating cash"} value={totals.after}/>
     </div>
     <p>A gap means the plan needs more cash. This forecast moves no money at the bank.</p>
     <ReserveProgress view={view} point={point}/>
     {totals.paid>0&&<p>Tax payments use {money(totals.paid)} of savings. The bank balance already includes those payments.</p>}
     {!d.taxBasis?.confirmed&&<small>Verify the estimated tax goal with your accountant.</small>}
   </>:<p role="alert">Check the tax and operating balances in QuickBooks before using the breakdown.</p>}
 </>;
}

function Rules({policy,book,scenario,onChange}:{policy:Policy;book:Book;scenario?:Scenario;onChange:(v:Policy)=>void}){
 const [error,say]=useState("");
 const minimum=scenario?.reservePlan?.minimum??book.rules.minimum??book.base.reservePlan?.minimum;
 return <details className="rv-rules">
   <summary>Automatic savings rules</summary>
   <p>Both reserves are required. On the 1st and 15th, the cash check shows how much could move after bills, protected funds and your minimum balance.</p>
   <p>{policy.priority==="Tax"?"Tax comes first. Even if you pause tax transfers, the forecast protects expected taxes before adding to operating savings."
     :"Operating savings come first. This can leave tax savings short. The spending check still accounts for unpaid taxes."}</p>
   <form key={JSON.stringify(policy)} onSubmit={e=>{
     e.preventDefault();
     const form=new FormData(e.currentTarget);
     const min=readMoney(String(form.get("min")));
     if(min===null||min<0||min>1e11)return say("Enter a minimum from $0 to $1 billion.");
     say("");
     onChange({...policy,minimum:min,lookAhead:Number(form.get("days")),priority:form.get("priority")==="Tax"?"Tax":"Operating"});
   }}>
     <label>Minimum to keep after savings ($)<input name="min" inputMode="decimal" defaultValue={minimum===undefined?"":(minimum/100).toFixed(2)} required/></label>
     <label>Days of bills to check<input name="days" type="number" min={1} max={365} required defaultValue={policy.lookAhead}/></label>
     <label>Save for this first<select name="priority" defaultValue={policy.priority}><option>Tax</option><option>Operating</option></select></label>
     {error&&<p role="alert">{error}</p>}
     <button className="cp-primary">Preview settings</button>
   </form>
 </details>;
}

export default function ReservePlanner({initialFrom,initialThrough,minimumOnly,d,view,book,scenario,preview=false,coverage,apply,update,returnToForm}:Props){
 const {policy,days}=view;
 const due=days.filter(v=>v.due);
 const [screen,show]=useState<Screen>("Balances");
 const initialMonth=initialThrough&&view.months.find(m=>m.end>=initialThrough)?.end;
 // Keep a selected period on drill-through. General editing starts at the next eligible date.
 const [date,select]=useState(due.find(p=>p.date>=(initialFrom??""))?.date??due.at(-1)?.date??"");
 const [last,until]=useState(date);
 const [year,choose]=useState(date?.slice(0,4));
 const [target,through]=useState(initialMonth||"");
 const [error,say]=useState("");
 const [edits,edit]=useState<Edits>({});
 if(view.failures.length||!due.length)return <p role="alert">Check the forecast before planning savings. {view.failures[0]}</p>;
 const start=due.find(p=>p.date===date)?.date??due[0].date;
 const end=due.find(p=>p.date===last&&p.date>=start)?.date??start;
 const deadline=view.operatingDeadline;
 const goalMonth=deadline&&deadline>=start?view.months.find(m=>m.end>=deadline)?.end:undefined;
 const close=view.months.find(m=>m.end===target)?.end??goalMonth??view.months.find(m=>m.end>=start)!.end;
 const steps=fundingSteps(view);
 const activeYear=due.some(p=>p.date.startsWith(year))?year:due[0].date.slice(0,4);
 const at=(next:string)=>{select(next);until(next);choose(next.slice(0,4));edit({})};
 const change=(plan:Policy,settings=false)=>{
   // Adjusting a transfer must never silently confirm an unset cash minimum.
   const {minimum,...rest}=plan;
   if(scenario)update({reservePlan:{...rest,minimum:settings?minimum:scenario.reservePlan?.minimum}});
   else apply({...book,rules:settings?{...book.rules,minimum}:book.rules,base:{
     ...book.base,reservePlan:{...rest,minimum:settings?undefined:book.base.reservePlan?.minimum}
   }});
   edit({});
 };
 if(minimumOnly)return <form className="cr-form" onSubmit={event=>{
    event.preventDefault();
    const minimum=readMoney(String(new FormData(event.currentTarget).get("minimum")));
    if(minimum===null||minimum<0||minimum>1e11)return say("Enter $0 to $1 billion.");
    change({...policy,minimum},true);
 }}>
   <p>Set the amount to keep after savings. This affects alerts and planned savings. No money moves.</p>
   <label>Minimum after savings ($)<input inputMode="decimal" name="minimum" required defaultValue={view.minimumSet?(policy.minimum/100).toFixed(2):""}/></label>
   {error&&<p role="alert">{error}</p>}
   <button type="submit" className="cp-primary">Preview minimum</button>
 </form>;
 const span=due.filter(p=>p.date>=start&&p.date<=end);
 const draft=reserveDraft(policy,span.map(p=>p.date),edits);
 const forecast=screen==="Adjust"&&coverage&&"plan" in draft&&draft.plan!==policy
   ?distribute(d,days,coverage,draft.plan):days;
 const selected=forecast.filter(p=>p.due&&p.date>=start&&p.date<=end);
 const lastPoint=selected.at(-1)!;
 const dates=due.filter(v=>v.date.startsWith(activeYear));
 const known=savedNow(d).tax!==null;
 const added=dates.reduce((n,p)=>n+p.toTax+p.toOperating,0);
 const next=forecast.find(v=>v.date>end&&(v.toOperating||v.toTax));
 const caught=forecast.find(v=>v.date>end&&!v.taxGap&&!v.opGap);
 const operatingMiss=selected.find(p=>p.transfer?.operatingReason);
 const taxMiss=selected.find(p=>p.transfer?.taxReason);
 return <section className="mp-reserves rv">
   <div className="rv-tabs" role="group" aria-label="Savings views">
     {(["Balances","Schedule","Adjust"] as const).map(v=><button key={v} type="button" aria-pressed={screen===v} onClick={()=>show(v)}>{v}</button>)}
   </div>
   {screen==="Balances"&&<>
     <Balances d={d} view={view} preview={preview} through={close} select={through}/>
     <Rules policy={policy} book={book} scenario={scenario} onChange={plan=>change(plan,true)}/>
   </>}
   {screen==="Schedule"&&<>
     <label className="rv-through">Planned transfers
       <select value={activeYear} onChange={e=>choose(e.target.value)}>
         {[...new Set(due.map(v=>v.date.slice(0,4)))].map(y=><option key={y}>{y}</option>)}
       </select>
     </label>
     <p>{!known?"Check the bank balances to see planned transfers.":added?
       "Projected transfers cover "+money(added)+" across these dates.":"No transfers pass the cash check on these dates."} Pick a date to adjust it.</p>
     {known&&dates.some(v=>v.short>0)&&<small>The plan needs additional cash on some dates.</small>}
     {known&&<p>The amounts below are new reserve requirements. A transfer limit never cancels them. Uncovered amounts carry forward.</p>}
     <div className={"rv-dates"+(dates.some(v=>Math.max(v.budgetTax,v.budgetOperating)>=10000000)?" rv-wide":"")}>
       <div className="rv-labels"><span>Date</span><span>To tax</span><span>To operating</span></div>
       {dates.map(v=>{
         const step=steps.get(v.date)!;
         const pace=fundingPace(view,v);
         const status=known&&v.transfer?.operatingReason?"Operating · "+v.transfer.operatingReason:
           known&&v.transfer?.taxReason?"Tax · "+v.transfer.taxReason:
           !v.covered?"Check upcoming bills":v.cap.tax===0&&v.cap.operating===0?"Paused":
           v.cap.tax!==undefined||v.cap.operating!==undefined?"Limits set":"";
         return <button key={v.date} type="button" className="mp-limit"
           aria-label={"Edit "+asDate(v.date)+(known?", tax "+money(v.budgetTax)+", operating "+money(v.budgetOperating):", check balances")+(status?", "+status:"")}
           onClick={()=>{at(v.date);show("Adjust");returnToForm()}}>
           <b>{stamp(v.date)}</b><span>{known?money(v.budgetTax):"Check"}</span><span>{known?money(v.budgetOperating):"Check"}</span>
           {known&&v.operatingTarget>0&&<>
             {step.requested>0&&<small>To save · {step.newDue>0?money(step.newDue)+" new":""}{step.carried>0?(step.newDue?" + ":"")+money(step.carried)+" carried forward":""}</small>}
             <small>Operating · {money(step.balance)} of {money(v.plannedOperating)} covered</small>
             {step.behind>0&&<small>Behind by {money(step.behind)}{pace.average!==null?" · Need "+money(pace.average)+" on average over "+pace.count+" remaining "+(pace.count===1?"date":"dates"):""}</small>}
           </>}
           {known&&v.taxTarget+v.tax>0&&<small>Tax · {money(v.tax)} of {money(v.plannedTax)} covered</small>}
           {status&&<small className="rv-reason">{status}</small>}
         </button>;
       })}
     </div>
   </>}
   {screen==="Adjust"&&<form onSubmit={e=>{e.preventDefault();if("plan" in draft)change(draft.plan)}}>
     <div className="rv-fields">
       <label>From<select value={start} onChange={e=>{
         const value=e.target.value;
         select(value);choose(value.slice(0,4));
         if(start===end||value>end)until(value);
       }}>
         {due.map(p=><option key={p.date} value={p.date} label={asDate(p.date)}>{p.date}</option>)}
       </select></label>
       <label>Through<select value={end} onChange={e=>until(e.target.value)}>
         {due.filter(p=>p.date>=start).map(p=><option key={p.date} value={p.date} label={asDate(p.date)}>{p.date}</option>)}
       </select></label>
       {(["tax","operating"] as const).map(field=>{
         const input=reserveLimitInput(span,field);
         return <label key={field}>{field==="tax"?"Tax":"Operating"} limit ($)
           <input name={field} inputMode="decimal" value={edits[field]??input.value}
             placeholder={edits[field]===undefined?input.placeholder:"Automatic"} onChange={e=>edit({...edits,[field]:e.target.value})}/>
         </label>;
       })}
     </div>
     <div className="rv-actions">
       <button type="button" onClick={()=>edit({tax:"0",operating:"0"})}>Pause both</button>
       <button type="button" onClick={()=>edit({tax:"",operating:""})}>Resume both</button>
     </div>
     {"error" in draft?<p role="alert">{draft.error}</p>:<button className="cp-primary">Preview transfers</button>}
     <p>Limits apply on each selected date. Clear a limit for automatic savings. Enter $0 to pause it.</p>
     {(["tax","operating"] as const).some(k=>edits[k]===undefined&&reserveLimitInput(span,k).placeholder==="Varies")&&
       <small>“Varies” keeps each date’s own limit unless you type a new one or resume both.</small>}
     {"plan" in draft&&(!known||!coverage?<p>Check the bank balances and upcoming bills before relying on this plan.</p>:<div aria-live="polite">
       <h3>{selected.length===1?asDate(start):selected.length+" scheduled dates"}</h3>
       <div className="rv-total">
         <Amount name="Tax transfers that fit" value={selected.reduce((n,p)=>n+p.toTax,0)}/>
         <Amount name="Operating transfers that fit" value={selected.reduce((n,p)=>n+p.toOperating,0)}/>
         <Amount name={"Projected coverage by "+asDate(end)} value={lastPoint.tax+lastPoint.operating}/>
       </div>
       {operatingMiss&&<TransferNote point={operatingMiss} kind="operating" days={policy.lookAhead}/>}
       {taxMiss&&<TransferNote point={taxMiss} kind="tax" days={policy.lookAhead}/>}
       <p>{next?"Next transfer after this period is "+money(next.toTax+next.toOperating)+" on "+asDate(next.date)+".":"No later transfer is planned."}
         {" "}{lastPoint.taxGap||lastPoint.opGap?caught?"Both reserves catch up to schedule on "+asDate(caught.date)+".":"The forecast does not catch up to both schedules.":"Both reserves are on schedule on "+asDate(end)+"."}</p>
     </div>)}
     <small>This preview moves no money at the bank. Pausing tax savings does not change tax due.</small>
   </form>}
 </section>;
}
