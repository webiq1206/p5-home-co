"use client";
import {useEffect,useRef,useState} from "react";
import {costName,budgetTotal,budgetKinds,monthlyBudget,twiceMonthlyPay,validPayday,type OperatingBudget} from "./cost-rules.ts";
import {cents,money,month,type Snapshot} from "./model.ts";

const monthLabel=(key:string)=>new Date(key+"-01T12:00Z").toLocaleDateString("en-US",{month:"long",year:"numeric",timeZone:"UTC"});
const format=(n:number)=>String(n/100);
function BudgetEditor({initial,today,done,close}:{initial?:OperatingBudget;today:string;done:(b:OperatingBudget)=>void;close:()=>void}){
 const form=useRef<HTMLFormElement>(null);
 const [step,go]=useState(initial?3:0);
 const titles=["Start month","First payday","Paid ads start","Yearly pay for both owners together",...budgetKinds.slice(1).map(k=>costName(k)+" per month")];
 useEffect(()=>{
    form.current?.scrollIntoView({block:"start"});
    form.current?.querySelector("input")?.focus({preventScroll:true});
 },[step]);
 const [start,setStart]=useState(initial?.start.slice(0,7)??month(today,1).slice(0,7));
 const [payday,setPayday]=useState(initial?.payday??"");
 const [ads,setAds]=useState(initial?.advertising??"");
 const [amounts,change]=useState(initial?[format(initial.annual),...initial.monthly.map(v=>format(v.amount))]:budgetKinds.map(()=>"0"));
 const valid=amounts.every(n=>/^\d+(\.\d{1,2})?$/.test(n)&&cents(n)<=100_000_000_000);
 const [payFrequency,setFrequency]=useState<NonNullable<OperatingBudget["payFrequency"]>>(initial ? initial.payFrequency??"Weekly" : "Monthly");
 const proposed={annualFuel:initial?.annualFuel,payFrequency,start:start+"-01",advertising:ads,payday,annual:cents(amounts[0]),
   monthly:budgetKinds.slice(1).map((kind,i)=>({kind,amount:cents(amounts[i+1])}))};
 const ready=valid && validPayday(proposed) && /^20\d\d-(0[1-9]|1[0-2])$/.test(start)&&payday>=proposed.start&&ads>=proposed.start;
 const field=step-3;
 return <form className="cp-budget-edit" ref={form} onSubmit={e=>{
    e.preventDefault();
    if(!initial && step<titles.length-1){go(step+1);return}
    if(ready)done(proposed);
 }}>
   <label>Budget item<select value={step} onChange={e=>go(Number(e.target.value))}>{titles.map((name,i)=><option key={name} value={i}>{name}</option>)}</select></label>
   {step===1&&<label>Owner pay schedule<select value={payFrequency} onChange={e=>setFrequency(e.target.value as typeof payFrequency)}><option>Monthly</option><option value="Semimonthly">1st and 15th</option><option>Weekly</option></select></label>}
   <label key={step}>{titles[step]}{field>=0?" ($)":""}
    {step===0?<input type="month" required min="2000-01" max="2099-12" value={start} onChange={e=>setStart(e.target.value)}/>:
     step===1?<input type="date" required min={proposed.start} max="2100-12-31" value={payday} onChange={e=>setPayday(e.target.value)}/>:
     step===2?<input type="date" required min={proposed.start} max="2100-12-31" value={ads} onChange={e=>setAds(e.target.value)}/>:
     <input required inputMode="decimal" value={amounts[field]} onFocus={e=>e.target.select()} onChange={e=>change(amounts.map((v,j)=>j===field?e.target.value.replace(/[$,]/g,""):v))}/>}
   </label>
   <small aria-live="polite">{!valid?"Check amounts. Use up to two decimals.":!validPayday(proposed)?"Choose the 1st or 15th for the first payday.":!ready?"Check the start month, first payday and paid ads date.":"Monthly average "+money(budgetTotal(proposed))}</small>
   {step===1&&payFrequency==="Semimonthly"&&<small>24 payments a year. Check weekend and holiday dates against the bank schedule.</small>}
   <div className="cp-actions">
    {!initial && step>0&&<button type="button" onClick={()=>go(step-1)}>Back</button>}
    <button className="cp-primary" type="submit" disabled={!valid||((!!initial||step===titles.length-1)&&!ready)}>{initial||step===titles.length-1?"Apply budget":"Next"}</button>
    <button type="button" onClick={close}>Cancel</button>
   </div>
   <small>Forecast only. {initial?"Choose another item to edit more.":(step+1)+" of "+titles.length+" · Use zero for unused categories."}</small>
 </form>
}

