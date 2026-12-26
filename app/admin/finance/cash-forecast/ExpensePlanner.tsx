"use client";

import {useState} from "react";
import {money,cents,month,day,recurring,cadences,kinds,plan,type Cadence,type Entry,type Move,type Scenario} from "./model.ts";
import {validDay} from "../margins/model.ts";
import {costName} from "./cost-rules.ts";
import {protectedMove} from "./matching.ts";
import {attributedCosts,expenseAmount,ownerPaySplit,splitTargets,type PaySplit} from "./job-planning.ts";
import type {PlannerProps} from "./JobPlanner.tsx";

const amountOK=(v:string)=>/^\d+(\.\d{1,2})?$/.test(v)&&cents(v)<=1e11;
const clean=(s:string)=>s.replace(/[$,]/g,"").trim();
const fmt=(n:number)=>String(n/100);
const startMonth=(d:string)=>d.slice(0,7)+"-01";
const nextMonth=(d:string)=>d.endsWith("-01")?d:month(startMonth(d),1);
const template=(m:Move)=>m.id.replace(/@\d{4}-\d{2}-\d{2}$/,"");
const transactionKinds=kinds.filter(k=>!["Client payment","Other income","Financing"].includes(k));
const samples=["QuickBooks Online","ChatGPT","Grok","Replit","Houzz Pro","Truck 1 payment","Truck 2 payment","Fuel and upkeep","Commercial auto","General liability","Social media management","Advertising","Bookkeeping","Accounting","Virtual office","Licenses"];
const term=(value:Cadence)=>value==="1st & 15th"?"1st and 15th":value;
function Value({name,value,set}:{name:string;value:string;set:(s:string)=>void}){
 return <label>{name}<input inputMode="decimal" value={value} placeholder="0.00" onChange={e=>set(clean(e.target.value))}/></label>;
}
type Scope="once"|"range"|"future";
function ScopeChoice({value,select}:{value:Scope;select:(s:Scope)=>void}){
 return <label>Applies to<select value={value} onChange={e=>select(e.target.value as Scope)}>
  <option value="once">This payment</option><option value="future">This and future payments</option><option value="range">Date range</option>
 </select></label>;
}
function Impact({ctx,patch,done,back}:{ctx:PlannerProps;patch:Partial<Scenario>;done:()=>void;back:()=>void}){
 const {book,d,scenario}=ctx;
 const base=plan(d,book,"Expected",scenario);
 const next=plan(d,scenario?book:{...book,base:{...book.base,...patch}},"Expected",scenario?{...scenario,...patch}:undefined);
 const change=next.cash-base.cash;
 return <div className="jp-edit">
  <h4>Expected cash impact</h4>
  <div className="jp-line"><span>Lowest bank balance now · {base.lowDate}</span><strong>{money(base.low)}</strong></div>
  <div className="jp-line"><span>Revised bank low · {next.lowDate}</span><strong>{money(next.low)}</strong></div>
  <div className="jp-line"><span>Change at {next.end}</span><strong>{money(change)}</strong></div>
  {!change&&<small>The net total is unchanged. Check for a matching charge, a remaining allowance or a timing change.</small>}
  {next.errors.filter(e=>!base.errors.includes(e)).map(e=><p role="alert" key={e}>{e}</p>)}
  <div className="jp-buttons"><button onClick={back}>Back</button>
   <button className="jp-submit" onClick={()=>{ctx.update(patch);done()}}>Apply to draft</button></div>
 </div>;
}

