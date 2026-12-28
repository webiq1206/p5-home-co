"use client";
import {useState,useMemo,useEffect,useRef} from "react";
import {Monthly, Corrections, JobSelection, SourceCheck} from "./CashView.tsx";
import {confirmed, stages, type ForecastJob, type Stage} from "./projects.ts";
import {useRouter} from "next/navigation";
import {BookReview} from "./BookReview.tsx";
import {Walkthrough} from "../../Walkthrough.tsx";
import {scheduleChecks} from "./job-register.ts";
import {reviewGuide} from "./review-guide.ts";
import type {ReviewData} from "../../../lib/finance/qbo/review.ts";
import {committedView,decisions} from "./cfo.ts";
import {BalanceSources,CashChecks,DraftStatus} from "./CashChecks.tsx";
import {needsOwner} from "./review-groups.ts";
import {Checks,type HistoryRow} from "./Checks.tsx";
import {renewals} from "./controls.ts";
import {BatchPlan} from "./BatchPlan.tsx";
import {DecisionBoard,DecisionMethod} from "./DecisionBoard.tsx";
import {AdvisorPanel} from "./AdvisorPanel.tsx";
import {FinanceLens} from "./FinanceLens.tsx";
import {JobDates,ScenarioCosts} from "./ForecastControls.tsx";
import {visibleScenarios,comparisonChanges,markNewScenarios,prepareOrigins,type OriginalTotals} from "./scenario-origin.ts";
import {ScenarioView} from "./ScenarioView.tsx";
import {combinedView,bestPrefix} from "./scenario-view.ts";
import {ProgressPayments} from "./ProgressPayments.tsx";
import {contractReceipt,protectedMove} from "./matching.ts";
import type {FinancialDetails} from "./sources.ts";
import {catchUpBooks,currentBookRevision,savePlan,checkBalanceSheet,restoreRevision,refreshBooks} from "./actions.ts";
import {LiveBooks} from "../projects/LiveBooks.tsx";
import {Costs,gaps} from "./Costs.tsx";
import {costName} from "./cost-rules.ts";
import {Income} from "./Income.tsx";
import {EntryEditor} from "./EntryEditor.tsx";
import {MapLightbox} from "./MapLightbox.tsx";
import {OpeningReview} from "./OpeningReview.tsx";
import {previewOpening,statementMatches,type Opening} from "./bank-opening.ts";
import {MoneyMap,type Selection} from "./MoneyMap.tsx";
import SheetReview from "./SheetReview.tsx";
import {mapFor} from "./map-reserves.ts";
import {incorporate} from "./MapComparison.tsx";
import {paymentRows} from "./payment-changes.ts";
import {PaymentChanges} from "./PaymentChanges.tsx";
import {ProjectSelection} from "./ProjectSelection.tsx";
import {projectView,type ProjectChoices} from "./project-selection.ts";
import {ProjectImpact} from "./MapCoverage.tsx";
import {displayYear} from "./map-summary.ts";
import {coverageNotes} from "./forecast-coverage.ts";
import {MapExport} from "./MapExport.tsx";
import ReservePlanner from "./ReservePlanner.tsx";
import {JobPlanner,ExpensePlanner} from "./JobPlanner.tsx";
import PeriodHistory from "./PeriodHistory.tsx";
import PrivatePlans from "./PrivatePlans.tsx";
import {lockedChange} from "./period-lock.ts";
import type {BankActivity} from "./map-bank.ts";
import {periodEnd,cadences,assumptions,blank,day,month,periods,plan,sum,money,cents,views,presets,type Mode,type Scenario,type Snapshot,type Saved,type Book,type Move,type Entry,type Forecast,type Rules} from "./model.ts";
const tabs=["Overview","Income","Forecast","Calendar","Costs","Jobs","Plans"] as const;
const uid=()=>crypto.randomUUID();
const date=(s:string,long=false)=>s?new Date(s+"T12:00:00Z").toLocaleDateString("en-US",{timeZone:"UTC",month:"short",day:"numeric",year:long?"numeric":undefined}):"Needs date";
const percent=(x:number|null,y:number)=>x===null||y<=0?"Unknown":(x*100/y).toFixed(1)+"%";
const runway=(f:Forecast)=>f.runway===null?"36+ months":f.runway===0?"Today":f.runway<1?date(f.zero):f.runway.toFixed(1)+" months";
function Line({label,value}:{label:string;value:string|number|null}){
 return <div className="cp-line"><span>{label}</span><strong>{value===null?"Unknown":typeof value==="number"?money(value):value}</strong></div>
}
function Curve({f,base}:{f:Forecast;base:Forecast}){
 const rows=periods(f.days,"Month"),all=[f.low,f.floor,f.protectedToday,base.low,...f.days.map(s=>s.cash),...base.days.map(s=>s.cash)];
 const min=Math.min(...all),max=Math.max(...all),y=(v:number)=>135-120*(v-min)/Math.max(1,max-min);
 const line=(a:Forecast)=>a.days.map((d,i)=>(i?"L":"M")+(i*600/(a.days.length-1)).toFixed(2)+","+y(d.cash).toFixed(2)).join(" ");
 return <div className="cp-curve"><div className="cp-line"><b>Daily bank balance</b><small>36 months</small></div>
 <svg viewBox="0 0 600 150" role="img" aria-label={"Least cash before deposits "+money(f.low)+" on "+date(f.lowDate,true)+". Open Forecast for the data."}>
 {[0,1,2,3,4].map(x=><line key={x} x1={x*150} x2={x*150} y1="0" y2="145" stroke="currentColor" opacity=".12"/>)}
 <path d={f.days.map((d,i)=>(i?"L":"M")+(i*600/(f.days.length-1)).toFixed(2)+","+y(d.goal??f.floor).toFixed(2)).join(" ")} fill="none" stroke="#8a3b2f" strokeDasharray="6 5" strokeWidth="2"/>
 <path d={line(base)} fill="none" stroke="#a58c72" strokeWidth="3" strokeDasharray="3 3"/>
 <path d={line(f)} fill="none" stroke="#293e35" strokeWidth="3" strokeLinejoin="round"/>
 </svg><div className="cp-line"><small>{rows[0].label}</small><small>{rows[12].label}</small><small>{rows.at(-1)?.label}</small></div>
 <small>Solid · selected plan &nbsp; Dotted · baseline &nbsp; Dashed · savings and taxes, growing to {money(f.floor)}</small></div>
}
function RuleInput({title,field,rules,change}:{title:string;field:Exclude<keyof Rules,"savingsBy">;rules:Rules;change:(r:Rules)=>void}){
 const dollars=["burn","size","reserve","stretch","minimum"].includes(field),pct=["gross","savings","overrun"].includes(field);
 const val=rules[field],initial=val==null?"":String(Number(val)/(dollars?100:1));
 const [v,set]=useState(initial);
 const max=dollars?1e9:pct?100:1126;
 const ok=(v===""&&dollars)||((dollars||pct?/^\d+(\.\d{1,2})?$/:/^\d+$/).test(v)&&Number(v)<=max);
 return <label>{title}<input type="text" inputMode={dollars||pct?"decimal":"numeric"} value={v} placeholder="Automatic" onChange={e=>set(e.target.value)} onBlur={()=>{if(ok)change({...rules,[field]:v===""&&field==="minimum"?undefined:v===""&&field!=="size"?null:dollars?cents(v):Number(v)})}}/>{!ok&&<small role="alert">Enter 0 to {max}. This change hasn’t been applied.</small>}</label>
}
function PeriodRows({f,items}:{f:Forecast;items:(m:Move[])=>React.ReactNode}){
 const [view,select]=useState<typeof views[number]>("Month"),[page,turn]=useState(0);
 const groups=periods(f.days,view);
 return <section className="cp-panel"><div className="cp-line"><h2>Cash flow</h2><select aria-label="Group forecast by" value={view} onChange={a=>{select(a.target.value as typeof view);turn(0)}}>{views.map(v=><option key={v}>{v}</option>)}</select></div>
 <p>Open any period for the payments behind it. Weeks start Monday. First and last periods may be partial.</p>
 <div className="cp-period"><span>{view}</span><span>In</span><span>Out</span><span>Close</span></div>
 {groups.slice(page,page+12).map(row=><details className="cp-detail" key={row.label}><summary><span className="cp-period"><b>{row.label}</b><span>{money(row.incoming)}</span><span>{money(row.outgoing)}</span><b className={row.cash<(row.goal??f.floor)?"cp-bad":""}><span className="cp-close-label">Close </span>{money(row.cash)}{row.cash<(row.goal??f.floor)&&<small>Below our goal</small>}</b></span></summary>
 <Line label="Opening" value={row.opening}/><Line label="Net change" value={row.incoming-row.outgoing}/>{items(row.items)}</details>)}
 <div className="cp-line"><button disabled={page===0} onClick={()=>turn(page-12)}>Previous</button><small>{page+1} to {Math.min(page+12,groups.length)} of {groups.length}</small><button disabled={page+12>=groups.length} onClick={()=>turn(page+12)}>Next</button></div></section>
}
function Calendar({f,items,add}:{f:Forecast;items:(m:Move[])=>React.ReactNode;add:(s:string)=>void}){
 const [current,set]=useState(f.start);
 const first=current.slice(0,7)+"-01",list=f.days.filter(d=>d.date.startsWith(first.slice(0,7))),focus=list.find(d=>d.date===current)??list[0];
 return <section className="cp-panel"><div className="cp-line"><button aria-label="Previous month" disabled={first<=f.start} onClick={()=>set(month(first,-1)<f.start?f.start:month(first,-1))}>‹</button>
 <h2>{new Date(first+"T12:00Z").toLocaleDateString("en-US",{month:"long",year:"numeric",timeZone:"UTC"})}</h2>
 <button aria-label="Next month" disabled={month(first,1)>f.end} onClick={()=>set(month(first,1))}>›</button></div>
 <div className="cp-month">{["Sun","Mon","Tue","Wed","Thu","Fri","Sat"].map(d=><small key={d}>{d}</small>)}
 {list.map((d,i)=><button className={d.cash<(d.goal??f.floor)?"cp-bad":""} style={i?{}:{gridColumnStart:new Date(d.date).getUTCDay()+1}} key={d.date} aria-label={d.date+" closing "+money(d.cash)+" with "+d.items.length+(d.items.length===1?" item":" items")} aria-pressed={d.date===focus.date} onClick={()=>set(d.date)}><b>{+d.date.slice(-2)}{d.cash<(d.goal??f.floor)?"!":""}</b><small>{d.items.length?d.items.length+(d.items.length===1?" item":" items"):""}</small><span>{money(d.cash)}</span></button>)}</div>
 <div className="cp-agenda"><label>Choose day<input type="date" min={f.start} max={f.end} value={focus.date} onChange={a=>{const v=a.target.value;if(v>=f.start&&v<=f.end)set(v)}}/></label></div>
 <small>Select a day to see cash movements. A ! means we end the day below our savings goal.</small>
 <div className="cp-line"><h3>{date(focus.date,true)}</h3><button onClick={()=>add(focus.date)}>Add item</button></div>
 <Line label="Opening balance" value={focus.opening}/>{items(focus.items)}<Line label="Closing balance" value={focus.cash}/>
 <Line label="Month end in view" value={list.at(-1)!.cash}/>
 <details className="cp-detail"><summary>Daily balances</summary>{list.map(d=><button className="cp-line" key={d.date} onClick={()=>set(d.date)}>{date(d.date)} · {d.items.length} {d.items.length===1?"item":"items"} <b>{money(d.cash)}</b></button>)}</details>
 </section>
}
function Rows({list,render}:{list:Move[];render:(m:Move)=>React.ReactNode}){
 const [count,show]=useState(12);
 if(!list.length)return <p>No items scheduled.</p>;
 return <>{list.slice(0,count).map(render)}{count<list.length&&<button onClick={()=>show(count+24)}>Show more ({list.length-count} left)</button>}</>
}
function Timing({m,change,job,previous,trial}:{m:Move;trial:boolean;previous?:number;job?:string;change:(m:Move,v:string,skip:boolean,amount?:number)=>void}){
 const [v,set]=useState(m.date);
 const [amount,adjust]=useState("");
 if(m.source==="Owner draw"||m.source==="Issued payment"||m.issuedOn)return <p>{m.label} · {money(-m.amount)} already sent. Set aside until QuickBooks shows the payment. Do not pay again. {m.link&&<a href={m.link}>Check in QuickBooks</a>}</p>;
 const fixed=protectedMove(m);
 const priceLock=contractReceipt(m)&&!trial;
 const valid=amount===""||(/^\d+(\.\d{1,2})?$/.test(amount)&&cents(amount)>0&&cents(amount)<=100_000_000_000);
 const revised=priceLock?undefined:amount?Math.sign(m.amount)*cents(amount):previous;
 return <details className="cp-detail"><summary><span className="cp-line"><span>{m.label}<small>{m.date?"Est. "+date(m.date,true):"Needs a date"} · {m.source}{m.retimed?" · date edited":m.needsDate?" · check date":m.estimated?" · estimate":m.source==="QuickBooks"?" · open balance":""}{job?" · "+job:""}</small></span><b>{money(m.amount)}</b></span></summary>
 {m.source==="Invoice note"&&<a href={"/admin/finance/projects/"+m.job+"?tab=payments"}>Record signed milestones</a>}
 {m.link&&<a href={m.link} target="_blank" rel="noreferrer">View in QuickBooks</a>}
 {m.progress&&<p>{m.progress.condition} · {m.progress.ref}</p>}
 <p>{m.kind} · {m.invoiceOn?"Invoice "+date(m.invoiceOn,true)+" · ":""}{m.original?"Source date "+date(m.original,true):"No source date"}. Timing edits affect this plan only.</p>
 <label>Planned date<input type="date" value={v} min="2000-01-01" max="2100-12-31" onChange={a=>set(a.target.value)}/></label>
 {!fixed&&!priceLock&&<label>Override amount for this occurrence ($)<input inputMode="decimal" value={amount} placeholder={String(Math.abs(previous??m.baseAmount??m.amount)/100)} onChange={e=>adjust(e.target.value)}/></label>}
 {!valid&&<small role="alert">Enter a positive amount with up to two decimal places.</small>}
 {priceLock&&<small>Move the expected date here. To test a different price without changing the contract, use a what-if plan.</small>}
 {fixed&&<small>Amount locked to the obligation. Moving the expected payment date keeps the original record.</small>}
 {!fixed&&!priceLock&&<small>An amount override replaces outlook cost changes for this payment. Reset it under Plans.</small>}
 <div className="cp-actions"><button disabled={!valid||!v||v<"2000-01-01"||v>"2100-12-31"} onClick={()=>change(m,v,false,revised)}>{amount?"Apply changes":"Apply date"}</button>
 {m.amount>0&&v&&<button disabled={!valid||v>"2100-12-01"} onClick={()=>set(day(v,30))}>+30 days</button>}
 {!fixed&&<button onClick={()=>change(m,"",true)}>Exclude occurrence</button>}</div></details>
}