export function Budget({d,budget,update,override,scenario}:{d:Snapshot;budget?:OperatingBudget;update:(b:OperatingBudget)=>void;override:boolean;scenario:boolean}){
 const [editing,set]=useState(false);
 const today=d.today.slice(0,7),[selected,select]=useState(today);
 const history=d.actualMonths?.find(h=>h.month===selected);
 const amounts=budget?monthlyBudget(budget,selected).map(a=>a.kind==="Owner pay"&&budget.payFrequency==="Semimonthly"?
    {...a,amount:twiceMonthlyPay(budget,selected).reduce((n,v)=>n+v.amount,0)}:a):[];
 const kinds=[...new Set([...amounts.map(a=>a.kind),...(history?.lines??[]).map(l=>l.kind)])];
 const jobs=(d.costsPosted??[]).filter(l=>l.date.startsWith(selected));
 const jobIds=[...new Set(jobs.map(j=>j.job))];
 const months=Array.from({length:13},(_,i)=>month(today+"-01",-i).slice(0,7));
 const active=!!budget && budget.start.slice(0,7)<=selected;
 const expenses=history?.lines.reduce((n,l)=>n+l.amount,0);
 return <section className="cp-panel cp-expenses">
   <h2>Budget and spending so far</h2>
   {budget?<><div className="cp-line"><span>Base costs per month · from {monthLabel(budget.start.slice(0,7))}</span><b>{money(budgetTotal(budget))}</b></div>
     <small>{budget.payFrequency==="Semimonthly"?"Owner pay on the 1st and 15th":(budget.payFrequency??"Weekly")+" owner pay"} starts {budget.payday}. Paid ads start {budget.advertising}. Both are estimates. Extra costs with their own start dates appear in Calendar.</small>
     {override&&<p className="cp-bad">The forecast uses the total you entered in Plans instead of these amounts.</p>}</>:<p>No monthly plan saved. The forecast uses past spending and scheduled payments.</p>}
   {!scenario&&!editing&&<button onClick={()=>set(true)}>{budget?"Edit monthly plan":"Set monthly plan"}</button>}
   {editing&&<BudgetEditor initial={budget} today={d.today} close={()=>set(false)} done={b=>{update(b);set(false)}}/>}
   <div className="cp-line"><label htmlFor="cp-spend-month">Show costs for</label><select id="cp-spend-month" value={selected} onChange={e=>select(e.target.value)}>{months.map(m=><option key={m} value={m}>{monthLabel(m)}</option>)}</select></div>
   <div className="cp-line"><span>Business costs on the books{today===selected?" to date":""}</span><b>{expenses===undefined?"Unavailable":money(expenses)}</b></div>
   <small>QuickBooks counts costs when we owe them, even if we pay later. Paying back the amount we borrowed is separate. {d.actualSync?"Report checked "+new Date(d.actualSync).toLocaleDateString("en-US",{timeZone:"America/Boise"})+" MT.":""}</small>
   {budget&&!active&&<p>This month predates the plan. The amounts below are for comparison only.</p>}
   {budget&&<details className="cp-detail"><summary>Owner pay and savings</summary>
    <p>{money(budget.annual)} combined annual owner pay, about {money(Math.round(budget.annual/(budget.payFrequency==="Monthly"?12:budget.payFrequency==="Semimonthly"?24:52)))} per payday. Employer payroll taxes are a separate estimate. Regular wages in QuickBooks stay separate unless the account identifies owner pay.</p>
    <p>Three months at this budget is {money(3*budgetTotal(budget))}. Four months is {money(4*budgetTotal(budget))}. Use Plans to change our savings goal.</p>
   </details>}
   {kinds.map(kind=>{
      const planned=amounts.find(m=>m.kind===kind)?.amount;
      const lines=history?.lines.filter(l=>l.kind===kind)??[];
      const actual=history&&kind!=="Debt service"?lines.reduce((n,l)=>n+l.amount,0):undefined;
      const gap=actual===undefined||planned===undefined||!active?null:planned-actual;
      return <details key={kind} className="cp-detail"><summary><span className="cp-line"><span>{costName(kind)}
       <small>{planned===undefined?"Unbudgeted":"Plan "+money(planned)} · {actual===undefined?"No matching cost total":"Actual "+money(actual)}</small>
       </span>{gap!==null&&<b className={gap<0?"cp-bad":""}>{money(Math.abs(gap))} {gap===0?"on plan":gap<0?"over":today===selected?"left":"under"}</b>}</span></summary>
       {lines.map((l,i)=><div className="cp-line" key={i}><span>{l.name}</span><b>{money(l.amount)}</b></div>)}
       {!lines.length&&<p>{kind==="Debt service"?"Check payments against the loan schedule.":history?"No costs identified in this category. Check other accounts for miscoded expenses.":"No report available for this month."}</p>}
      </details>
   })}
   <details className="cp-detail"><summary><span className="cp-line"><span>Recorded costs on open jobs</span><b>{jobs.length?money(jobs.reduce((n,l)=>n+l.amount,0)):"No entries"}</b></span></summary>
     <p>Project costs recorded during the month, including unpaid bills. These may overlap the profit and loss accounts. They never reduce opening cash a second time.</p>
     {jobIds.map(id=>{
       const lines=jobs.filter(r=>r.job===id);
       return <details className="cp-detail" key={id}><summary>{d.jobs.find(j=>j.id===id)?.name} · {money(lines.reduce((n,l)=>n+l.amount,0))}</summary>
        {lines.map((l,i)=><div className="cp-line" key={i}><span>{l.name}<small>{l.date} · {money(l.paid)} covered</small></span><b>{money(l.amount)}</b></div>)}
        <a href={"/admin/finance/projects/"+id+"?tab=lines"}>Compare job budget lines</a>
       </details>
     })}
   </details>
 </section>
}