function NewCost({ctx,cancel,done}:{ctx:PlannerProps;cancel:()=>void;done:()=>void}){
 const {f,scenario,book}=ctx;
 const active=scenario??book.base;
 const [label,name]=useState(""),[kind,choose]=useState("Subscription"),[amount,set]=useState("");
 const [date,begin]=useState(nextMonth(f.start)),[end,finish]=useState(""),[repeat,cadence]=useState<Cadence>("Monthly");
 const [job,link]=useState(0),[step,go]=useState(0),[review,check]=useState<Partial<Scenario>|null>(null);
 const [source,fund]=useState("extra");
 const [shares,divide]=useState<{job:number;bp:number}[]>([]);
 const list=ctx.d.moves.concat([...book.base.entries,...scenario?.entries??[]].map(e=>({...e,source:"Plan"})));
 const overlap=!!label.trim()&&list.some(e=>e.label.trim().toLowerCase()===label.trim().toLowerCase()&&e.amount<0&&(!e.end||e.end>=date));
 const [ack,confirm]=useState(false);
 const origin=book.budget&&book.rules.burn===null?book.budget.monthly.find(m=>m.kind===kind):undefined;
 const pool="pool:"+kind;
 const allowance=expenseAmount(pool,startMonth(date),book.base,scenario)??origin?.amount??0;
 const canSplit=!!origin&&startMonth(date)>=book.budget!.start&&repeat==="Monthly"&&startMonth(date)>=f.start&&
   !end&&!job&&cents(amount)<=allowance&&![...book.base.expenses??[],...scenario?.expenses??[]].some(v=>v.id===pool&&v.from>startMonth(date));
 const validMoney=!!label.trim()&&amountOK(amount)&&cents(amount)>0;
 const dates=validDay(date)&&date>=f.start&&date<=f.end&&(!end||validDay(end)&&end>=date&&end<="2100-12-31");
 const allocated=attributedCosts(cents(amount),shares);
 const valid=validMoney&&dates&&(!shares.length||!!allocated.length)&&(!overlap||ack)&&(source!=="split"||canSplit);
 const next=()=>{
   if(step<2){go(step+1);return}
   if(!valid)return;
   const entry:Entry={id:crypto.randomUUID(),label:label.trim(),job,date,end,kind,amount:-cents(amount),estimated:true,
       repeat,included:source==="included",...(shares.length?{shares}:{})};
   const patch:Partial<Scenario>={entries:[...active.entries,entry]};
   if(source==="split")patch.expenses=[...active.expenses??[],{id:pool,from:startMonth(date),amount:allowance-cents(amount)}];
   check(patch);
 };
 if(review)return <Impact ctx={ctx} patch={review} done={done} back={()=>check(null)}/>;
 return <div className="jp-edit">
  <div className="jp-line"><h4>Add expense · {step+1} of 3</h4><button onClick={cancel}>Cancel</button></div>
  {step===0&&<div className="jp-fields">
   <label>Vendor or name<input list="jp-cost-names" maxLength={120} value={label} onChange={e=>{name(e.target.value);confirm(false)}}/><datalist id="jp-cost-names">{samples.map(x=><option key={x}>{x}</option>)}</datalist></label>
   <label>Category<select value={kind} onChange={e=>{choose(e.target.value);fund("extra")}}>{transactionKinds.map(k=><option key={k} value={k}>{costName(k)}</option>)}</select></label>
   <Value name="Each payment ($)" value={amount} set={set}/>
  </div>}
  {step===1&&<div className="jp-fields">
   <label>How often<select value={repeat} onChange={e=>{cadence(e.target.value as Cadence);finish("");fund("extra")}}>{cadences.map(k=><option key={k} value={k}>{term(k)}</option>)}</select></label>
   <label>First payment<input type="date" min={f.start} max={f.end} value={date} onChange={e=>{begin(e.target.value);confirm(false)}}/></label>
   {repeat!=="Once"&&<label>End date (optional)<input type="date" min={date} max="2100-12-31" value={end} onChange={e=>finish(e.target.value)}/></label>}
  </div>}
  {step===1&&<small>Monthly bills use the original day or the last day of a shorter month. Twice-monthly bills use the next scheduled day.</small>}
  {step===2&&<>
   <p>{label} · {money(cents(amount))} · {term(repeat)} from {date}{end?" to "+end:""}</p>
   <div className="jp-fields">
    <label>Charge to<select value={job} onChange={e=>{link(+e.target.value);divide([]);fund("extra")}}><option value="0">Company</option>{f.jobs.map(j=><option key={j.id} value={j.id}>{j.name}</option>)}</select></label>
    <label>Budget treatment<select value={source} onChange={e=>fund(e.target.value)}>
     <option value="extra">Additional spending</option>
     {(!scenario&&!["Card payment","Tax","Distribution"].includes(kind))&&<option value="included">Covered by existing budget</option>}
     {canSplit&&<option value="split">Take out of monthly allowance</option>}
    </select></label>
   </div>
   {origin&&!job&&<small>Monthly {costName(kind)} allowance · {money(allowance)}. {source==="split"?"The allowance will drop by the new charge. Future cuts then release cash.":source==="included"?"Any unused allowance stays in the forecast.":"This adds to the existing budget."}</small>}
   {source==="split"&&!canSplit&&<small role="alert">Select another budget treatment for this payment.</small>}
   {!job&&f.jobs.length>0&&<details open={!!shares.length}><summary>Allocate across jobs (optional)</summary>
    <small>Reporting only. Shares must total 100%. The company pays once.</small>
    {shares.map((share,i)=><div className="jp-fields" key={i}>
     <label>Job {i+1}<select value={share.job} onChange={e=>divide(shares.map((v,k)=>i===k?{...v,job:+e.target.value}:v))}>
      {f.jobs.map(j=><option key={j.id} value={j.id}>{j.name}</option>)}</select></label>
     <label>Share %<input type="number" step="0.01" min="0.01" max="100" value={share.bp/100} onChange={e=>divide(shares.map((v,k)=>i===k?{...v,bp:Math.round(+e.target.value*100)}:v))}/></label>
     <button onClick={()=>divide(shares.filter((_,k)=>k!==i))}>Remove {allocated[i]?money(allocated[i].amount):"share"}</button>
    </div>)}
    {shares.length>0&&!allocated.length&&<small role="alert">Use distinct jobs and total 100%.</small>}
    <button disabled={shares.length>=Math.min(100,f.jobs.length)} onClick={()=>divide([...shares,{job:f.jobs.find(j=>!shares.some(s=>s.job===j.id))!.id,bp:Math.max(0,10000-shares.reduce((n,s)=>n+s.bp,0))}])}>Add job share</button>
   </details>}
   {overlap&&<label className="jp-check"><input type="checkbox" checked={ack} onChange={e=>confirm(e.target.checked)}/>Another payment has this name. I checked that this is a separate charge.</label>}
  </>}
  {step===0&&(!amountOK(amount)||!cents(amount))&&<small>Enter the vendor and a positive payment amount.</small>}
  {step===1&&!dates&&<small role="alert">Choose a first payment in the forecast and an end on or after it.</small>}
  <div className="jp-buttons">{step>0&&<button onClick={()=>go(step-1)}>Back</button>}
   <button className="jp-submit" onClick={next} disabled={step===0?!validMoney:step===1?!dates:!valid}>{step===2?"Preview expense":"Continue"}</button></div>
 </div>;
}
type Series={id:string;label:string;amount:number;kind:string;dates:string[];repeat:Cadence;pool?:boolean;job:number;included?:boolean;end?:string;locked?:boolean;shares?:Entry["shares"]};
function SeriesEdit({ctx,s,done}:{ctx:PlannerProps;s:Series;done:()=>void}){
 const {f,book,scenario}=ctx;
 const active=scenario??book.base;
 const [first,pick]=useState(s.dates[0]),[scope,setScope]=useState<Scope>("future");
 const [last,through]=useState(s.dates[0]);
 const [amount,setAmount]=useState(fmt(expenseAmount(s.id,first,book.base,scenario)??s.amount));
 const [result,review]=useState<Partial<Scenario>|null>(null);
 const to=scope==="future"?undefined:scope==="once"?first:last;
 const valid=amountOK(amount)&&!!first&&(!to||to>=first);
 const occurrences=s.dates.filter(date=>date>=first&&(!to||date<=to));
 const rows=f.events.filter(m=>template(m)===s.id);
 const total=occurrences.reduce((n,date)=>n+(expenseAmount(s.id,date,book.base,scenario)??s.amount),0);
 const next=()=>{
  if(!valid)return;
  // A monthly override stays in effect as the current partial month rolls forward.
  const throughDate=to&&s.pool?day(month(startMonth(to),1),-1):to;
  review({expenses:[...active.expenses??[],{id:s.id,from:first,to:throughDate,amount:cents(amount)}]});
 };
 if(result)return <Impact ctx={ctx} patch={result} done={done} back={()=>review(null)}/>;
 return <div className="jp-edit">
  <h4>{s.label}</h4>
  <small>{costName(s.kind)} · {term(s.repeat)} · {s.job?f.jobs.find(j=>j.id===s.job)?.name:"Company"}{s.end?" · Ends "+s.end:""}{s.included?" · Uses existing allowance":""}</small>
  {s.shares&&attributedCosts(cents(amount),s.shares).map(a=><div className="jp-line" key={a.job}>{f.jobs.find(j=>j.id===a.job)?.name}<strong>{money(a.amount)}</strong></div>)}
  {s.locked?<small>Review the posted commitment at its source.</small>:<>
   <div className="jp-fields">
    <label>{s.pool?"From month":"First occurrence"}<select value={first} onChange={e=>{const v=e.target.value;pick(v);through(v);setAmount(fmt(expenseAmount(s.id,v,book.base,scenario)??s.amount))}}>{s.dates.map(d=><option key={d} value={d}>{s.pool?d.slice(0,7):d}</option>)}</select></label>
    {s.repeat!=="Once"&&<ScopeChoice value={scope} select={setScope}/>}
    {scope==="range"&&<label>Through<select value={last} onChange={e=>through(e.target.value)}>{s.dates.filter(d=>d>=first).map(d=><option key={d} value={d}>{s.pool?d.slice(0,7):d}</option>)}</select></label>}
    <Value name={s.pool?"Monthly allowance ($)":"Each payment ($)"} value={amount} set={setAmount}/>
   </div>
   <small>Use zero to pause. A later date range takes precedence. {s.included&&"A remaining category allowance may offset savings."}</small>
   {valid&&<p aria-live="polite">{occurrences.length} planned charges · {money(total)} → {money(cents(amount)*occurrences.length)} before cash matching</p>}
   {!valid&&<small role="alert">Enter zero or a positive dollar amount.</small>}
   <div className="jp-buttons">
    <button onClick={()=>setAmount("0")}>Pause</button><button onClick={()=>setAmount(fmt(s.amount))}>Use source rate</button>
    <button className="jp-submit" onClick={next} disabled={!valid}>Preview change</button>
   </div>
  </>}
  {!!rows.length&&<details><summary>Change individual dates</summary>{ctx.items(rows)}</details>}
 </div>;
}

