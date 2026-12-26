"use client";
import {useEffect,useRef,useState} from "react";
import {costName,budgetTotal,budgetKinds,monthlyBudget,payInYear,twiceMonthlyPay,validPayday,type OperatingBudget} from "./cost-rules.ts";
import {cents,money,month,type Forecast,type Snapshot} from "./model.ts";

const monthLabel=(key:string)=>new Date(key+"-01T12:00Z").toLocaleDateString("en-US",{month:"long",year:"numeric",timeZone:"UTC"});
const format=(n:number)=>String(n/100);
function PayPreview({b}:{b:OperatingBudget}){
 if(!b.payday||!validPayday(b)||b.payFrequency!=="Semimonthly")return null;
 const year=b.payday.slice(0,4);
 const {rows,total}=payInYear(b,year);
 if(!rows.length)return null;
 return <div aria-live="polite">
   <div className="cp-line"><span>{year} · {rows.length} planned paydays</span><b>{money(total)}</b></div>
   <small>Both owners combined. About {money(Math.round(total/(rows.length*2)))} each per payday before edits. Check weekends and holidays.</small>
   {total<b.annual&&<p className="cp-bad">{money(b.annual-total)} falls after Dec 31. Choose the calendar year to reach the full target by year end.</p>}
 </div>
}
function OwnerLedger({f,b}:{f:Forecast;b:OperatingBudget}){
 const years=[...new Set(f.payLedger.map(r=>r.date.slice(0,4)))];
 const [chosen,choose]=useState("");
 const year=years.includes(chosen)?chosen:years.find(y=>y>=f.start.slice(0,4))??years[0];
 const rows=f.payLedger.filter(r=>r.date.startsWith(year));
 const posted=rows.reduce((n,r)=>n+r.posted,0);
 const planned=rows.reduce((n,r)=>n+r.planned,0);
 const due=rows.reduce((n,r)=>n+(!r.deferred&&r.effective.startsWith(year)&&r.effective<=f.end?r.due+r.covered:0),0);
 const held=f.payLedger.reduce((n,r)=>n+(r.withheld?r.due:0),0);
 const byOwner=new Map<string,number>();
 for(const r of rows)for(const check of r.checks){
    const key=check.owner||"Owner unknown";
    byOwner.set(key,(byOwner.get(key)??0)+check.amount);
 }
 return <>
  {held>0&&<p className="cp-bad">{money(held)} set aside for past pay dates. Check the bank before paying anyone again.</p>}
  <details className="cp-detail"><summary>Check each owner payment</summary>
   {years.length>0&&<>
    <label>Scheduled year<select value={year} onChange={e=>choose(e.target.value)}>{years.map(y=><option key={y}>{y}</option>)}</select></label>
    <div className="cp-line"><span>Original schedule for dates shown</span><b>{money(planned)}</b></div>
    <div className="cp-line"><span>Matched in QuickBooks</span><b>{money(posted)}</b></div>
    {[...byOwner].map(([name,value])=><div key={name} className="cp-line"><span>{name}</span><b>{money(value)}</b></div>)}
    <div className="cp-line"><span>Still in this year's plan, including holds</span><b>{money(due)}</b></div>
    {planned>posted+due&&<p className="cp-bad">{money(planned-posted-due)} below the original schedule. Review reduced or moved checks.</p>}
    {planned<posted+due&&<p className="cp-bad">{money(posted+due-planned)} above the original schedule.</p>}
    <small>Grouped by original payday. Check labels come from equity accounts. Posted does not prove bank clearance. Forecast changes never send money.</small>
    {rows.map(r=><details key={r.date} className="cp-detail">
      <summary>{r.date} · {r.withheld?"Check bank":r.deferred?"Excluded":r.due?"Planned for "+r.effective:r.covered?"Scheduled separately":"Matched"} · {money(r.due)} left</summary>
      <p>Planned {money(r.planned)} combined{r.planned!==r.target?", changed to "+money(r.target):""}. {r.covered>0?money(r.covered)+" scheduled separately. ":""}{b.payYear==="Calendar"&&r.target%2===0?money(r.target/2)+" per owner before posted checks.":""}</p>
      {r.checks.map((x,i)=><p key={x.id??i}>{x.date} · {x.owner||"Owner unknown"} · {money(x.amount)} posted</p>)}
      {r.withheld&&<p>Verify with the bank. If postponed, move this payment in Calendar. Skip sending another check until confirmed.</p>}
    </details>)}
   </>}
   {f.unmatchedDraws.length>0&&<><h3>Other owner withdrawals</h3><small>These stay separate from scheduled pay. Check for a payment on a different date or for a different amount.</small>
   {f.unmatchedDraws.map((x,i)=><p key={x.id??i}>{x.date} · {x.owner||"Owner unknown"} · {money(x.amount)}</p>)}</>}
  </details>
 </>
}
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
 const [payYear,setYear]=useState<NonNullable<OperatingBudget["payYear"]>>(initial?.payYear??"Rolling");
 const proposed={...initial,payYear,payFrequency,start:start+"-01",advertising:ads,payday,annual:cents(amounts[0]),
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
   {(step===1||step===3)&&payFrequency==="Semimonthly"&&<>
      <label>When should both owners reach the yearly target?
       <select value={payYear} onChange={e=>setYear(e.target.value as typeof payYear)}>
        <option value="Rolling">Over 24 paydays</option>
        <option value="Calendar">By December 31</option>
       </select>
      </label>
      {valid&&<PayPreview b={proposed}/>}
      {initial&&payday<today&&(proposed.annual!==initial.annual||payYear!==(initial.payYear??"Rolling"))&&<p className="cp-bad">This changes past targets too. Check for unmatched payments before saving.</p>}
   </>}
   <div className="cp-actions">
    {!initial && step>0&&<button type="button" onClick={()=>go(step-1)}>Back</button>}
    <button className="cp-primary" type="submit" disabled={!valid||((!!initial||step===titles.length-1)&&!ready)}>{initial||step===titles.length-1?"Apply budget":"Next"}</button>
    <button type="button" onClick={close}>Cancel</button>
   </div>
   <small>Forecast only. {initial?"Choose another item to edit more.":(step+1)+" of "+titles.length+" · Use zero for unused categories."}</small>
 </form>
}