const defaultRepeat=(kind:string):Entry["repeat"]=>["Subscription","Advertising","Benefits","Insurance","Facilities"].includes(kind)?"Monthly":["Payroll","Payroll tax","Owner pay"].includes(kind)?"Biweekly":"Once";
function QuickWhatIf({data,done,back,trial,change}:{change:(id:string)=>void;trial:()=>void;data:Snapshot;done:(e:Entry)=>void;back:()=>void}){
 const [amount,setAmount]=useState(""),[when,setWhen]=useState(data.today),[kind,select]=useState("Contractor"),[repeat,setRepeat]=useState<Entry["repeat"]>("Once");
 const [job,setJob]=useState(0),[label,name]=useState(""),[extra,setExtra]=useState(false);
 useEffect(()=>{window.scrollTo(0,0);document.getElementById("cash-test-title")?.focus({preventScroll:true})},[extra]);
 const ok=/^\d+(\.\d{1,2})?$/.test(amount)&&cents(amount)>0&&cents(amount)<=100_000_000_000;
 const [end,stop]=useState("");
 const dates=when>=data.today&&when<=periodEnd(data.today)&&(repeat==="Once"||!end||(end>=when&&end<=periodEnd(data.today)));
 return <form className="cp-panel cp-sim" onSubmit={e=>{
    e.preventDefault();if(!ok||!dates)return;
    done({id:uid(),kind,job,label:label.trim()||kind,date:when,repeat,amount:cents(amount)*(["Client payment","Other income"].includes(kind)?1:-1),estimated:false,included:false,end:repeat==="Once"?"":end});
   }}>
   <h2 id="cash-test-title" tabIndex={-1}>{extra?"Timing and job":"What-if forecast"}</h2>
   {!extra&&<small>Preview only. QuickBooks stays unchanged.</small>}
   <div className="cp-quick">
    {!extra?<>
    <label>What changes?<select value={kind} onChange={e=>{select(e.target.value);setRepeat(defaultRepeat(e.target.value))}}>
     <option value="Contractor">Contractor</option><option value="Client payment">Client payment</option><option value="Subscription">Subscription</option>{["Other income","Accounting","Content","Vehicle","Facilities","Licenses","Advertising","Payroll","Payroll tax","Benefits","Owner pay","Materials","Equipment","Job labor","Permits","Freight","Insurance","Debt service","Other expense"].map(k=><option key={k} value={k}>{costName(k)}</option>)}
    </select></label>
    <label>Amount ($)<input required inputMode="decimal" value={amount} placeholder="0.00" aria-invalid={!!amount&&!ok} aria-describedby={!ok&&amount?"mp-amount-error":undefined} onChange={e=>setAmount(e.target.value.replace(/[$,]/g,""))}/></label>
    </>:<>
    <label>First date<input type="date" min={data.today} max={periodEnd(data.today)} value={when} onChange={e=>setWhen(e.target.value)}/></label>
    <label>Repeat<select value={repeat} onChange={e=>setRepeat(e.target.value as Entry["repeat"])}>{cadences.map(c=><option key={c}>{c}</option>)}</select></label>

    {repeat!=="Once"&&<label>Stop after (optional)<input type="date" min={when} max={periodEnd(data.today)} value={end} onChange={e=>stop(e.target.value)}/></label>}
    <label>Label<input maxLength={90} value={label} placeholder={kind} onChange={e=>name(e.target.value)}/></label>
    <label>Job<select value={job} onChange={e=>setJob(Number(e.target.value))}><option value={0}>Company</option>{data.jobs.map(j=><option key={j.id} value={j.id}>{j.name}</option>)}</select></label>
   </>}
   </div>
   {!extra&&amount&&!ok&&<small role="alert" id="mp-amount-error">Enter $0.01 to $1 billion. Use up to two decimals.</small>}
   <button type="button" className="cp-timing" onClick={()=>setExtra(!extra)}>{extra?"Back to amount":(when===data.today?"Today":date(when))+" · "+repeat+" · Edit timing or job"}</button>
   {!dates&&<p role="alert">Choose a day within the next 36 months.</p>}
   {extra&&!ok&&<small>Go back to enter the amount.</small>}<div className="cp-actions"><button className="cp-primary" disabled={!ok||!dates} type="submit">Preview impact</button><button type="button" onClick={back}>Cancel</button></div>
   {!extra&&<h3>Change an existing plan</h3>}
   {!extra&&<div className="cp-actions">
    <button type="button" onClick={()=>change("timing")}>Move a payment</button>
    <button type="button" onClick={()=>change("jobs")}>Edit a job</button>
    <button type="button" onClick={()=>change("expenses")}>Change a bill</button>
    <button type="button" onClick={()=>change("reserves")}>Adjust savings</button>
    <button type="button" onClick={trial}>Model another job</button>
   </div>}
   {!extra&&<small>Client payments change cash. Other income also changes operating income.</small>}
 </form>
}

type DecisionPrompt={title:string;message:string;action:string;run:()=>void};
function DecisionDialog({prompt,dismiss}:{prompt:DecisionPrompt;dismiss:()=>void}){
 const ref=useRef<HTMLDialogElement>(null);
 useEffect(()=>{
   const el=ref.current!;
   el.showModal();
   return ()=>el.close();
 },[]);
 return <dialog className="cf-prompt" ref={ref} aria-labelledby="cf-question" aria-describedby="cf-description" onCancel={dismiss}>
   <h2 id="cf-question">{prompt.title}</h2><p id="cf-description">{prompt.message}</p>
   <div className="cp-actions"><button type="button" onClick={dismiss}>Cancel</button>
    <button type="button" className="cp-primary" onClick={()=>{dismiss();prompt.run()}}>{prompt.action}</button>
   </div>
 </dialog>
}

function SavedComparison({scenario,baseline,f,d,update,preview,existing}:{
 scenario:Scenario;baseline:Forecast;f:Forecast;d:Snapshot;update:(patch:Partial<Scenario>)=>void;preview:boolean;existing:boolean;
}){
 const ref=scenario.origin;
 const notes=useMemo(()=>ref?comparisonChanges(ref,baseline,f,d.sync,preview):[],[ref,baseline,f,d.sync,preview]);
 if(!ref)return <div>
   <label><input type="checkbox" checked={!!scenario.keepOrigin} onChange={event=>update({keepOrigin:event.target.checked||undefined})}/> Keep a copy of both forecasts when I save</label>
   <small>{existing?"No earlier comparison was recorded. ":""}Captures expected dates and costs for 36 months. Each copy uses the work included in that plan when you save. Future changes still update the live view.</small>
 </div>;
 const show=(s:string)=>s?date(s,true):"None in this period";
 const totals=(title:string,r:OriginalTotals)=><div className="cp-compare">
   <b>{title}</b>
   <Line label="Money in" value={money(r.incoming)}/>
   <Line label="Money out" value={money(r.outgoing)}/>
   <Line label="Least cash before deposits" value={money(r.low)+" · "+show(r.lowDate)}/>
   <Line label="First day at $0 or below" value={show(r.zero)}/>
   <Line label="First day below goal" value={show(r.breach)}/>
   <Line label="Cash at the end" value={money(r.closing)}/>
 </div>;
 return <details className="sv-comparison">
   <summary>Saved comparison · {date(ref.start,true)}{notes.length?" · "+notes[0]:""}</summary>
   {notes.slice(1).map(note=><p key={note}>{note}</p>)}
   <p>{ref.when} · {show(ref.start)} to {show(ref.end)} · Expected dates. Both started with {money(ref.opening)} in the books.</p>
   <small>QuickBooks data from {new Date(ref.sync).toLocaleString("en-US",{timeZone:"America/Boise"})} MT. These are original estimates. Use the live forecast for decisions today.</small>
   {ref.provisional&&<p className="cp-bad">Some amounts needed review or depended on approval when saved.</p>}
   {totals("Operating plan when saved",ref.operating)}
   {totals("Scenario when saved",ref.alternative)}
   <Line label="Original change in ending cash" value={money(ref.alternative.closing-ref.operating.closing)}/>
 </details>;
}

