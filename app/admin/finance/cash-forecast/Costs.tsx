"use client";
import {useEffect,useRef,useState} from "react";
import {day,month,money,sum,operatingJob,type Forecast,type Move,type Snapshot} from "./model.ts";
import {Budget} from "./Budget.tsx";
import {costName,type OperatingBudget} from "./cost-rules.ts";

const keyCosts=["Payroll","Payroll tax","Benefits","Owner pay","Advertising","Subscription","Insurance"];
export function gaps(d:Snapshot,base:Forecast){
 const missing=keyCosts.filter(k=>!base.events.some(m=>m.kind===k && m.amount<0 && !["Allowance","Reserve hold"].includes(m.source)));
 const jobs=d.jobs.filter(j=>operatingJob(j)&&j.gross===null);
 const checks:string[]=[];
 if(missing.length)checks.push("Confirm dates and amounts for "+missing.map(costName).join(", ")+". Historical averages may be included.");
 if(jobs.length)checks.push(jobs.length+" active "+(jobs.length===1?"job needs":"jobs need")+" a complete cost budget. Cash includes known amounts only.");
 if(d.jobs.some(j=>!operatingJob(j)&&j.remaining>0))checks.push("Proposed job budgets stay outside cash until work starts or the job is confirmed.");
 if(!base.events.some(m=>m.kind==="Payroll" && m.amount<0 && m.source==="Operating plan" && m.repeat!=="Once"))
    checks.push("Payroll runs are unverified. Check paydays, employer costs and any labor already in job budgets.");
 return checks;
}
function Part({name,amount,total}:{name:string;amount:number;total:number}){
 return <div className="cp-part"><div className="cp-line"><span>{name}</span><b>{money(amount)}</b></div>
 <div aria-hidden="true"><i style={{width:(total?amount*100/total:0)+"%"}}/></div></div>
}
export function Costs({d,f,items,add,possible,review,override,scenario,budget,update}:{
 d:Snapshot; f:Forecast; items:(m:Move[])=>React.ReactNode;add:(kind:string,job?:number)=>void;
 budget?:OperatingBudget;update:(b:OperatingBudget)=>void;possible:number;review:()=>void;override:boolean;scenario:boolean;
}){
 const heading=useRef<HTMLHeadingElement>(null);
 useEffect(()=>{heading.current?.focus({preventScroll:true});heading.current?.scrollIntoView({block:"start"})},[]);
 const [range,set]=useState("30");
 const through=range==="month"?day(month(f.start.slice(0,7)+"-01",1),-1):range==="year"?day(month(f.start,12),-1):range==="all"?f.end:day(f.start,+range-1);
 const out=f.events.filter(m=>m.amount<0 && m.date<=through),company=out.filter(m=>!m.job),jobs=out.filter(m=>m.job);
 const total=-sum(out);
 const groups=[...new Set([...keyCosts,...company.map(m=>m.kind)])];
 const held=f.pending.filter(m=>m.amount<0);
 const missing=d.jobs.filter(j=>operatingJob(j)&&j.gross===null);
 const schedule=(kind:string,job=0)=><button onClick={()=>add(kind,job)}>{scenario?"Test":"Add"} {job?"job cost":costName(kind).toLowerCase()}</button>;
 const jobList=[...d.jobs].sort((a,b)=>sum(jobs.filter(m=>m.job===a.id))-sum(jobs.filter(m=>m.job===b.id)));
 const known=new Set(jobList.map(j=>j.id)),unassigned=jobs.filter(m=>!known.has(m.job));
 return <>
  <section className="cp-panel cp-expenses">
   <div className="cp-line"><h2 ref={heading} tabIndex={-1}>Money going out</h2><select aria-label="Cost period" value={range} onChange={e=>set(e.target.value)}>
    <option value="30">Next 30 days</option><option value="month">Rest of month</option><option value="90">Next 90 days</option>
    <option value="year">Next 12 months</option><option value="all">All 24 months</option></select></div>
   <small>Through {new Date(through+"T12:00Z").toLocaleDateString("en-US",{month:"long",day:"numeric",year:"numeric",timeZone:"UTC"})}</small>
   <strong className="cp-total">{money(total)}</strong>
   <Part name="Company expenses" amount={-sum(company)} total={total}/><Part name="Job costs" amount={-sum(jobs)} total={total}/>
   <small>Includes {money(-sum(out.filter(m=>m.estimated)))} in estimates. Missing amounts stay outside the total.</small>
   {missing.length>0&&<p className="cp-bad">{missing.length} {missing.length===1?"job has":"jobs have"} an incomplete budget.</p>}
   {held.length>0&&<details className="cp-detail"><summary>Excluded costs to review ({held.length})</summary>{items(held)}</details>}
   {!!possible&&<button onClick={review}>Check {possible} possible recurring {possible===1?"cost":"costs"} in Plans</button>}
  </section>
  <Budget d={d} budget={budget} update={update} scenario={scenario} override={override}/>
  <section className="cp-panel cp-expenses"><h2>Company expenses</h2>
   <p>{override?"Your monthly override replaces category averages. Included costs draw from that total.":budget?"The monthly plan covers each category. Scheduled costs use the allowance first. Additional spending stays separate.":"Averages use full months in QuickBooks. Included payments reduce only their category’s allowance."}</p>
   {groups.map(kind=>{
    const rows=company.filter(m=>m.kind===kind);
    const later=f.events.some(m=>m.amount<0&&!m.job&&m.kind===kind&&m.date>through);
    const estimated=rows.length>0 && rows.every(m=>m.source==="Allowance");
    const allowance=!budget && !override && d.overhead?.find(v=>v.kind===kind);
    return <details key={kind} className="cp-detail"><summary><span className="cp-line"><span>{costName(kind)}
      <small>{estimated?"Estimate · check dates":!rows.length?later?"Outside this period":"No schedule":rows.length+" "+(rows.length===1?"item":"items")}</small></span>
      <b>{rows.length?money(-sum(rows)):later?money(0):"Check"}</b></span></summary>
      {allowance&&<p>Monthly allowance {money(allowance.amount)}</p>}
      {kind==="Payroll"&&<p>Check each bank withdrawal. Enter net pay and separate tax or benefit withdrawals, or one combined debit. Avoid duplicating job labor or owner pay.</p>}
      {kind==="Advertising"&&<p>Include agency fees, leads and ad spend. Historical costs can include paused campaigns. Forecast edits leave campaigns unchanged.</p>}
      {kind==="Subscription"&&<p>Check annual renewals and tools paid outside the company account. Count card charges once, on the expected settlement date.</p>}
      {schedule(["Bill","Purchase order","Reimbursement"].includes(kind)?"Other expense":kind)}
      {items(rows)}
    </details>
   })}
   <details className="cp-detail"><summary>Where costs come from</summary>
    <p>QuickBooks schedules {d.recurringSync?"checked "+new Date(d.recurringSync).toLocaleString("en-US",{timeZone:"America/Boise"})+" MT.":"awaiting a successful check."} Template dates estimate when money leaves. Posted bills use the unpaid balance.</p>
    <p>Allowances cover the rest of the month in weekly amounts. A renewal or payday uses its monthly equivalent between payments. Additional costs and what-ifs always add to spending.</p>
    <a href="/admin/finance/registries">Manage recurring expenses</a>
   </details>
  </section>
  <section className="cp-panel cp-expenses"><h2>Job costs</h2>
   <p>Paid costs are history. The forecast adds unpaid bills, open orders, scheduled payments and the remaining work. Select a job to check the amounts.</p>
   {!jobList.length&&<p>No jobs loaded. Check the QuickBooks connection.</p>}
   {jobList.map(j=>{
    const rows=jobs.filter(m=>m.job===j.id);
    const incomplete=j.gross===null;
    return <details className="cp-detail" key={j.id}><summary><span className="cp-line"><span>{j.name}
     <small>{incomplete?"Check budget":j.actual+j.remaining>j.budget?"Over budget":"Budget on file"}{!j.signed?" · Contract unconfirmed":""}</small></span>
     <b>{!rows.length&&incomplete?"Check":money(-sum(rows))}</b></span></summary>
     <p>To date, {money(j.actual)} recorded and {money(j.paid)} paid. {incomplete?"Remaining cost is unverified.":"Estimated work remaining is "+money(j.remaining)+" across all dates."}</p>
     <div className="cp-actions">{schedule("Contractor",j.id)}<a href={"/admin/finance/projects/"+j.id+"?tab=lines"}>Check budget lines</a></div>
     {[...new Set(rows.map(m=>m.kind))].map(k=><div key={k} className="cp-line"><span>{costName(k)}</span><b>{money(-sum(rows.filter(m=>m.kind===k)))}</b></div>)}
     {items(rows)}
    </details>
   })}
   {!!unassigned.length&&<details><summary>Other project costs · {money(-sum(unassigned))}</summary>{items(unassigned)}</details>}
   <a href="/admin/finance/projects">Review QuickBooks jobs</a>
  </section>
 </>
}