function OwnerPay({ctx}:{ctx:PlannerProps}){
 const {f,book,scenario}=ctx,active=scenario??book.base;
 const paydays=f.payLedger.filter(p=>p.date>=f.start&&!p.posted&&!p.covered&&!p.withheld&&!p.deferred);
 const [start,pick]=useState(paydays[0]?.date??"");
 const [scope,select]=useState<Scope>("once");
 const [last,end]=useState(start);
 const [annual,target]=useState(false);
 const [a,setA]=useState<string>(),[b,setB]=useState<string>();
 const [preview,review]=useState<Partial<Scenario>|null>(null);
 const [show,tell]=useState("");
 const first=paydays.find(p=>p.date===start)??paydays[0];
 if(!first||!f.operatingBudget)return <p>Set the owner calendar in the monthly plan. Posted payments stay locked.</p>;
 if(preview)return <Impact ctx={ctx} patch={preview} done={()=>{review(null);tell("Owner pay updated in the draft.")}} back={()=>review(null)}/>;
 const year=first.date.slice(0,4);
 const split=ownerPaySplit(first.date,book.base,scenario);
 const approved=f.operatingBudget.annual;
 const firstTarget=split?.firstAnnual??Math.floor(approved/2);
 const secondTarget=split?.secondAnnual??approved-Math.floor(approved/2);
 const recorded=f.payLedger.filter(p=>p.date.startsWith(year)).flatMap(p=>p.checks);
 const paid=(owner:string)=>recorded.filter(c=>c.owner===owner).reduce((n,c)=>n+c.amount,0);
 const owners=["Nick","Other owner"];
 const firstAmount=split?.first??Math.floor(first.target/2);
 const secondAmount=split?.second??first.target-firstAmount;
 const range=paydays.filter(p=>p.date>=first.date&&(annual?p.date.startsWith(year):scope==="future"||p.date<=(scope==="once"?first.date:last)));
 const locked=f.payLedger.some(p=>p.date.startsWith(year)&&(p.withheld||p.covered||p.checks.some(c=>!owners.includes(c.owner??""))||p.posted&&p.due));
 const x=a??fmt(annual?firstTarget:firstAmount),y=b??fmt(annual?secondTarget:secondAmount);
 const entered=[cents(x),cents(y)];
 const remaining=owners.map((o,i)=>Math.max(0,entered[i]-paid(o)));
 const included=range.map(r=>r.date);
 const previous=f.payLedger.some(p=>p.date.startsWith(year)&&p.date<first.date&&!p.posted&&!p.deferred);
 const conflicting=[...book.base.changes,...scenario?.changes??[]].some(c=>c.amount!==undefined&&included.includes(c.id.slice(7))&&c.id.startsWith("payday:"));
 const excludedDates=!annual&&f.payLedger.some(p=>p.date>=first.date&&(scope==="future"||p.date<=(scope==="once"?first.date:last))&&!included.includes(p.date));
 const blocked=excludedDates||annual&&(locked||previous||f.unmatchedDraws.length>0||year+"-12-31">f.end);
 const valid=amountOK(x)&&amountOK(y)&&cents(x)+cents(y)<=1e11&&range.length>0&&!blocked&&!conflicting;
 const submit=()=>{
  if(!valid)return;
  const payments:PaySplit[]=annual?splitTargets(included,remaining[0],remaining[1]).map(s=>({...s,firstAnnual:cents(x),secondAnnual:cents(y)})):
    [{from:first.date,to:scope==="once"?first.date:scope==="range"?last:undefined,first:cents(x),second:cents(y)}];
  review({paySplits:[...active.paySplits??[],...payments]});
 };
 return <div className="jp-edit">
  <small>{f.operatingBudget.payFrequency==="Semimonthly"?"1st and 15th":f.operatingBudget.payFrequency??"Weekly"} · First approved payday {f.operatingBudget.payday}. Changes apply to future, unpaid checks only.</small>
  <div className="jp-fields">
   <label>First payday<select value={first.date} onChange={e=>{pick(e.target.value);end(e.target.value);setA(undefined);setB(undefined);tell("")}}>{paydays.map(p=><option key={p.date}>{p.date}</option>)}</select></label>
   <label>Amount type<select value={annual?"year":"pay"} onChange={e=>{target(e.target.value==="year");setA(undefined);setB(undefined)}}><option value="pay">Each payday</option><option value="year">Annual targets · {year}</option></select></label>
   {!annual&&<ScopeChoice value={scope} select={select}/>}
   {!annual&&scope==="range"&&<label>Through<select value={last} onChange={e=>end(e.target.value)}>{paydays.filter(p=>p.date>=first.date).map(p=><option key={p.date}>{p.date}</option>)}</select></label>}
  </div>
  <div className="jp-fields"><Value name="Nick ($)" value={x} set={setA}/><Value name="Other owner ($)" value={y} set={setB}/></div>
  <dl className="jp-grid">{owners.map((owner,i)=><div className="jp-stat" key={owner}>
   <dt>{owner} · {year} matched</dt><dd>{money(paid(owner))}</dd>
   <dt>Remaining target</dt><dd>{money(annual&&valid?remaining[i]:Math.max(0,(i?secondTarget:firstTarget)-paid(owner)))}</dd>
  </div>)}</dl>
  <small>Employer taxes stay separate · {money(f.operatingBudget.monthly.find(m=>m.kind==="Payroll tax")?.amount??0)} monthly source allowance. Scheduled draws never issue a payment.</small>
  {excludedDates&&<p role="alert">Choose a shorter range to leave issued, deferred or covered payments untouched.</p>}
  {!excludedDates&&blocked&&<p role="alert">Start on the first unpaid date of a complete year and check unmatched or partially covered checks before spreading targets.</p>}
  {conflicting&&<p role="alert">An individual combined pay override takes precedence. Reset it under Plans before changing this range.</p>}
  {valid&&<p>{range.length} paydays · {annual?money(Math.round((remaining[0]+remaining[1])/range.length))+" average combined catch-up":money(cents(x)+cents(y))+" combined per payday"}</p>}
  <button className="jp-submit" disabled={!valid} onClick={submit}>Preview owner pay</button>
  <small role="status">{show}</small>
 </div>;
}