export default function Planner({data:ledger,initial,detail=null,reviews=null,history:forecastHistory=null,activity,alerts}:{activity?:BankActivity|null;alerts?:{count:number;critical?:string}|null;history?:HistoryRow[]|null;data:Snapshot;reviews?:ReviewData|null;initial:Saved;detail?:FinancialDetails|null}){
 const router=useRouter();
 const [unlocked,allow]=useState<Set<string>>(()=>new Set());
 const [past,back]=useState<{book:Book;id:string}[]>([]),[future,forward]=useState<{book:Book;id:string}[]>([]);
 const [privateDraft,previewPrivate]=useState(false);
 const [canRestore,setRestore]=useState<{book:Book;current:string;editor:Entry|null;sourceAtEdit?:string;choices:ProjectChoices}|null>(null);
 const [jobsFocus,pointJob]=useState<number|undefined>();
 const [sourceAtEdit,source]=useState<string|undefined>();
 const [tool,setTool]=useState("");
 const [selected,setSelected]=useState<Selection|null>(null);
 const [menu,setMenu]=useState(false);
 const trigger=useRef<HTMLElement|null>(null);
 const closeLayers=()=>{setTool("");setSelected(null)};

 // Closing these panels lets their refresh handlers run on each visit.
 useEffect(()=>{
   if(tool!=="private-plans"&&tool!=="map-history")return;
   const panel=document.getElementById(tool)?.querySelector("details");
   return ()=>{if(panel)panel.open=false};
 },[tool]);
 const paymentDirty=useRef(false);
 const [paymentId,goPayment]=useState<string>();
 const [expert,setExpert]=useState(false);
 const [choices,chooseProjects]=useState<ProjectChoices>({});
 const [mapYear,setMapYear]=useState("");
 const [opening,setOpening]=useState<{entry:Opening;revision:string}|null>(null);
 const revision=useMemo(()=>JSON.stringify([ledger.today,ledger.accounts,ledger.ownerDraw,ledger.cards,ledger.moves]),[ledger]);
 const [release,setRelease]=useState<{date:string;revision:string}|null>(null);
 const raw=useMemo(()=>{
   const source=release?.revision===revision&&ledger.bankRecord?{...ledger,holdRelease:release.date}:ledger;
   return previewOpening(source,opening?.revision===revision?opening.entry:undefined);
 },[ledger,opening,revision,release]);
 const confirmedData=useMemo(()=>committedView(raw),[raw]);
 const [saved,setSaved]=useState(initial),[book,setBook]=useState(initial.book),[current,setCurrent]=useState("base");
 const available=useMemo(()=>visibleScenarios(book.cases),[book.cases]);
 const scenario=available.find(s=>s.id===current),active=scenario??book.base;
 const selection=useMemo(()=>projectView(raw,book,choices,scenario),[raw,book,choices,scenario]);
 const d=selection.d;
 const [prompt,ask]=useState<DecisionPrompt|null>(null);
 const [quick,setQuick]=useState(false);
 const [openJob,showJob]=useState(false);
 const [tab,go]=useState<typeof tabs[number]>("Overview"),[mode,setMode]=useState<Mode>("Expected");
 const [range,selectRange]=useState<[string,string]>([d.today,day(month(d.today,12),-1)]);
 useEffect(()=>{
   const handleHash=()=>{
     if(location.hash){setSelected(null);setTool(location.hash==="#advisor"?"advisor":"")}
     if(location.hash==="#guided-review"){setExpert(true);go("Overview");return}
     if(location.hash==="#income"){go("Income");setQuick(false)}
     else if(location.hash==="#what-if")setQuick(true);
     else if(["#advisor","#book-review","#cfo-pay","#cfo-method","#cfo-now","#cfo-months","#cfo-bills","#cfo-fund","#cfo-holds","#cash-proof","#cf-review","#cash-checks","#bank-feed","#bank-statement","#finance-review","#job-coverage","#draw-payers","#cfo-compare","#cfo-draws","#cfo-bank-risk"].includes(location.hash)){
       const target=location.hash==="#cfo-compare"?"#cfo-months":location.hash;
       setExpert(true);go("Overview");setQuick(false);
       requestAnimationFrame(()=>{
         const el=document.getElementById(target==="#finance-review"?"book-review":target.slice(1));
         if(!el||target==="#advisor")return;
         for(let node:HTMLElement|null=el;node;node=node.parentElement)if(node instanceof HTMLDetailsElement)node.open=true;
         if(target==="#finance-review"||target==="#book-review")
           window.dispatchEvent(new CustomEvent("p5:inbox",{detail:target==="#finance-review"?"finance":"questions"}));
         const heading=el instanceof HTMLDetailsElement?el.querySelector("summary"):el;
         heading?.focus({preventScroll:true});el.scrollIntoView({block:"start"});
       });
     }
     else return;
     history.replaceState(history.state,"",location.pathname+location.search);
   };
   const frame=requestAnimationFrame(handleHash);
   window.addEventListener("hashchange",handleHash);
   return ()=>{cancelAnimationFrame(frame);window.removeEventListener("hashchange",handleHash)};
 },[]);
 const [mix,setMix]=useState<string[]>([]);
 const choose=(id:string)=>{setMix([]);setCurrent(id)};
 const [checking,check]=useState(false),[report,reportStatus]=useState("");
 const [busy,wait]=useState(false),[message,say]=useState(""),[editor,edit]=useState<Entry|null>(null);
 const [statusFilter,setStatusFilter]=useState(""),[target,setTarget]=useState(0);
 const [brand,filter]=useState(""),[name,setName]=useState(""),[search,find]=useState("");
 const dirty=JSON.stringify(book)!==JSON.stringify(saved.book);
 const cacheKey="cash-session:"+initial.viewer+":"+saved.version;
 // Restore browser-only state once per viewer and revision. Never clear a new
 // revision's saved draft while the previous revision is still on screen.
 const [ready,setReady]=useState("");
 useEffect(()=>{
   let currentKey=true;
   queueMicrotask(()=>{
     if(!currentKey)return;
     try{
       const draft=JSON.parse(sessionStorage.getItem(cacheKey)??"null");
       if(draft&&Date.now()-draft.at<1800000&&draft.book?.base&&Array.isArray(draft.book.cases)&&tabs.includes(draft.tab)){
         const show=draft.current==="base"||visibleScenarios(draft.book.cases).some(s=>s.id===draft.current);
         setRestore({book:draft.book,current:show?draft.current:"base",editor:show?draft.editor:null,sourceAtEdit:draft.sourceAtEdit,choices:draft.choices??{}});
         say("A recent unsaved draft is available on this device.");
       }
     }catch{}
     setReady(cacheKey);
   });
   return ()=>{currentKey=false};
 },[cacheKey]);
 useEffect(()=>{
   if(ready!==cacheKey||canRestore)return;
   try{
     if(!dirty&&!editor)sessionStorage.removeItem(cacheKey);
     else sessionStorage.setItem(cacheKey,JSON.stringify({book,current,editor,tab,choices,sourceAtEdit,at:Date.now()}));
   }catch{}
 },[cacheKey,dirty,editor,tab,current,book,ready,choices,canRestore,sourceAtEdit]);
 if(!prompt&&!dirty&&!editor&&!busy&&!tool&&!selected&&ready===cacheKey&&Number(initial.version)>Number(saved.version)){
   setSaved(initial);setBook(initial.book);choose("base");
 }
 const parts=useMemo(()=>mix.length>1?available.filter(s=>mix.includes(s.id)):scenario?[scenario]:[],[mix,available,scenario]);
 const combined=useMemo(()=>parts.length>1?combinedView(parts):undefined,[parts]);
 const switchCases=(next:Scenario[])=>{
   if(next.length>1)setMix(next.map(s=>s.id));
   else choose(next[0]?.id??"base");
 };
 const f=useMemo(()=>plan(d,book,mode,scenario),[d,book,mode,scenario]);
 const baseline=useMemo(()=>scenario?plan(d,book,mode):f,[scenario,d,book,mode,f]);
 const comparison=useMemo(()=>combined?plan(d,book,mode,combined):null,[combined,d,book,mode]);
 const r=book.rules,a=assumptions(d,r,book.budget,book.decisions);
 const checks=useMemo(()=>gaps(f),[f]);
 const problems=[...d.warnings,...f.errors,...checks];
 if(f.incompleteReceipts)problems.push("Some customer payments are missing dates or need a check. The cash forecast is partial.");
 if(f.conditionalReceipts)problems.push("Some draws depend on permits, a lender or unsigned work. Check each stage before committing funds.");
 if(!detail?.months.length)problems.push("Check QuickBooks profit and loss history.");
 if(detail?.jobs.some(j=>j.flags.length>0))problems.push("Review differences in Projects and QuickBooks detail.");
 if(!book.budget)problems.push("No monthly operating plan is loaded. Set the budget in Costs.");
 if(book.budget&&r.burn!==null)problems.push("The pooled budget override replaces the monthly plan. Clear the override in Plans to restore category allowances.");
 const [syncProblem,notifySync]=useState("");
 const lastCatchup=useRef(0);
 useEffect(()=>{
   if(dirty||busy||editor||prompt||checking||tool||selected||!d.connected)return;
   let stopped=false,running=false,last=0;
   const ready=()=>!stopped&&document.visibilityState==="visible"&&!document.querySelector("dialog[open]")&&
     !document.activeElement?.matches("input,textarea,select,[contenteditable=true]");
   const poll=async()=>{
     if(!ready()||running||Date.now()-last<2000)return;
     running=true;last=Date.now();
     try{
       // Only the existing rate-limited worker can start a provider sync.
       // Detect changes from webhooks or other viewers even when it did no work.
       const due=Date.now()-lastCatchup.current>=300000;
       if(due)lastCatchup.current=Date.now();
       const update=due?await catchUpBooks():null;
       if(!ready())return;
       const latest=d.evidence?await currentBookRevision():null;
       if(!ready())return;
       const today=new Intl.DateTimeFormat("en-CA",{timeZone:"America/Boise",year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date());
       const failed=!!d.evidence&&!latest||!!update&&!update.ok;
       notifySync(failed?"Couldn’t verify the latest books. Balances may be out of date.":"");
       if(update||latest&&(latest!==d.evidence?.revision||today!==d.today))router.refresh();
     }catch{if(!stopped)notifySync("Update failed. Check QuickBooks before relying on this plan.")}
     finally{running=false}
   };
   void poll();
   const timer=setInterval(poll,30000);
   document.addEventListener("visibilitychange",poll);
   window.addEventListener("focus",poll);
   window.addEventListener("pageshow",poll);
   return ()=>{stopped=true;clearInterval(timer);document.removeEventListener("visibilitychange",poll);
     window.removeEventListener("focus",poll);window.removeEventListener("pageshow",poll)};
 },[dirty,busy,editor,prompt,d.connected,d.evidence,d.today,router,tool,selected,checking]);
 const shortDay=f.days.find(row=>row.low<0);
 const provisional=!detail?.months.length||!!detail?.jobs.some(j=>j.flags.length>0)||!d.fresh||!!problems.length||!!f.issues.length||!a.burn;
 const openChecks=useMemo(()=>scheduleChecks(d,comparison??f),[d,comparison,f]);
 const needsReview=!!openChecks.length||privateDraft||!!syncProblem||!statementMatches(d)||provisional||dirty||!!d.integrityChecks?.length||checking||!activity||activity.partial||!alerts||!!alerts.critical||selection.active||!reviews||!!reviews.rows.some(row=>row.flag);
 const reportFor=useMemo(()=>decisions(d,comparison??f,book,mode,combined??scenario,needsReview),
   [d,comparison,f,book,mode,combined,scenario,needsReview]);
 const openSection=(to:typeof tabs[number])=>{closeLayers();setMenu(false);setExpert(to!=="Overview");go(to);window.scrollTo(0,0)};
 const inspect=(id:number)=>{
    setExpert(true);filter("");setStatusFilter("");setTarget(id);go("Jobs");
    requestAnimationFrame(()=>{
       const el=document.getElementById("cf-project-"+id) as HTMLDetailsElement|null;
       if(el){el.open=true;el.focus({preventScroll:true});el.scrollIntoView({block:"start"})}
    });
 };
 const possible=useMemo(()=>renewals(d,book),[d,book]);
 const refresh=()=>{if(!dirty&&!editor)router.refresh()};
 useEffect(()=>{
   if(!dirty)return;
   const warn=(e:BeforeUnloadEvent)=>{e.preventDefault();e.returnValue=""};
   window.addEventListener("beforeunload",warn);return ()=>window.removeEventListener("beforeunload",warn);
 },[dirty]);
 const apply=(b:Book)=>{
   if(!dirty)source(d.evidence?.revision);
   back(rows=>[...rows.slice(-19),{book,id:current}]);forward([]);
   setBook(markNewScenarios(book,b));say("Forecast preview. QuickBooks is unchanged.");
 };
 const guard=d.bankPreview?"Return to QuickBooks estimates before sharing edits.":dirty?lockedChange(saved.book,book,d.today,unlocked):undefined;
 const rewind=(redo=false)=>{
    const item=(redo?future:past).at(-1);
    if(!item)return;
    const here={book,id:current};
    if(redo){forward(future.slice(0,-1));back([...past,here])}
    else{back(past.slice(0,-1));forward([...future,here])}
    setBook(item.book);choose(item.id);say(redo?"Change restored":"Change undone");
 };
 const discard=()=>{
    setBook(saved.book);choose("base");say("");back([]);forward([]);previewPrivate(false);
    setMode("Expected");chooseProjects({});setRestore(null);source(undefined);
 };
 const update=(patch:Partial<Scenario>)=>apply(scenario?{...book,cases:book.cases.map(s=>s.id===current?{...s,...patch}:s)}:{...book,base:{...active,...patch}});
 const save=async()=>{
   if(selection.active){say("Reset project choices before saving. They only affect your preview.");return}
   if(guard){say(guard);return}
   if(privateDraft){say("Review and accept the private draft before sharing.");return}
   wait(true);say("Saving…");
   try{
   const prepared=prepareOrigins(committedView(raw),saved.book,book);
   if(!prepared.ok){say(prepared.error);window.scrollTo(0,0);return}
   const result=await savePlan({version:saved.version,book:prepared.book,sourceRevision:sourceAtEdit??d.evidence?.revision});
   if(!result.ok){say(result.error);window.scrollTo(0,0);return}
   try{sessionStorage.removeItem(cacheKey)}catch{}
   source(result.sourceRevision);back([]);forward([]);setBook(prepared.book);setSaved({viewer:initial.viewer,book:prepared.book,version:result.version,history:[result.version+" · Just saved",...saved.history].slice(0,10)});say("Saved to P5 Finance");router.refresh()}
   catch{say("Save failed. Try again.")}finally{wait(false)}
 };
 const refreshBalance=async()=>{
   check(true);reportStatus("Checking QuickBooks…");
   try{
     const result=await checkBalanceSheet();
     reportStatus(result.message);
     if(result.ok)router.refresh();
   }catch{reportStatus("Could not check balances. Try again.")}
   finally{check(false)}
 };
 const newCase=(copy=false)=>{
   const id=uid();
   const ids=new Map(scenario?.entries.map(e=>[e.id,uid()]));
   const item=copy&&scenario?{...scenario,id,name:scenario.name.slice(0,110)+" copy",
    entries:scenario.entries.map(e=>({...e,id:ids.get(e.id)!})),
    expenses:scenario.expenses?.map(e=>({...e,id:ids.get(e.id)??e.id})),
    changes:scenario.changes.map(c=>{const old=c.id.split("@")[0];return {...c,id:ids.has(old)?c.id.replace(old,ids.get(old)!):c.id}})
   }:blank(name.trim(),id);
   apply({...book,cases:[...book.cases,item]});choose(id);setName("");
 };
 const add=(date=d.today,label="",amount=0)=>{
   edit({id:uid(),label:label.slice(0,120),amount,job:0,date,end:"",repeat:"Once",kind:amount>0?"Client payment":"Contractor",estimated:true,included:false});
 };
 const cost=(kind:string,job=0)=>edit({id:uid(),label:"",amount:0,job,date:d.today,end:"",repeat:job?"Once":defaultRepeat(kind),kind,estimated:true,included:!scenario});
 const change=(m:Move,v:string,skip:boolean,amount?:number)=>{
   update({changes:[...active.changes.filter(c=>c.id!==m.id),{id:m.id,date:v,skip,...(amount===undefined?{}:{amount})}]});
   say(skip?"Item excluded. Save the plan to keep this change.":"Forecast updated. Save the plan to keep this change.");
 };
 const items=(list:Move[])=><Rows list={list} key={current+list.length+(list[0]?.id??"")} render={m=><Timing trial={!!scenario} key={current+m.id+m.date+m.amount} previous={[...book.base.changes,...scenario?.changes??[]].findLast(c=>c.id===m.id)?.amount} m={m} job={d.jobs.find(j=>j.id===m.job)?.name} change={change}/>}/>;
 const decide=(j:ForecastJob,stage?:Stage)=>{
   const run=()=>{
     const decisions=(book.decisions??[]).filter(v=>v.id!==j.id);
     if(stage&&j.basis)decisions.push({id:j.id,stage,basis:j.basis});
     apply({...book,decisions});setStatusFilter("");
   };
   if(stage&&confirmed(stage))ask({title:"Confirm signed work",message:"Has the client signed for the current scope of "+j.name+"? Saving this change sets the job to "+stage+" in the operating plan and all scenarios.",action:"Confirm "+stage,run});
   else run();
 };
 const toggle=(jobs:ForecastJob[],include:boolean)=>{
   const draft=scenario??blank("Compare · "+(jobs.length===1?jobs[0].name.slice(0,100):jobs.length+" projects"),uid());
   const ids=new Set(jobs.map(j=>j.id));
   const revised={...draft,include:[...(draft.include??[]).filter(id=>!ids.has(id)),...jobs.filter(j=>include&&j.stage==="Potential").map(j=>j.id)],
      cancel:[...draft.cancel.filter(id=>!ids.has(id)),...jobs.filter(()=>!include).map(j=>j.id)]};
   if(revised.include.length>250||revised.cancel.length>250){say("Choose up to 250 projects in one scenario.");return}
   if(scenario)update(revised);
   else{apply({...book,cases:[...book.cases,revised]});choose(revised.id)}
   requestAnimationFrame(()=>{
     const result=document.getElementById("cf-impact");
     result?.focus({preventScroll:true});result?.scrollIntoView({block:"start"});
   });
 };
 const scoped=f.jobs.filter(j=>(!brand||j.brand===brand)&&(!statusFilter||j.stage===statusFilter));
 const switchable=scoped.filter(j=>confirmed(j.stage)||j.stage==="Potential");
 const limited=!scenario&&book.cases.length>=24;
 const allOn=switchable.every(j=>f.selected.has(j.id));
 const costing=(tab==="Jobs"?scoped:f.jobs).filter(j=>f.selected.has(j.id));
 const work=(tab==="Jobs"?scoped:f.jobs).filter(j=>j.signed&&f.selected.has(j.id));
 const jobsTotal=(fn:(j:typeof work[number])=>number)=>work.reduce((s,j)=>s+fn(j),0);
 const impact=(id:number)=>sum(f.events.filter(m=>m.job===id));
 const first=f.days.find(g=>g.date===f.breach);
 const rule=(title:string,field:Exclude<keyof Rules,"savingsBy">)=><RuleInput key={field+":"+String(r[field])} title={title} field={field} rules={r} change={rules=>apply({...book,rules})}/>;
 const view=useMemo(()=>mapFor(d,comparison??f,book,combined??scenario,reportFor),[d,comparison,f,book,combined,scenario,reportFor]);
 const projectBase=useMemo(()=>{
   if(tool!=="project-list"||!selection.active)return null;
   const clean=plan(confirmedData,book,mode,scenario);
   const check=decisions(confirmedData,clean,book,mode,scenario,true);
   return {f:clean,view:mapFor(confirmedData,clean,book,scenario,check)};
 },[tool,selection.active,confirmedData,book,mode,scenario]);
 const titles:Record<string,string>={minimum:"Cash minimum",opening:"Check starting cash","project-list":"Choose projects","cfo-method":"CFO calculations","cash-checks":"Verify balances",advisor:"Ask CFO",timing:"Edit payments",jobs:"Jobs & margins",expenses:"Expenses & pay",reserves:"Reserve plan","private-plans":"Private drafts","map-history":"Month history","compare-source":"Compare spreadsheet"};
 const returnMap=()=>{
    closeLayers();setMenu(false);go("Overview");setExpert(false);
    requestAnimationFrame(()=>{window.scrollTo(0,0);document.getElementById("map-top")?.focus({preventScroll:true})});
 };
 const editable=useMemo(()=>new Set(paymentRows(f,book,scenario).map(({m})=>m.id)),[f,book,scenario]);
 const exitEditor=(run:()=>void)=>{
    if(tool==="timing"&&paymentDirty.current)ask({title:"Discard payment edits?",message:"You haven’t previewed these changes yet. Closing will discard them.",action:"Discard edits",run});
    else run();
 };
 const navigate=(id:string)=>{
    if(id==="try"){setMenu(false);setQuick(true);window.scrollTo(0,0);return}
    if(id==="jobs")pointJob(undefined);
    if(id==="timing"||id.startsWith("payment/")){
      goPayment(id==="timing"?undefined:id.slice("payment/".length));id="timing";
    }
    const panel=id==="edit-job"?"jobs":id in titles?id:"";
    setTool(panel);
    if(!panel){setSelected(null);setMenu(false)}
    if(panel&&!dirty&&!canRestore)say("");
    go("Overview");
    requestAnimationFrame(()=>{
      if(id==="opening"||id==="cash-checks"||id==="cfo-method")return;
      const root=document.getElementById(id);
      const el=(id==="private-plans"||id==="map-history"?root?.querySelector<HTMLElement>("details"):null)??root;
      if(!el)return;
      for(let node:HTMLElement|null=el;node;node=node.parentElement)if(node instanceof HTMLDetailsElement)node.open=true;
      if(panel){
        const box=document.getElementById("map-editor");
        box?.querySelector("[data-map-scroll]")?.scrollTo({top:0,behavior:"instant"});
        box?.querySelector("h2")?.focus({preventScroll:true});
        return;
      }
      (el.querySelector("summary")??el).focus({preventScroll:true});
      const bar=document.querySelector(".admin-bar")?.getBoundingClientRect();
      // Several nested admin layouts provide scroll padding. Offset once
      // against the visible bar so the active form fits on short screens.
      window.scrollBy({top:el.getBoundingClientRect().top-Math.max(0,bar?.bottom??0)-8,behavior:"instant"});
    });
 };
 const scopeSwitches=<button type="button" onClick={()=>navigate("project-list")}>Choose projects · {selection.summary}</button>;
 const launch=(trial:Scenario)=>{
    const existing=book.cases.some(s=>s.id===trial.id);
    const next=existing?book.cases.map(c=>c.id===trial.id?trial:c):[...book.cases,trial];
    if(next.length>24){say("Archive an unused case before adding another.");return}
    apply({...book,cases:next});choose(trial.id);returnMap();
 };
 const canAdopt=!!scenario&&!scenario.trialJobs?.length&&!scenario.include?.length&&!scenario.cancel.length&&
    !scenario.overrun&&!scenario.excludeKinds?.length&&!selection.active&&mode==="Expected";
 const applyScenario=()=>{
    if(!scenario||!canAdopt)return;
    const adopted=incorporate(book,scenario);
    const result=plan(d,adopted,"Expected");
    if(result.errors.length||result.days.some((p,i)=>p.cash!==f.days[i]?.cash||p.low!==f.days[i]?.low)){
      say("This case has trial-only changes. Review individual entries in Plans.");return;
    }
    ask({title:"Apply to the operating draft?",message:"Move the previewed changes into the shared-plan draft and remove this case. Nothing is saved until you review and save.",action:"Apply to draft",run:()=>{apply(adopted);choose("base");returnMap()}});
 };
 const options={d,f,book,scenario,apply,update,items,add};
 if(comparison&&combined&&tab==="Overview"){
    const readOnly=(list:Move[])=><Rows list={list} render={m=><div className="cp-line"><span>{m.label}<small>{date(m.date,true)}</small></span><b>{money(m.amount)}</b></div>}/>;
    return <main data-guide-busy="" data-keep className="admin-main cp">
     <header className="cp-line"><h1>Combined preview</h1><button onClick={()=>choose("base")}>Return to operating plan</button></header>
     <small>Read only · {mode} · {d.sync?"QuickBooks checked "+new Date(d.sync).toLocaleString("en-US",{timeZone:"America/Boise"})+" MT":"Check QuickBooks"}. Turn off a scenario to see its effect. Return to one plan to edit it.</small>
     <DecisionBoard basePaySplits={book.base.paySplits} minimum={r.minimum} combined d={d} f={comparison} report={reportFor} name="Combined preview" go={to=>{choose("base");openSection(to)}} items={readOnly}/>
     <ScenarioView snapshot={d} f={comparison} baseline={baseline} parts={parts} cases={available} change={switchCases} stale={provisional}/>
     <FinanceLens d={d} f={comparison} detail={detail} book={book} mode={mode} scenario={combined} viewer={initial.viewer} inspect={id=>{choose("base");inspect(id)}} items={readOnly} provisional={provisional||!!comparison.errors.length}/>
     <ProgressPayments funds={book.funds} f={comparison} items={readOnly} goJobs={()=>{choose("base");go("Jobs")}}/>
    </main>;
 }
 if(quick&&!editor)return <main data-guide-busy="" data-keep className="admin-main cp cp-testing"><QuickWhatIf data={d} change={id=>{
   setQuick(false);
   if(!scenario){
     if(book.cases.length>=24){say("Archive an unused case before adding another.");return}
     launch(blank("What if · "+date(d.today),uid()));
   }
   navigate(id);
 }} trial={()=>{showJob(true);go("Income");setQuick(false);window.scrollTo(0,0)}} back={()=>setQuick(false)} done={entry=>{
    if(scenario)update({entries:[...scenario.entries,entry]});
    else {
     const next={...blank(entry.label+" · "+date(entry.date),uid()),entries:[entry]};
     apply({...book,cases:[...book.cases,next]});choose(next.id);
    }
    showJob(false);go("Overview");setQuick(false);window.scrollTo(0,0);
 }}/></main>;
 if(editor)return <main data-guide-busy="" data-keep className="admin-main cp"><EntryEditor value={editor} scope={initial.viewer+":"+saved.version+":"+current} simulation={!!scenario} jobList={f.jobs} onClose={()=>edit(null)} onDone={entry=>{update({entries:[...active.entries.filter(e=>e.id!==entry.id),entry]});edit(null);setTool("");go(tab==="Costs"?"Costs":"Overview");window.scrollTo(0,0)}}/></main>;
 return <main data-keep className="admin-main cp" onClickCapture={event=>{
   // On iPhone the tapped button may never become document.activeElement.
   const control=event.target instanceof Element?event.target.closest<HTMLElement>("button, a"):null;
   if(control)trigger.current=control;
 }}>
 {prompt&&<DecisionDialog prompt={prompt} dismiss={()=>ask(null)}/>}
 <LiveBooks budgets paused={dirty||busy||!!editor||!!prompt||!!selected||!!tool}/>
 {(dirty||editor)&&<DraftStatus revision={sourceAtEdit??d.evidence?.revision}/>}
 {tab!=="Overview"&&<button onClick={returnMap}>‹ Money Map</button>}
 {tab==="Overview"&&<div inert={busy}>
 {syncProblem&&<p role="alert" className="mp-warning">{syncProblem}</p>}
 <div className="mp-home"><MoneyMap documents={detail?.documents} selected={selected} setSelected={setSelected} trigger={trigger} more={menu} toggle={setMenu}
   raw={raw} projects={selection} mapYear={mapYear} setMapYear={setMapYear}
   scope={<div className="my-scope">{scopeSwitches}</div>}
   confirmed={confirmedData} view={view} d={d} f={f} book={book} scenario={scenario} mode={mode} report={reportFor} original={saved.book}
   alerts={alerts} activity={activity} dirty={dirty} busy={busy} preview={selection.active||privateDraft} revision={saved.version}
   message={guard||message}
   items={list=><Rows list={list} render={m=>!editable.has(m.id)?<div key={m.id} className="map-payment">
     <span>{m.label}<small>{[date(m.date,true),d.jobs.find(j=>j.id===m.job)?.name,m.issuedOn?"Sent":"Read only"].filter(Boolean).join(" · ")}</small></span>
     <b>{money(m.amount)}</b></div>:<button type="button" key={m.id} className="map-payment" onClick={()=>navigate("payment/"+m.id)}>
     <span>{m.label}<small>{[date(m.date,true),d.jobs.find(j=>j.id===m.job)?.name,m.issuedOn?"Sent":m.estimated?"Estimated":"Scheduled"].filter(Boolean).join(" · ")}</small></span>
     <b>{money(m.amount)} ›</b></button>}/>} navigate={navigate} inspect={id=>{pointJob(id);navigate("edit-job")}}
   planTools={visit=><>
     <div className="mp-choices">
      <button onClick={()=>visit("timing")}>Deposits &amp; payments<small>Dates and amounts</small></button>
      <button onClick={()=>visit("jobs")}>Jobs &amp; margins<small>Costs and P5 labor</small></button>
      <button onClick={()=>visit("expenses")}>Expenses &amp; pay<small>Bills and subscriptions</small></button>
      <button aria-label="Reserve plan" onClick={()=>visit("reserves")}>Reserve plan<small>Tax and savings</small></button>
     </div>
     <div className="cp-actions">
       <button onClick={()=>visit("try")}>Try a change</button>
       <button onClick={()=>add()}>Add recurring item</button>
     </div>
     <details className="mp-extra"><summary>More tools and exports</summary>
     <div className="cp-actions">
      <button onClick={()=>visit("private-plans")}>Private drafts</button>
      <button onClick={()=>visit("map-history")}>Month history</button>
      <button onClick={()=>visit("compare-source")}>Compare spreadsheet</button>
      <button onClick={()=>visit("book-review")}>Review payments</button>
      {tool!=="minimum"&&<button onClick={()=>openSection("Plans")}>Plan settings</button>}
      <button onClick={()=>openSection("Calendar")}>Calendar</button><button onClick={()=>openSection("Income")}>Income</button>
      <button onClick={()=>visit("finance-tools")}>All CFO tools</button>
      <a href="/admin/finance/alerts">All alerts</a>
     </div>
     <div className="mp-fields">
      <label>View plan<select value={current} onChange={e=>choose(e.target.value)}>{[book.base,...available].map(s=><option value={s.id} key={s.id}>{s.name}</option>)}</select></label>
      <label>Outlook<select value={mode} onChange={e=>setMode(e.target.value as Mode)}>{presets.map(v=><option key={v}>{v}</option>)}</select></label>
      <button disabled={dirty||checking||!d.connected} onClick={async()=>{check(true);try{const res=await refreshBooks();say(res.message);router.refresh()}catch{say("Unable to refresh. Check QuickBooks.")}finally{check(false)}}}>Refresh QuickBooks</button>
     </div>
     <MapExport d={d} view={view} scope={selection.summary}
      notes={[...selection.notes,...coverageNotes(d,f,view)]} name={active.name+" · "+mode} preview={dirty||!!scenario||needsReview||view.available===null}/>
     </details>
   </>}
   draftTools={<div className="cp-actions">
    {canRestore&&<><button onClick={()=>{apply(canRestore.book);choose(canRestore.current);edit(canRestore.editor);source(canRestore.sourceAtEdit);chooseProjects(canRestore.choices);setRestore(null);previewPrivate(true)}}>Preview local draft</button>
      <button onClick={()=>{setRestore(null);say("")}}>Dismiss</button></>}
    {!!past.length&&<button onClick={()=>rewind()}>Undo</button>}
    {!!future.length&&<button onClick={()=>rewind(true)}>Redo</button>}
    {scenario&&<button onClick={()=>choose("base")}>Operating plan</button>}
    {dirty&&<details><summary>Save or apply</summary><div className="cp-actions">
    {canAdopt&&<button onClick={applyScenario}>Apply case</button>}
    {guard&&<button onClick={()=>navigate("map-history")}>Review closed months</button>}
    {privateDraft&&<button onClick={()=>ask({title:"Use this private draft?",message:"This replaces the draft for review. Save separately to share it.",action:"Use this draft",run:()=>previewPrivate(false)})}>Review for sharing</button>}
    {selection.active&&<p>Project choices are temporary. Reset them to save your payment changes. <button onClick={()=>chooseProjects({})}>Reset project choices</button></p>}
    <button disabled={selection.active} onClick={()=>navigate("private-plans")}>Save privately</button>
    <button disabled={!!guard||privateDraft||selection.active} onClick={()=>ask({title:"Save shared forecast?",message:"Save these edits for Finance users. No payment or QuickBooks record will change.",action:"Save shared plan",run:save})}>Save shared plan</button>
    <button onClick={()=>ask({title:"Discard changes?",message:"Return to the saved operating plan.",action:"Discard",run:discard})}>Discard</button></div></details>}
   </div>}/></div>
 <MapLightbox id="map-editor" open={!!tool} trigger={trigger} title={titles[tool]??"Edit plan"}
   backLabel={selected?"Back to "+(selected.focus==="In the bank"?"Starting cash":selected.low?"Lowest cash after savings":selected.focus):"Back to map"}
   onBack={()=>exitEditor(()=>setTool(""))} onClose={()=>exitEditor(closeLayers)}>
 <div className="mp-tools" hidden={!tool} data-tool={tool}>
 {tool==="cfo-method"&&<section className="md-sheet">
   <h3>How much more work do we need?</h3>
   <DecisionMethod d={d} report={reportFor} go={openSection}/>
 </section>}
 {tool==="opening"&&<OpeningReview session={cacheKey+":"+ledger.today} release={raw.holdRelease} changeRelease={date=>{
   setRelease({date,revision});setOpening(null);returnMap();
 }} source={ledger} value={raw.bankPreview?raw.bankObservation:undefined} apply={entry=>{
   setOpening(entry?{entry,revision}:null);returnMap();
 }}/>}
 {tool==="cash-checks"&&<section className="md-sheet">
   <BalanceSources d={d}/>
   <div className="cp-actions"><a href="#cash-checks" onClick={closeLayers}>Open bank reconciliation tools</a></div>
 </section>}
 {tool&&!["opening","minimum"].includes(tool)&&(guard||message&&!["reserves","timing","project-list"].includes(tool))&&<small role="status">{guard||message}</small>}
 {dirty&&!["opening","minimum","reserves","timing","project-list"].includes(tool)&&<div className="mp-row mp-draft"><b>Unsaved draft</b><button onClick={returnMap}>Review changes</button></div>}
 <AdvisorPanel d={d} book={book} scenario={scenario} provisional={needsReview||!!reportFor.issues.length||view.available===null} decision={reportFor} mode={mode} onIncome={()=>openSection("Income")} onTest={launch}/>
 {tool==="project-list"&&<div id="project-list">
   <ProjectImpact row={displayYear(view,mapYear)} original={displayYear(projectBase?.view??view,mapYear)}
     failed={!!(view.failures.length||projectBase?.view.failures.length)} before={projectBase?.f??f} after={f}/>
   <ProjectSelection selection={selection} onChange={chooseProjects} forecast={f}/>
   <button className="cp-primary" onClick={closeLayers}>See forecast</button>
 </div>}
 {tool==="timing"&&<details open className="mp-editor" id="timing"><summary>Edit payments</summary>
   <PaymentChanges dirtyRef={paymentDirty} d={d} book={book} scenario={scenario} mode={mode} busy={busy||checking} initialId={paymentId}
     onPreview={next=>{launch(next);setMenu(false)}}/>
 </details>}
 <details className="mp-editor" id="jobs"><summary>Jobs, margins and payments</summary>
   <div id="edit-job" tabIndex={-1}><JobPlanner key={current+":"+jobsFocus} {...options} job={jobsFocus}/></div>
   <button onClick={()=>openSection("Jobs")}>Job details and inclusion</button></details>
 <details className="mp-editor" id="expenses"><summary>Expenses and owner pay</summary><ExpensePlanner key={current} {...options}/>
   <button onClick={()=>openSection("Costs")}>Review budget and other costs</button></details>
 <details className="mp-editor" id={tool==="minimum"?"minimum":"reserves"}><summary>Reserve plan</summary>
   <ReservePlanner key={JSON.stringify([current,tool==="minimum",selected?.start,selected?.end,mapYear])}
     initialFrom={selected?.start} initialThrough={selected?.end??(mapYear?displayYear(view,mapYear).end:undefined)}
     minimumOnly={tool==="minimum"} d={d} coverage={reportFor.expected.coverage} preview={needsReview||!!scenario||mode!=="Expected"}
     returnToForm={()=>navigate("reserves")} view={view} book={book} scenario={scenario}
     apply={b=>{apply(b);returnMap()}} update={v=>{update(v);returnMap()}}/>
   {tool!=="minimum"&&<button onClick={()=>openSection("Plans")}>Plan settings</button>}</details>
 <div id="private-plans"><PrivatePlans book={book} version={saved.version} onPreview={b=>{apply(b);choose("base");previewPrivate(true);returnMap()}}/></div>
 <SheetReview d={d} book={book} f={f} view={view} blocked={!!scenario||selection.active||mode!=="Expected"} preview={b=>{apply(b);previewPrivate(true);returnMap()}} inspect={id=>{pointJob(id);navigate("edit-job")}} expenses={()=>navigate("expenses")}/>
 <div id="map-history"><PeriodHistory onAccess={(month,yes)=>allow(prev=>{const n=new Set(prev);if(yes)n.add(month);else n.delete(month);return n})}/></div>
 {tool==="reserves"&&dirty&&<p>Unsaved draft. Review your changes on the Money Map.</p>}
 </div>
 </MapLightbox>
 </div>}
 <details className="mp-expert" id="finance-tools" open={expert||tab!=="Overview"} onToggle={e=>{if(e.target===e.currentTarget&&tab==="Overview")setExpert(e.currentTarget.open)}}>
 <summary>{tab==="Overview"?"All CFO tools, reports and checks":"Finance tools"}</summary>
 <header className="cp-line"><div><h2>Finance tools</h2><small>{d.evidence?.lastComplete?<>{d.fresh&&!d.evidence.problems?.length?"Reports updated":"Last complete check"} {new Date(d.evidence.lastComplete).toLocaleString("en-US",{timeZone:"America/Boise",month:"short",day:"numeric",hour:"numeric",minute:"2-digit"})+"\u00a0MT"}{(!d.fresh||!!d.evidence.problems?.length)&&" · Check QuickBooks"}</>:"QuickBooks check needed"}</small></div>
 <div className="cp-actions">
 <button disabled={!d.connected||dirty||checking||busy} onClick={async()=>{
    check(true);say("Refreshing QuickBooks…");
    try{const result=await refreshBooks();say(result.message);router.refresh()}catch{say("Unable to refresh. Check QuickBooks health.")}finally{check(false)}
 }}>Refresh QuickBooks</button>
 <button className={dirty?"":"cp-primary"} disabled={busy||(scenario?scenario.entries.length>=300:book.cases.length>=24)} onClick={()=>{setQuick(true);window.scrollTo(0,0)}}>{scenario?"Test another change":"Run a what-if"}</button>
 <button className={dirty?"cp-primary":""} disabled={busy} onClick={()=>dirty?save():add()}>{busy?"Saving…":dirty?"Save plan":"Add item"}</button></div></header>
 {(!scenario&&book.cases.length>=24||scenario&&scenario.entries.length>=300)&&<p>Plan limit reached. Remove an unused scenario or entry in Plans.</p>}
 {message&&<div role="status" className="cp-line">{message}{dirty&&<button onClick={()=>ask({title:"Discard changes?",message:"This restores the last saved plan and all saved scenarios.",action:"Discard changes",run:()=>{setBook(saved.book);choose("base");say("")}})}>Discard</button>}</div>}
 <fieldset disabled={busy}>
 <select className="cp-section" aria-label="Section" value={tab} onChange={e=>go(e.target.value as typeof tab)}>{tabs.map(t=><option key={t} value={t}>{t==="Overview"?"Today":t==="Plans"?"What if":t}</option>)}</select><div className="cp-nav">{(["Overview","Calendar","Jobs","Plans"] as const).map(t=><button key={t} aria-pressed={t===tab} onClick={()=>go(t)}>{t==="Overview"?"Today":t==="Plans"?"What if":t}</button>)}
 <select aria-label="Reports and costs" value={["Income","Forecast","Costs"].includes(tab)?tab:""} onChange={e=>go(e.target.value as typeof tab)}><option disabled value="">More</option><option>Income</option><option>Forecast</option><option>Costs</option></select></div>
 <div className="cp-controls"><select aria-label="Active plan" value={current} onChange={e=>choose(e.target.value)}>{[book.base,...available].map(s=><option key={s.id} value={s.id}>{s.name}</option>)}</select>
 <select aria-label="Outlook" value={mode} onChange={e=>setMode(e.target.value as Mode)}>{presets.map(v=><option key={v}>{v}</option>)}</select>
 </div>

 <BatchPlan key={current+":"+saved.version} d={d} book={book} scenario={scenario} mode={mode} busy={busy||checking} version={saved.version} onApply={(b,id,message)=>{apply(b);choose(id);say(message)}} previewOnly={selection.active}/>
 {scopeSwitches&&<div className="cp-actions my-options">{scopeSwitches}</div>}
 {scenario&&<div id="cf-impact" tabIndex={-1} className="cp-alert cf-target">
 <b>{scenario.name}</b><small>{dirty?"Unsaved what-if":"Saved what-if"} · QuickBooks unchanged</small>
 <div className="cp-actions">
 {dirty&&<button className="cp-primary" onClick={save} aria-label="Save scenario">Save</button>}
 <button aria-label="Return to baseline" onClick={()=>choose("base")}>Baseline</button></div>
 <SavedComparison scenario={scenario} baseline={baseline} f={f} d={d} update={update}
   existing={saved.book.cases.some(s=>s.id===scenario.id)} preview={mode!=="Expected"||selection.active}/>
 <details className="sv-comparison"><summary>Live comparison over 36 months</summary>
 <div className="cp-compare">
 <Line label="Least cash in our usual plan" value={money(baseline.low)}/>
 <Line label="Least cash with this change" value={money(f.low)}/>
 <Line label="36-month change" value={money(f.cash-baseline.cash)}/>
 <Line label="First day below our savings goal" value={(baseline.breach?date(baseline.breach,true):"None")+" → "+(f.breach?date(f.breach,true):"None")}/>
 <Line label="How long cash lasts" value={d.fresh&&a.burn?runway(baseline)+" → "+runway(f):"Incomplete"}/>
 </div></details>
 <ScenarioCosts f={f} scenario={scenario} update={update}/>
 {f.jobs.some(j=>j.stage==="Potential"&&f.selected.has(j.id)&&j.gross===null)&&<small>Incomplete costs. Check the job budget before relying on this comparison.</small>}
 </div>}
 {tab==="Income"&&<Income openJob={openJob} showJob={showJob} f={f} baseline={baseline} scenario={scenario} mode={mode} rules={r} range={range} select={selectRange}
    sync={d.sync?new Date(d.sync).toLocaleString("en-US",{timeZone:"America/Boise"})+" MT":""}
    warnings={[...problems,...f.issues.map(i=>[f.jobs.find(j=>j.id===i.job)?.name,i.title].filter(Boolean).join(" · ")),...(!d.fresh?["Refresh QuickBooks."]:[]),...(!a.burn?["Review missing overhead."]:[])]}
    quick={()=>{setQuick(true);window.scrollTo(0,0)}} costs={()=>go("Costs")} jobs={()=>go("Jobs")}
    canAdd={scenario?scenario.entries.length<300:book.cases.length<24} full={scenario?(scenario.trialJobs?.length??0)>=40:book.cases.length>=24}
    removeJob={id=>{if(scenario)update({trialJobs:scenario.trialJobs?.filter(t=>t.id!==id),changes:scenario.changes.filter(c=>!c.id.startsWith("trial:"+id+":"))})}}
    addJob={job=>{
      showJob(false);
      if(scenario)update({trialJobs:[...scenario.trialJobs??[],job]});
      else {
        const next={...blank("What if · "+job.name,uid()),trialJobs:[job]};
        apply({...book,cases:[...book.cases,next]});choose(next.id);
      }
    }}/>}
 {tab==="Overview"&&<>
 <nav className="cc-nav" aria-label="Finance checks">
 <Walkthrough guide={reviewGuide(d,book,reviews,reportFor,!!(scenario||dirty||selection.active||mode!=="Expected"))}
   label="Guide me" listen storageKey={"p5.finance.review.v1."+initial.viewer} lockLinks={dirty||busy}/>
 <a href="#cfo-months">Monthly breakdown</a>
 <a href="#book-review">{reviews?"Inbox · "+reviews.rows.filter(needsOwner).length+" quick questions · "+reviews.rows.filter(x=>x.flag&&!needsOwner(x)).length+" with Finance":"Check inbox"}</a>
 <a href="#cash-checks">{d.integrityChecks?.length?"Books and bank · "+d.integrityChecks.length+" to check":"Books and bank"}</a></nav>
 <DecisionBoard basePaySplits={book.base.paySplits} minimum={r.minimum} d={d} f={f} report={reportFor} name={active.name+" · "+mode} items={items} go={openSection}/>

 <details className="cfo-fold"><summary>Compare scenarios and project payments</summary>
 <ScenarioView snapshot={d} f={f} baseline={baseline} parts={parts} cases={available} change={switchCases} stale={needsReview}/>
 <ProgressPayments funds={book.funds} f={f} items={items} goJobs={()=>openSection("Jobs")}/>
 </details>
 {d.ownerDraw&&<p className="cp-line"><span>Owner draws paid {date(d.ownerDraw.date,true)} · {money(d.ownerDraw.total)}<small>{d.ownerDraw.remaining?money(d.ownerDraw.remaining)+" set aside until it shows in QuickBooks. No second payment.":"Both payments are in QuickBooks."}</small></span><a href="#cash-checks">Check each payment</a></p>}
 <CashChecks d={d} admin={reviews?.canPost} locked={!!scenario||selection.active||dirty||checking||busy||!!editor||mode!=="Expected"}/>
 <Checks d={d} book={book} f={f} apply={apply} history={forecastHistory} preview={busy||checking||!!scenario||selection.active||mode!=="Expected"}/>
 <BookReview data={reviews} d={d} locked={!!scenario||selection.active||dirty||checking||busy||!!editor||mode!=="Expected"}/>
 <FinanceLens d={d} f={f} detail={detail} book={book} mode={mode} scenario={scenario} viewer={initial.viewer} inspect={inspect} items={items} provisional={needsReview||!!reportFor.issues.length}/>
 <div id="cf-review" tabIndex={-1} className="cf-target">
 <SourceCheck d={d} f={f}/>
 {!reviews&&<p role="alert">The payment review could not load. Refresh before spending.</p>}
 <Corrections f={f} inspect={inspect} items={items} plans={()=>go("Plans")}/>
 {(problems.length>0||!d.fresh||!a.burn)&&<details className="cp-alert cf-checks"><summary>{d.fresh?"Company assumptions":"Data unavailable or stale"} · {problems.length||1} {problems.length>1?"checks":"check"}</summary>
 <p>Spending guidance paused. Resolve missing data and verify assumptions before relying on these projections.</p>
 <ul>{problems.map((v,i)=><li key={i}>{v}</li>)}</ul>
 <div className="cp-actions"><a href="/admin/finance/health">QuickBooks health</a><a href="/admin/finance/settings">Reserves</a><a href="/admin/finance/registries">Recurring costs</a><button onClick={()=>go("Costs")}>Review costs</button><button onClick={()=>go("Plans")}>Review items</button></div></details>}
 </div>
 <button className="cp-line cp-cost-link" onClick={()=>go("Costs")}><span>Review costs · 30 days<small>{checks.length?"Check missing schedules and budgets":"Company and job expenses"}</small></span><b>{money(-sum(f.events.filter(m=>m.date<=day(d.today,29)&&m.amount<0)))} ›</b></button>
 <details className="cfo-fold"><summary>Bank balance and QuickBooks detail · 36 months</summary>
 <section className="cp-panel"><h2>{!d.fresh?"Check QuickBooks first":shortDay?"When could we run short?":"Can we pay the bills?"}</h2>
 {f.incompleteReceipts?<p>Check missing payments before using these dates. The chart only includes dated payments.</p>:<>
 <p>{shortDay?<>We could be <b className="cp-bad">{money(-shortDay.low)} short on {date(shortDay.date,true)}</b> if bills clear before deposits. This is the first day we may need more money.</>:"The scheduled bank payments fit through "+date(f.end,true)+"."}</p>
 <p>{f.low<0?"The most we could be short is ":"The least we expect to have is "}<b className="cf-amount">{money(Math.abs(f.low))}</b> on {date(f.lowDate,true)}, before deposits arrive.</p>
 {f.breach&&<p className="cp-run">We first fall behind the savings and tax plan on {date(f.breach,true)}. The biggest gap to the goal is {money(f.gap)}. A savings gap can happen even when bills are covered. {f.lead<d.today?"Check payment dates now.":"Start looking for new work by "+date(f.lead,true)+"."}</p>}
 {provisional&&<small>Some numbers still need a check. Wait before spending extra money.</small>}
 <details className="cp-detail"><summary>Daily bank balance</summary><Curve f={f} base={baseline}/></details>
 <details className="cp-detail"><summary>Bank-only sales estimate over 36 months</summary>
 <Line label="Biggest gap to the savings and tax goal" value={f.gap}/>
 <Line label="Contract revenue needed" value={f.salesNeeded}/><Line label="Typical job size" value={a.size||null}/><Line label="Gross margin" value={a.gross>0?a.gross+"%":"Unknown"}/>
 <Line label="Jobs needed" value={f.jobsNeeded===null?"Unknown":String(f.jobsNeeded)}/>
 {f.sign&&<><Line label="Target signing date" value={date(f.sign,true)}/><Line label="Start generating leads" value={date(f.lead,true)}/>{f.lead<d.today&&<p className="cp-bad">The sales window has passed. Check collections and near-term payments now.</p>}</>}
 <p>This older bank-only check omits future tax and customer holds. Use the CFO check above for decisions. We divide the extra money needed by the share of each sale left after job costs. Then we round up to whole jobs. Assumes contribution arrives {r.start+r.collection} days after signing and {r.sales} days to close. New jobs can require cash first. Model their actual draws and costs under Plans.</p>
 <button onClick={()=>go("Plans")}>Adjust assumptions</button>{first&&items(first.items)}</details>
 </>}
 <details className="cp-detail"><summary>What is this money set aside for?</summary>
 <p>Balance sheet {d.balanceSync?"checked "+new Date(d.balanceSync).toLocaleString("en-US",{timeZone:"America/Boise",month:"short",day:"numeric",hour:"numeric",minute:"2-digit"})+" MT":"pending"}. This check refreshes balances only. Invoices and bills use the regular QuickBooks sync.</p>
 <button disabled={checking||!d.connected} onClick={refreshBalance}>Check QuickBooks balances</button>
 {report&&<small role="status">{report}</small>}
 {d.accounts.map((x,i)=><Line key={i} label={x.name} value={x.balance}/>)}
 <Line label="Undeposited · excluded" value={d.undeposited}/><Line label="Customer funds held" value={-f.customerFunds.opening}/><Line label="Unpaid bills" value={-d.ap}/><Line label="Credit cards" value={-d.cards}/><Line label="Payroll and taxes due" value={-d.taxDue}/><Line label="Other committed costs · 30 days" value={-f.plannedHolds}/><Line label="Savings protected today" value={-(f.protectedToday-d.tax)}/><Line label="Tax reserve" value={-d.tax}/><Line label="Left after current commitments" value={f.free}/>
 <p>How long cash lasts starts with deposited cash and applies dated inflows and outflows once. Job funds stay in bank cash to cover the work. Left after current commitments excludes the larger of unearned job receipts and the deposit liability.</p>
 <Line label="Unbilled project commitments" value={d.jobs.reduce((n,j)=>n+j.committed,0)}/><Line label="Gross cost to complete" value={costing.length&&costing.every(j=>j.gross!==null)?costing.reduce((n,j)=>n+j.remaining,0):null}/><Line label="Operating budget per month" value={a.burn}/><Line label="Net cash over next 30 days" value={f.days[29].cash-d.bank}/>
 <a href="/admin/finance/position">View company position</a></details>
 <details className="cp-detail"><summary>Invoices, bills and profit</summary><Line label="Receivables" value={d.ar}/><Line label="Past due" value={d.overdue}/><Line label="Payables" value={d.ap}/><Line label="Net income year to date" value={d.ytd}/>
 <Line label="Projected gross on active contracts" value={work.length&&work.every(j=>j.gross!==null)?jobsTotal(j=>j.gross??0):null}/>
 <Line label="Projected net on active contracts" value={work.length&&work.every(j=>j.net!==null)?jobsTotal(j=>j.net??0):null}/>
 <p>Contract projections exclude unsigned opportunities. Profit and bank movements are measured separately.</p>
 {items([...f.pending,...f.events].filter(m=>m.source==="QuickBooks"))}</details>
 <details className="cp-detail"><summary>Next seven days</summary>{items(f.events.filter(m=>m.date<=day(d.today,6)))}</details>
 <details className="cp-detail"><summary>Recent QuickBooks activity</summary><p>Past 365 days. Transfers, purchases, payments and deposits are shown for reference only.</p>
 <input aria-label="Search history" placeholder="Search transactions" value={search} onChange={a=>find(a.target.value)}/>
 {d.actuals.filter(m=>m.label.toLowerCase().includes(search.toLowerCase())).map(m=><div key={m.id}><Line label={date(m.date,true)+" · "+m.label} value={m.amount}/>{m.source==="Invoice note"&&<a href={"/admin/finance/projects/"+m.job+"?tab=payments"}>Record signed milestones</a>}
 {m.link&&<a href={m.link} target="_blank" rel="noreferrer">QuickBooks record</a>}</div>)}</details>
 </section></details></>}
 {tab==="Costs"&&<Costs d={d} f={f} budget={book.budget} update={budget=>apply({...book,budget})} items={items} add={cost} possible={scenario?0:possible.length} review={()=>go("Plans")} override={r.burn!==null} scenario={!!scenario}/>}
 {tab==="Forecast"&&<><Monthly f={f} base={baseline} items={items}/><PeriodRows f={f} items={items}/></>}
 {tab==="Calendar"&&<Calendar f={f} items={items} add={add}/>}
 {tab==="Jobs"&&<section className="cp-panel"><h2>Job cash flow</h2><div className="cp-actions cf-filters"><select aria-label="Brand" value={brand} onChange={e=>filter(e.target.value)}><option value="">All brands</option>{[...new Set(d.jobs.map(j=>j.brand))].map(name=><option key={name}>{name}</option>)}</select>
 <select aria-label="Filter by forecast status" value={statusFilter} onChange={e=>setStatusFilter(e.target.value)}>
  <option value="">All statuses</option>{stages.map(stage=><option key={stage}>{stage}</option>)}</select>
  {!!statusFilter&&!!switchable.length&&<button disabled={limited} onClick={()=>toggle(switchable,!allOn)}>{allOn?"Exclude":"Include"} {statusFilter.toLowerCase()} in scenario</button>}</div>
 <p>Signed work is included by default. Use a scenario to test changes. Open invoices, bills and commitments stay linked.</p>
 {!scoped.length&&<p>No projects match these filters.</p>}
 <details className="cp-detail"><summary>Financial totals for these projects</summary>
 <Line label="Included contract value" value={jobsTotal(j=>j.contract+j.approved)}/><Line label="Recorded costs" value={scoped.reduce((n,j)=>n+j.actual,0)}/>
 <Line label="Collected across jobs" value={scoped.reduce((n,j)=>n+j.collected,0)}/><Line label="Open invoices" value={scoped.reduce((n,j)=>n+j.open,0)}/>
 <Line label="Contract value still to bill" value={jobsTotal(j=>j.unbilled)}/><Line label="Remaining cost with budgets" value={costing.length&&costing.every(j=>j.gross!==null)?costing.reduce((n,j)=>n+j.remaining,0):null}/>
 <Line label="Projected net" value={work.length&&work.every(j=>j.net!==null)?jobsTotal(j=>j.net??0):null}/><Line label="Estimated cash change" value={scoped.reduce((n,j)=>n+impact(j.id),0)}/>
 <p>Contract figures reflect P5 records. Dates are estimates until the bank records the payments.</p></details>
 {scoped.map(j=><details id={"cf-project-"+j.id} tabIndex={-1} className="cp-detail cf-target" key={j.id} open={target===j.id||undefined} onToggle={e=>{if(!e.currentTarget.open&&target===j.id)setTarget(0)}}><summary><span className="cp-line"><span>{j.name}<small>{j.stage} · {f.selected.has(j.id)?"Included":"Obligations only"} · {j.brand}</small></span><b>{money(impact(j.id))}</b></span></summary>
 <JobDates key={current+":"+j.start+":"+j.finish} job={j} active={active} update={update}/>
 <JobSelection job={j} selected={f.selected.has(j.id)} change={v=>decide(j,v)} reset={()=>decide(j)} disabled={limited} toggle={()=>toggle([j],!f.selected.has(j.id))}/>
 {j.stage==="Potential"&&!!j.offer&&<Line label="Single pending estimate" value={j.offer}/>}
 {f.pending.some(m=>m.job===j.id)&&<><h3>Payments to check</h3>{items(f.pending.filter(m=>m.job===j.id))}</>}
 {j.stage==="Potential"&&f.selected.has(j.id)&&<p>Only dated items affect cash. A single quote uses completion plus the collection delay. Without dates, the estimate allows time to close, start and complete 13 weeks of work. Enter a receipt to replace that assumption.</p>}
 {j.notes.map(x=><p key={x}>{x}</p>)}<Line label="Original contract" value={j.contract}/><Line label="Approved changes" value={j.approved}/><Line label="Pending · excluded" value={j.pending}/><Line label="Revised contract" value={j.contract+j.approved}/><Line label="Received" value={j.collected}/><Line label="Outstanding" value={j.open}/><Line label="To bill" value={j.unbilled}/><Line label="Cost budget" value={j.budget||null}/><Line label="Actual cost" value={j.actual}/><Line label="Paid" value={j.paid}/><Line label="Open commitments" value={j.committed}/><Line label="Cost to finish" value={j.gross===null?null:j.remaining}/><Line label="To fund including unpaid costs" value={j.gross===null?null:j.remaining+j.actual-j.paid}/><Line label="Budget after costs and orders" value={j.gross===null?null:j.budget-j.actual-j.committed}/><Line label="Over budget" value={j.gross!==null?Math.max(0,j.actual+j.remaining-j.budget):null}/><Line label="Gross margin on earned work" value={j.gross===null?"Unknown":percent(j.earned-j.actual,j.earned)}/><Line label="Projected gross margin" value={percent(j.gross,j.contract+j.approved)}/><Line label="Projected net margin" value={percent(j.net,j.contract+j.approved)}/>
 <div className="cp-actions"><button onClick={()=>cost("Contractor",j.id)}>{scenario?"Model job cost":"Add job cost"}</button>
 {scenario&&<button onClick={()=>edit({id:uid(),label:j.name.slice(0,120),amount:j.offer||j.unbilled,job:j.id,date:d.today,kind:"Client payment",repeat:"Once",estimated:true,end:"",included:false})}>Model receipt</button>}</div>
 <h3>Expected payments and costs</h3>{items(f.events.filter(m=>m.job===j.id))}</details>)}
 <details className="cp-detail"><summary>Deals and pending quotes</summary><p>Quotes can overlap. Compare one scope at a time. Linked projects use their own scenario controls.</p>{d.pipeline.map((p,i)=><div key={i}><Line label={p.label+" · "+p.stage} value={p.amount}/>{p.job?<button onClick={()=>inspect(p.job!)}>Review project</button>:<button disabled={limited} onClick={()=>{if(!scenario){const draft=blank(p.label.slice(0,110),uid());apply({...book,cases:[...book.cases,draft]});choose(draft.id)}add(d.today,p.label,p.amount)}}>Model receipt</button>}</div>)}</details>
 </section>}
 {tab==="Plans"&&<>
 <section className="cp-panel"><h2>What-if plans</h2><p>Changes are shared with Finance when saved. They never post to QuickBooks or trigger payments.</p>
 <div className="cp-actions"><input maxLength={110} value={name} onChange={e=>setName(e.target.value)} placeholder="e.g. Hire a project manager" aria-label="Plan name"/>
 <button disabled={!name.trim()||book.cases.length>=24} className="cp-primary" onClick={()=>newCase()}>Create scenario</button></div>
 {scenario&&<div className="cp-actions"><button disabled={!name.trim()} onClick={()=>{update({name:name.trim()});setName("")}}>Rename</button><button disabled={book.cases.length>=24} onClick={()=>newCase(true)}>Duplicate</button>
 <button onClick={()=>ask({title:"Remove scenario?",message:scenario.name+" will be removed when you save the plan.",action:"Remove scenario",run:()=>{apply({...book,cases:book.cases.filter(s=>s.id!==current)});choose("base")}})}>Remove scenario</button></div>}
 <small>The operating plan opens first. Use “{bestPrefix.trim()}” followed by a space to highlight one what-if in the comparison list.</small>
 <details className="cp-detail"><summary>Compare scenarios</summary>{[book.base,...available].map(s=>{
   const comparison=plan(d,book,mode,s.id==="base"?undefined:s);
   return <div key={s.id}><button onClick={()=>choose(s.id)}>{s.name}</button><Line label="Closing cash" value={comparison.cash}/><Line label="Least cash we expect" value={comparison.low}/><Line label="How long cash lasts" value={d.fresh&&a.burn?runway(comparison):"Incomplete"}/><Line label="First day below our savings goal" value={comparison.breach?date(comparison.breach,true):"None in view"}/></div>
 })}</details>
 <Line label="Closing cash vs. same outlook" value={f.cash-baseline.cash}/><Line label="Least cash in this plan" value={f.low}/>
 </section>
 <section className="cp-panel"><div className="cp-line"><h2>{active.name}</h2><button onClick={()=>add()}>Add item</button></div>
 <p>{scenario?"Add incremental items here. Move or exclude individual payments in Calendar or Forecast.":"Add missing expenses or receipts. Create a scenario above to test a change in isolation."}</p>
 {active.entries.map(e=><details className="cp-detail" key={e.id}><summary><span className="cp-line"><span>{e.label}<small>{scenario?"What-if":e.estimated?"Estimated":"Committed"} · {e.repeat} · {date(e.date,true)}</small></span><b>{money(e.amount)}</b></span></summary><div className="cp-actions"><button onClick={()=>edit(e)}>Edit</button><button onClick={()=>update({entries:active.entries.filter(a=>a.id!==e.id)})}>Remove</button></div></details>)}
 <details className="cp-detail"><summary>Needs a date or review ({f.pending.length})</summary>{items(f.pending)}</details>
 <details className="cp-detail"><summary>Payment edits ({active.changes.length})</summary>{active.changes.map(c=><div className="cp-line" key={c.id}><span>{[...f.events,...f.removed,...f.pending,...d.moves].find(m=>m.id===c.id)?.label??c.id} · {c.skip?"Excluded":date(c.date,true)+(c.amount?" · "+money(c.amount):"")}</span><button onClick={()=>update({changes:active.changes.filter(a=>a.id!==c.id)})}>Reset</button></div>)}</details>
 {!scenario&&possible.length>0&&<details className="cp-detail"><summary>Possible recurring costs ({possible.length})</summary>
 <p>Three purchases from the same merchant near the same cycle, within 25% of the latest amount. Check what the card payment or existing budget covers before adding an expense.</p>
 {possible.map(m=><div key={m.id}><Line label={m.party!+" · "+m.cycle+" · check "+m.next} value={m.amount}/>
 <button onClick={()=>edit({id:uid(),label:m.party!.slice(0,120),amount:m.amount,job:m.job,date:m.next<d.today?d.today:m.next,end:"",repeat:m.cycle,kind:"Subscription",estimated:true,included:true})}>Review recurring item</button>
 {(["Already included","Ended","Not applicable"] as const).map(status=><button key={status} onClick={()=>apply({...book,renewals:[...(book.renewals??[]).filter(r=>r.key!==m.key),{status,key:m.key,last:m.id,until:day(d.today,90)}]})}>{status}</button>)}
 </div>)}<small>A new charge or 90 days reopens a check.</small></details>}
 {!scenario&&!!book.renewals?.length&&<details><summary>Reviewed renewals</summary>{book.renewals.map(r=><div className="cp-line" key={r.key}>{r.key} · {r.status} through {r.until}<button onClick={()=>apply({...book,renewals:book.renewals?.filter(x=>x.key!==r.key)})}>Undo</button></div>)}</details>}
 <details className="cp-detail"><summary>Recurring commitments</summary>{d.moves.filter(e=>e.repeat&&e.repeat!=="Once").map(e=><Line key={e.id} label={e.label+" · "+e.repeat} value={e.amount}/>)}<a href="/admin/finance/registries">Manage recurring expenses</a></details>
 </section>
 <section className="cp-panel"><h2>Forecast assumptions</h2><p>Shared by all plans. Clear a dollar field to use P5 figures. Adjustments take effect when you leave the field.</p>
 <details className="cp-detail"><summary>Monthly spending and reserves</summary><p>Without an override, each expense category has its own weekly allowance. An override pools all included company expenses. Monthly average from Finance is {money(d.burn)}. Plan savings on the 1st and 15th through {r.savingsBy??d.reserveBuild?.finish??"the target date"}. The Money Map measures the minimum outside funded savings. The CFO also checks the savings target and commitments. Save only when bills, job money and taxes are covered. This goal does not move money.</p>{rule("Monthly operating budget ($)","burn")}{rule("Operating minimum ($)","minimum")}<label>Reach the savings goal by<input type="date" min={d.reserveBuild?day(d.reserveBuild.start,1):d.today} max="2100-12-31" value={r.savingsBy??d.reserveBuild?.finish??""} onChange={e=>{if(e.target.validity.valid)apply({...book,rules:{...r,savingsBy:e.target.value||undefined}})}}/></label>{rule("Operating savings goal ($)","reserve")}{rule("Stretch goal ($, optional)","stretch")}<small>The stretch goal is a second comparison. It does not change the money needed for bills or the first savings goal.</small></details>
 <details className="cp-detail"><summary>Typical project</summary><p>Automatic values use confirmed jobs with budgets. Set job size and gross margin to estimate new work needed. Zero uses the calculated value.</p>{rule("Contract value ($)","size")}{rule("Gross margin (%)","gross")}</details>
 <details className="cp-detail"><summary>Sales and collection timing</summary>{rule("Lead to signing (days)","sales")}{rule("Signing to start (days)","start")}{rule("Collection delay (days)","collection")}</details>
 <details className="cp-detail"><summary>Conservative outlook</summary>{rule("Receipts delayed (days)","late")}{rule("Estimated costs increase (%)","overrun")}</details>
 <details className="cp-detail"><summary>Optimistic outlook</summary>{rule("Receipts earlier (days)","early")}{rule("Estimated savings (%)","savings")}</details>
 <details className="cp-detail"><summary>Save history and restore</summary>
 <p>Restore an earlier version as a draft. Save to make it current. Posted transactions stay unchanged.</p>
 {saved.history.map((s,i)=><div className="cp-line" key={i}><span>{s}</span>
 {i>0&&<button disabled={busy||dirty} onClick={()=>ask({title:"Load previous plan?",message:"This loads the earlier forecast and its scenarios into a draft.",action:"Load draft",run:async()=>{
   wait(true);
   try{const old=await restoreRevision(s.split(" ")[0]);if(old){setBook(old);choose("base");say("Previous revision loaded. Verify and save the draft.")}else say("Revision unavailable. No changes made.")}
   catch{say("Could not load this revision.")}finally{wait(false)}
 }})}>Restore draft</button>}</div>)}</details>
 </section></>}
 <footer className="cp-actions"><button disabled={dirty} onClick={refresh}>Reload data</button><a href="/admin/finance/health">QuickBooks sync</a>{dirty&&<button onClick={save} className="cp-primary">Save changes</button>}</footer>
 </fieldset></details></main>
}
