"use client";
import {useState} from "react";
import {costName,budgetTotal,budgetKinds,monthlyBudget,type OperatingBudget} from "./cost-rules.ts";
import {cents,money,month,type Snapshot} from "./model.ts";

const monthLabel=(key:string)=>new Date(key+"-01T12:00Z").toLocaleDateString("en-US",{month:"long",year:"numeric",timeZone:"UTC"});
const format=(n:number)=>String(n/100);
function BudgetEditor({initial,today,done,close}:{initial?:OperatingBudget;today:string;done:(b:OperatingBudget)=>void;close:()=>void}){
 const [start,setStart]=useState(initial?.start.slice(0,7)??month(today,1).slice(0,7));
 const [payday,setPayday]=useState(initial?.payday??"");
 const [ads,setAds]=useState(initial?.advertising??"");
 const [amounts,change]=useState(initial?[format(initial.annual),...initial.monthly.map(v=>format(v.amount))]:budgetKinds.map(()=>""));
 const valid=amounts.every(n=>/^\d+(\.\d{1,2})?$/.test(n)&&cents(n)<=100_000_000_000);
 const proposed={start:start+"-01",advertising:ads,payday,annual:cents(amounts[0]),
   monthly:budgetKinds.slice(1).map((kind,i)=>({kind,amount:cents(amounts[i+1])}))};
 return <form className="cp-budget-edit" onSubmit={e=>{e.preventDefault();if(valid)done(proposed)}}>
   <p>Forecast only. These estimates replace historical allowances from the start month. Enter zero for any unused category.</p>
   <div className="cp-quick">
    <label>Start month<input type="month" required min="2000-01" max="2100-12" value={start} onChange={e=>setStart(e.target.value)}/></label>
    <label>First weekly payday<input type="date" required min={start+"-01"} max="2100-12-31" value={payday} onChange={e=>setPayday(e.target.value)}/></label>
    <label>Paid ads start<input type="date" required min={start+"-01"} max="2100-12-31" value={ads} onChange={e=>setAds(e.target.value)}/></label>
    {budgetKinds.map((k,i)=><label key={k}>{i===0?"Combined annual owner pay":costName(k)+" per month"} ($)
      <input required inputMode="decimal" value={amounts[i]} onChange={e=>change(amounts.map((v,j)=>j===i?e.target.value.replace(/[$,]/g,""):v))}/></label>)}
   </div>
   <small>{valid?"Monthly average "+money(budgetTotal(proposed)):"Enter an amount for each category, using up to two decimal places."}</small>
   <div className="cp-actions"><button className="cp-primary" type="submit" disabled={!valid}>Apply budget</button><button type="button" onClick={close}>Cancel</button></div>
 </form>
}

export function Budget({d,budget,update,override,scenario}:{d:Snapshot;budget?:OperatingBudget;update:(b:OperatingBudget)=>void;override:boolean;scenario:boolean}){
 const [editing,set]=useState(false);
 const today=d.today.slice(0,7),[selected,select]=useState(today);
 const history=d.actualMonths?.find(h=>h.month===selected);
 const amounts=budget?monthlyBudget(budget):[];
 const kinds=[...new Set([...amounts.map(a=>a.kind),...(history?.lines??[]).map(l=>l.kind)])];
 const jobs=(d.costsPosted??[]).filter(l=>l.date.startsWith(selected));
 const jobIds=[...new Set(jobs.map(j=>j.job))];
 const months=Array.from({length:13},(_,i)=>month(today+"-01",-i).slice(0,7));
 const active=!!budget && budget.start.slice(0,7)<=selected;
 const expenses=history?.lines.reduce((n,l)=>n+l.amount,0);
 return <section className="cp-panel cp-expenses">
   <h2>Budget vs. actual</h2>
   {budget?<><div className="cp-line"><span>Monthly plan · from {monthLabel(budget.start.slice(0,7))}</span><b>{money(budgetTotal(budget))}</b></div>
     <small>Weekly owner pay starts {budget.payday}. Paid ads start {budget.advertising}. Both are estimates. Monthly payroll varies with the number of paydays.</small>
     {override&&<p className="cp-bad">A total spending override in Plans replaces these amounts in the cash forecast.</p>}</>:<p>No monthly plan saved. Cash uses historical allowances and scheduled payments.</p>}
   {!scenario&&!editing&&<button onClick={()=>set(true)}>{budget?"Edit monthly plan":"Set monthly plan"}</button>}
   {editing&&<BudgetEditor initial={budget} today={d.today} close={()=>set(false)} done={b=>{update(b);set(false)}}/>}
   <div className="cp-line"><label htmlFor="cp-spend-month">Actuals for</label><select id="cp-spend-month" value={selected} onChange={e=>select(e.target.value)}>{months.map(m=><option key={m} value={m}>{monthLabel(m)}</option>)}</select></div>
   <div className="cp-line"><span>Recorded operating expenses{today===selected?" to date":""}</span><b>{expenses===undefined?"Unavailable":money(expenses)}</b></div>
   <small>QuickBooks profit and loss, accrual basis. Loan principal is outside this report. Categories use account names. {d.actualSync?"Report checked "+new Date(d.actualSync).toLocaleDateString("en-US",{timeZone:"America/Boise"})+" MT.":""}</small>
   {budget&&!active&&<p>This month predates the plan. The amounts below are for comparison only.</p>}
   {budget&&<details className="cp-detail"><summary>Owner payroll and reserves</summary>
    <p>{money(budget.annual)} combined annual owner pay, about {money(Math.round(budget.annual/52))} per week. Employer payroll taxes are a separate estimate. Regular wages in QuickBooks stay separate unless the account identifies owner pay.</p>
    <p>Three months at this budget is {money(3*budgetTotal(budget))}. Four months is {money(4*budgetTotal(budget))}. Use Plans to change your protected reserve.</p>
   </details>}
   {kinds.map(kind=>{
      const planned=amounts.find(m=>m.kind===kind)?.amount;
      const lines=history?.lines.filter(l=>l.kind===kind)??[];
      const actual=history&&kind!=="Debt service"?lines.reduce((n,l)=>n+l.amount,0):undefined;
      const gap=actual===undefined||planned===undefined||!active?null:planned-actual;
      return <details key={kind} className="cp-detail"><summary><span className="cp-line"><span>{costName(kind)}
       <small>{planned===undefined?"Unbudgeted":"Plan "+money(planned)} · {actual===undefined?"No comparable actual":"Actual "+money(actual)}</small>
       </span>{gap!==null&&<b className={gap<0?"cp-bad":""}>{money(Math.abs(gap))} {gap===0?"on plan":gap<0?"over":today===selected?"left":"under"}</b>}</span></summary>
       {lines.map((l,i)=><div className="cp-line" key={i}><span>{l.name}</span><b>{money(l.amount)}</b></div>)}
       {!lines.length&&<p>{kind==="Debt service"?"Check payments against the loan schedule.":history?"No costs identified in this category. Check other accounts for miscoded expenses.":"No report available for this month."}</p>}
      </details>
   })}
   <details className="cp-detail"><summary><span className="cp-line"><span>Recorded job costs</span><b>{jobs.length?money(jobs.reduce((n,l)=>n+l.amount,0)):"No entries"}</b></span></summary>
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