function expenseSeries(ctx:PlannerProps){
 const {book,d,f,scenario}=ctx;
 const lines:Series[]=[];
 const rows:Move[]=[
   ...book.base.entries.map(e=>({...e,source:"Operating plan",committed:!!e.job&&!e.estimated})),
   ...scenario?.entries.map(e=>({...e,source:"What-if"}))??[],
   ...d.moves.filter(m=>m.source==="Registry"||m.source==="QuickBooks schedule")];
 for(const row of rows){
  if(row.amount>=0||!row.date||row.issuedOn||row.source==="Issued payment")continue;
  const dates=recurring(row,f.start,f.end).map(m=>m.date).filter(v=>v>=f.start&&v<=f.end);
  if(!dates.length)continue;
  const entry=book.base.entries.find(e=>e.id===row.id)??scenario?.entries.find(e=>e.id===row.id);
  lines.push({id:row.id,label:row.label,amount:-row.amount,kind:row.kind,job:row.job,included:row.included,
    dates,repeat:row.repeat??"Once",end:row.end,locked:protectedMove(row),shares:entry?.shares});
 }
 const start=f.operatingBudget?.start??f.start;
 const dates:string[]=[];
 for(let date=start>f.start?start:f.start;date<=f.end;date=month(startMonth(date),1))dates.push(date);
 const pools=f.operatingBudget?.monthly??(book.rules.burn===null&&d.overhead?.length?d.overhead:[{kind:"Overhead",amount:book.rules.burn??d.burn}]);
 if(dates.length)for(const pool of pools)if(pool.kind!=="Owner pay"){
   lines.push({id:"pool:"+pool.kind,label:costName(pool.kind),kind:pool.kind,amount:pool.amount,job:0,dates,repeat:"Monthly",pool:true});
 }
 return lines;
}