export function Budget({d,f,budget,update,override,scenario}:{d:Snapshot;f:Forecast;budget?:OperatingBudget;update:(b:OperatingBudget)=>void;override:boolean;scenario:boolean}){
 const [editing,set]=useState(false);
 const [through,changeThrough]=useState(budget?.noStaffThrough??"");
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
   {budget?<><div className="cp-line"><span>Monthly average · from {monthLabel(budget.start.slice(0,7))}</span><b>{money(budgetTotal(budget))}</b></div>
     <small>{budget.payFrequency==="Semimonthly"?"Owner pay on the 1st and 15th":(budget.payFrequency??"Weekly")+" owner pay"} starts {budget.payday}. Paid ads start {budget.advertising}. Both are estimates. Extra costs with their own start dates appear in Calendar.</small>
     {override&&<p className="cp-bad">The forecast uses the total you entered in Plans instead of these amounts.</p>}</>:<p>No monthly plan saved. The forecast uses past spending and scheduled payments.</p>}
   {budget&&!override&&budget.payFrequency==="Semimonthly"&&<><PayPreview b={budget}/><OwnerLedger f={f} b={budget}/></>}
   {!scenario&&!editing&&<button onClick={()=>set(true)}>{budget?"Edit monthly plan":"Set monthly plan"}</button>}
   {editing&&<BudgetEditor initial={budget} today={d.today} close={()=>set(false)} done={b=>{update(b);set(false)}}/>}
   {budget&&!scenario&&!override&&!editing&&<details className="cp-detail"><summary>Employee payroll and benefits{budget.noStaffThrough?" · review "+budget.noStaffThrough:""}</summary>
    <p>If there are no employees, set a date to check again. Owner pay, taxes and existing costs stay in the forecast.</p>
    <label>No employees through<input type="date" min={d.today} max="2100-12-31" value={through} onChange={e=>changeThrough(e.target.value)}/></label>
    <div className="cp-actions">
     <button disabled={!through||through<d.today||through>"2100-12-31"||through===budget.noStaffThrough} onClick={()=>update({...budget,noStaffThrough:through})}>Confirm no employees</button>
     {budget.noStaffThrough&&<button onClick={()=>{changeThrough("");update({...budget,noStaffThrough:undefined})}}>Resume payroll checks</button>}
    </div>
   </details>}
   <div className="cp-line"><label htmlFor="cp-spend-month">Show costs for</label><select id="cp-spend-month" value={selected} onChange={e=>select(e.target.value)}>{months.map(m=><option key={m} value={m}>{monthLabel(m)}</option>)}</select></div>
   <div className="cp-line"><span>Business costs on the books{today===selected?" to date":""}</span><b>{expenses===undefined?"Unavailable":money(expenses)}</b></div>
   <small>QuickBooks counts costs when we owe them, even if we pay later. Paying back the amount we borrowed is separate. {d.actualSync?"Report checked "+new Date(d.actualSync).toLocaleDateString("en-US",{timeZone:"America/Boise"})+" MT.":""}</small>
   {budget&&!active&&<p>This month predates the plan. The amounts below are for comparison only.</p>}
   {budget&&<details className="cp-detail"><summary>Owner pay and savings</summary>
    <p>{money(budget.annual)} combined annual owner pay target. Employer payroll taxes are a separate estimate. Regular wages in QuickBooks stay separate unless the account identifies owner pay.</p>
    <p>Three months at this budget is {money(3*budgetTotal(budget))}. Four months is {money(4*budgetTotal(budget))}. Use Plans to change our savings goal.</p>
   </details>}
   {kinds.map(kind=>{
      const planned=amounts.find(m=>m.kind===kind)?.amount;
      const lines=history?.lines.filter(l=>l.kind===kind)??[];
      const actual=history&&kind!=="Debt service"&&kind!=="Owner pay"?lines.reduce((n,l)=>n+l.amount,0):undefined;
      const gap=actual===undefined||planned===undefined||!active?null:planned-actual;
      return <details key={kind} className="cp-detail"><summary><span className="cp-line"><span>{costName(kind)}
       <small>{planned===undefined?"Unbudgeted":"Plan "+money(planned)} · {actual===undefined?"No matching cost total":"Actual "+money(actual)}</small>
       </span>{gap!==null&&<b className={gap<0?"cp-bad":""}>{money(Math.abs(gap))} {gap===0?"on plan":gap<0?"over":today===selected?"left":"under"}</b>}</span></summary>
       {lines.map((l,i)=><div className="cp-line" key={i}><span>{l.name}</span><b>{money(l.amount)}</b></div>)}
       {kind==="Owner pay"&&<p>Owner draws may be recorded outside business expenses. Check the owner payment list above before comparing pay.</p>}
       {!lines.length&&kind!=="Owner pay"&&<p>{kind==="Debt service"?"Check payments against the loan schedule.":history?"No costs identified in this category. Check other accounts for miscoded expenses.":"No report available for this month."}</p>}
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