function SeriesRow({s,ctx,done}:{s:Series;ctx:PlannerProps;done:()=>void}){
 const {f,book,scenario}=ctx;
 const source=(date:string)=>expenseAmount(s.id,date,book.base,scenario)??s.amount;
 const through=day(month(f.start,12),-1);
 const annual=s.dates.filter(d=>d<=through).reduce((n,d)=>n+source(d),0);
 const next=s.dates.find(d=>source(d)>0);
 const events=f.events.filter(m=>template(m)===s.id);
 const actual=events.find(m=>m.date>=f.start);
 const [open,edit]=useState(false);
 const current=source(s.dates[0]);
 return <details open={open} onToggle={e=>edit(e.currentTarget.open)}>
  <summary><span className="jp-line"><span>{s.label}<small>{s.pool?"Monthly allowance":term(s.repeat)} · {s.pool?s.dates[0].slice(0,7):actual?"Next "+actual.date:next?"Check matches":"Paused"}</small></span>
   <strong>{current?money(current):"Paused"}</strong></span></summary>
  {open&&<>
   <div className="jp-line"><span>Scheduled over 12 months</span><strong>{money(annual)}</strong></div>
   <div className="jp-line"><span>Monthly equivalent</span><strong>{money(Math.round(annual/12))}</strong></div>
   <small>Source schedule before matching and individual edits. {s.included&&"Included in the budget."}</small>
   <SeriesEdit ctx={ctx} s={s} done={()=>{edit(false);done()}}/>
  </>}
 </details>;
}

export function ExpensePlanner(ctx:PlannerProps){
 const [adding,add]=useState(false);
 const [query,filter]=useState("");
 const [message,say]=useState("");
 const [owners,showOwners]=useState(false);
 const lines=expenseSeries(ctx).filter(s=>(s.label+" "+costName(s.kind)).toLowerCase().includes(query.trim().toLowerCase()));
 const done=()=>{say("Draft updated. Save the plan to keep it.");add(false)};
 return <section className="jp" aria-label="Expenses and owner pay">
   <div className="jp-line"><h3>Expenses and owner pay</h3>{!adding&&<button className="jp-submit" onClick={()=>{say("");add(true)}}>Add expense</button>}</div>
   {message&&<small role="status">{message}</small>}
   {adding?<NewCost ctx={ctx} done={done} cancel={()=>add(false)}/>:<>
    <details open={owners} onToggle={e=>showOwners(e.currentTarget.open)}><summary>Owner pay by person</summary>{owners&&<OwnerPay ctx={ctx}/>}</details>
    <label>Find a payment<input type="search" value={query} onChange={e=>filter(e.target.value)} placeholder="Vendor, insurance or category"/></label>
    {(["Individual payments","Monthly allowances"] as const).map((name,i)=>{
      const list=lines.filter(s=>!!s.pool===!!i);
      return <div key={name} className="jp-group">
       <h4>{name} · {list.length}</h4>
       {i===1&&<small>Use “Add expense” to split a named bill out of an allowance. Amounts still covered by the allowance do not add to cash out.</small>}
       {!list.length&&<small>{query?"No matching payments.":"No scheduled items yet."}</small>}
       {list.map(s=><SeriesRow key={s.id} s={s} ctx={ctx} done={done}/>)}
      </div>;
    })}
   </>}
 </section>;
}
