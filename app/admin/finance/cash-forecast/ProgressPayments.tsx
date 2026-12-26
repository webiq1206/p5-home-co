"use client";

import {useState, type ReactNode} from "react";
import {day, money, type Forecast, type Move, type Job, type Payer} from "./model.ts";
import {jobCoverage,projectUrl} from "./projects.ts";
import {receiptPayer} from "./receipt-delay.ts";
import {cashAmounts,projectCash} from "./project-cash.ts";
import {forecastAmountBasis} from "./income.ts";
import {stamp} from "./FlowChart.tsx";
import {OfficeDetail} from "./OfficeDetail.tsx";
import "./progress.css";

const uncertain=new Set(["change","garage","house","lender"]);
function breakdown(rows:Move[]){
 let gross=0,direct=0,credit=0,cash=0,conditional=0;
 for(const m of rows){
  const p=m.progress;
  gross+=p?.gross??m.amount;
  direct+=p?.direct??0;
  credit+=p?.credit??0;
  cash+=m.amount;
  if(p && uncertain.has(p.phase))conditional+=m.amount;
 }
 return {gross,direct,credit,cash,conditional,difference:cash-(gross-direct-credit)};
}

function Split({rows}:{rows:Move[]}){
 const {gross,direct,credit,cash,difference}=breakdown(rows);
 if(!direct&&!credit&&!difference)return null;
 return <dl className="pp-split">
  <div><dt>Full payments</dt><dd>{money(gross)}</dd></div>
  {!!direct&&<div><dt>Lender pays vendors</dt><dd>{money(-direct)}</dd></div>}
  {!!credit&&<div><dt>Already paid in advance</dt><dd>{money(-credit)}</dd></div>}
  {!!difference&&<div className="pp-caution"><dt>Difference to check</dt><dd>{money(difference)}</dd></div>}
  <div><dt>Money coming to P5</dt><dd>{money(cash)}</dd></div>
 </dl>;
}

const phases:Record<string,string>={planning:"Planning",garage:"Garage and studio",house:"House",lender:"Lender draws",base:"Original work",invoice:"Invoice",change:"Proposed change",approved:"Approved change"};
function Amounts({rows}:{rows:Move[]}){
 const {incoming,outgoing,net}=cashAmounts(rows);
 return <span className="pp-values">
  <span>Money in<b>{money(incoming)}</b></span>
  <span>Money out<b>{money(outgoing)}</b></span>
  <span>In minus out<b className={net<0?"pp-caution":""}>{money(net)}</b></span>
 </span>;
}

function Billing({job,f,funds}:{job:Job;f:Forecast;funds:Payer[]}){
 const ledger=job.drawLedger;
 const c=jobCoverage(job,f.events);
 const active=f.selected.has(job.id);
 const advance=job.progressBasis==="advance";
 const future=f.events.filter(e=>e.job===job.id&&e.amount>0);
 const pending=f.pending.filter(m=>m.job===job.id);
 const invoices=[...future,...pending].filter(m=>m.kind==="Invoice"&&m.source==="QuickBooks");
 const byStage=(ref:string)=>future.filter(m=>m.progress?.ref===ref||m.id===ref||ledger?.stages.find(s=>s.ref===ref)?.invoices.some(i=>i.id===m.id));
 const check=!!(ledger?.unlinked||c.missingDraws||c.missingInvoices||c.discrepancy||c.uncoveredCosts);
 const delta=ledger?job.contract-ledger.original:0;
 return <details>
  <summary>{check?"Check the full job":"Full job"} · Draws, invoices and costs</summary>
  <small>All forecast dates. Customer prices can include money that goes straight to a trade. Dates can change.</small>
  {!!delta&&<p className="pp-caution">The price changed by {money(delta)} from {money(ledger!.original)}. Confirm the new draw amounts before billing.</p>}
  {!!ledger?.unlinked&&<p className="pp-caution">{money(ledger.unlinked)} needs an invoice or payment linked to the right stage. Only the amount still due is projected.</p>}
  {!active&&<p className="pp-caution">Future work is off. Open invoices, bills and committed costs still count.</p>}
  <dl className="pp-split">
   <div><dt>Original price</dt><dd>{job.contract?money(job.contract):"Check price"}</dd></div>
   <div><dt>Approved changes</dt><dd>{money(job.approved)}</dd></div>
   {!!job.pending&&<div><dt>Waiting for approval</dt><dd>{money(job.pending)}</dd></div>}
   {!!c.discrepancy&&job.contract>0&&!advance&&<div className="pp-caution"><dt>Difference to check after receipts, invoices and unbilled work</dt><dd>{money(c.discrepancy)}</dd></div>}
   <div><dt>Customer money set aside</dt><dd>{money(job.held)}</dd></div>
   <div><dt>Expected from open invoices</dt><dd>{money(c.invoiceCash)}</dd></div>
   <div><dt>Expected from future contract draws</dt><dd>{money(c.toBank)}</dd></div>
   {!!c.direct&&<div><dt>Lender pays trades directly</dt><dd>{money(c.direct)}</dd></div>}
   {!!c.missingInvoices&&<div className="pp-caution"><dt>Invoice balance outside these dates</dt><dd>{money(c.missingInvoices)}</dd></div>}
   {!!c.missingDraws&&<div className="pp-caution"><dt>{advance?"Check remaining planning cap":"Unbilled work outside this forecast"}</dt><dd>{money(c.missingDraws)}</dd></div>}
   <div><dt>Job budget</dt><dd>{job.budget?money(job.budget):"Check budget"}</dd></div>
   <div><dt>Open bills in this forecast</dt><dd>{money(c.openBills)}</dd></div>
   <div><dt>Cost to finish, including commitments</dt><dd>{job.gross===null?"Check budget":money(job.remaining)}</dd></div>
   <div><dt>Already committed</dt><dd>{money(job.committed)}</dd></div>
   {!!c.reservedToday&&<div><dt>Costs with a date to check</dt><dd>{money(c.reservedToday)}</dd></div>}
   {!!c.uncoveredCosts&&<div className="pp-caution"><dt>Check costs missing from this plan</dt><dd>{money(c.uncoveredCosts)}</dd></div>}
  </dl>
  {ledger?.registry?<p>Current milestones. Billed stages show the QuickBooks invoice amount.</p>:ledger&&<p>Draw plan from {stamp(ledger.asOf)}. Original amounts stay here when a draw is split or rescheduled.</p>}
  {ledger?.stages.map(s=>{
   const events=byStage(s.ref);
   const billed=s.invoices.reduce((v,i)=>v+i.face,0);
   const pendingStage=pending.some(m=>m.progress?.ref===s.ref||m.id===s.ref||s.invoices.some(i=>i.id===m.id));
   return <details key={s.ref} className="pp-month">
    <summary>{s.label} · {money(s.gross)}{s.holdback?" · Holdback":""}</summary>
    <small>{phases[s.phase]??s.phase} · {s.date?(ledger.registry?"Project date ":"Original date ")+stamp(s.date):"Check date"} · {s.ref}</small>
    {s.condition&&<p>{s.condition}</p>}
    {s.holdback&&<p className="pp-caution">Check who can release this amount and when. Count it once in the signed price.</p>}
    {s.gross!==s.cash&&<p>{money(s.cash)} was for P5. {money(s.gross-s.cash)} was {advance?"an advance credit":"for direct trade payments"}.</p>}
    {s.invoices.map(i=><p key={i.id}>
      {i.link?<a href={i.link} target="_blank" rel="noreferrer">Invoice #{i.number}</a>:"Invoice #"+i.number}
      {i.on&&" · "+stamp(i.on)} · {money(i.face)} billed · {money(i.face-i.open)} applied · {money(i.open)} open
    </p>)}
    {!billed&&<small>No verified invoice link for this stage.</small>}
    {events.map(m=><p key={m.id}>{money(m.amount)} expected {stamp(m.date)} · {receiptPayer(m,f,funds)?.payer??"Check payer"}</p>)}
    {pendingStage&&<p className="pp-caution">Check the payment date or amount below. This money is outside the cash total.</p>}
    {!events.length&&!pendingStage&&<small>No new cash scheduled. Check applied amounts and any excluded work.</small>}
   </details>;
  })}
  {invoices.filter(m=>!ledger?.stages.some(s=>s.invoices.some(i=>i.id===m.id))).map(m=>
   <p key={m.id}>{m.link?<a href={m.link} target="_blank" rel="noreferrer">{m.label}</a>:m.label} · {money(m.documentBalance??m.amount)} open · {m.date&&m.date>=f.start?stamp(m.date):"Check date"}</p>)}
  <small>Applied amounts can include credits. Check the bank before spending a deposit.</small>
  <details><summary>Prepare a progress invoice</summary>
   <ol>
    <li>Check the signed price, completed work, inspection, release approval and any holdback. Check prior invoices.</li>
    <li>Open the accepted estimate above in QuickBooks. Create the progress invoice there for the earned portion only.</li>
    <li>Refresh QuickBooks here. <a href={projectUrl(job.id,"payments")}>Check the invoice and milestone</a>. Verify the amount still owed and the expected bank date.</li>
   </ol>
   <small>This forecast never sends an invoice or a payment.</small>
  </details>
 </details>;
}

function Terms({job,f,funds}:{job:Job;f:Forecast;funds:Payer[]}){
 const g=job.guide;
 const advance=job.progressBasis==="advance";
 const initial=job.plannedReserve?.start??0;
 const credit=initial-(g?.statements.reduce((n,t)=>n+t[1]+t[2]+t[3],0)??0);
 return <div className="pp-basis">
  {g&&<p>{g.terms}</p>}
  <dl className="pp-split">
    <div><dt>{advance?"Planning cap":"Contract with approved changes"}</dt><dd>{money(job.contract+job.approved)}</dd></div>
    <div><dt>Already collected</dt><dd>{money(job.collected)}</dd></div>
    <div><dt>Invoiced and still owed</dt><dd>{money(job.open)}</dd></div>
    <div><dt>Still to bill on this contract</dt><dd>{money(job.unbilled)}</dd></div>
  </dl>
  <div className="cp-actions">
   {job.estimates?.map(e=><a key={e.url} href={e.url} target="_blank" rel="noreferrer">QuickBooks estimate {e.number&&"#"+e.number} · {e.status} · {money(e.amount)}</a>)}
   <a href={"/admin/finance/projects/"+job.id+"?tab=lines"}>Review budget lines</a>
   <a href={"/admin/finance/projects/"+job.id+"?tab=payments"}>Review invoices and milestones</a>
  </div>
  <dl className="pp-split">
    <div><dt>Costs recorded so far</dt><dd>{money(job.actual)}</dd></div>
    <div><dt>Of that, already paid</dt><dd>{money(job.paid)}</dd></div>
    <div><dt>Of that, still owed</dt><dd>{money(Math.max(0,job.actual-job.paid))}</dd></div>
  </dl>
  <small>Open bills are costs already recorded. The date we expect to pay them is still an estimate. See Income for profit.</small>
  <Billing job={job} f={f} funds={funds}/>
  {advance&&g&&<details>
   <summary>How the advance pays for planning</summary>
   <p>We already received this money. The estimated monthly statements use the advance without adding another deposit.</p>
   <dl className="pp-split">
    <div><dt>Left at the start of the plan</dt><dd>{money(initial)}</dd></div>
    {g.statements.map(([date,cost,fee,pay])=><div key={date}>
     <dt>{stamp(date)}<small>Outside costs {money(cost)} · Fee {money(fee)} · Labor {money(pay)}</small></dt>
     <dd>{money(-cost-fee-pay)}</dd>
    </div>)}
    <div><dt>Planned credit on first build payment</dt><dd>{money(credit)}</dd></div>
   </dl>
   <p>Unused advance in QuickBooks today · {job.advanceBalance===undefined?"Check invoice lines":money(job.advanceBalance)}</p>
   <small>The credit uses the original cost plan. Recheck statements and costs before billing.</small>
  </details>}
  <details><summary>What the job covers for P5 office work</summary>
    <OfficeDetail job={job}/>
    <p>Client payments include our office work. Pay leaves the bank through the company pay schedule.</p>
  </details>
  {g&&<details><summary>What the plan assumes</summary>
    <ul>{g.notes.map(note=><li key={note}>{note}</li>)}</ul>
    {g.agreement&&<a href={"https://drive.google.com/file/d/"+g.agreement+"/view"} target="_blank" rel="noreferrer">Read the agreement</a>}
  </details>}
 </div>;
}

function Schedule({rows,items}:{rows:Move[];items:(rows:Move[])=>ReactNode}){
 const months=new Map<string,Move[]>();
 const segments=new Map<string,Move[]>();
 for(const m of rows){
  const key=m.date.slice(0,7);
  const phase=m.planPhase||m.progress?.phase||"other";
  months.set(key,[...(months.get(key)??[]),m]);
  segments.set(phase,[...(segments.get(phase)??[]),m]);
 }
 return <>
  {segments.size>1&&<div className="pp-phases">{[...segments].map(([key,part])=>
    <div key={key}><b>{phases[key]??"Other items"}</b><Amounts rows={part}/></div>)}</div>}
  {rows.length>0&&<small className="pp-guide">Open a month to move an estimated date. Only payments recorded in QuickBooks count as paid.</small>}
  {[...months].map(([key,part])=><details key={key} className="pp-month">
    <summary><span className="pp-row"><span>{new Date(key+"-01T12:00:00Z").toLocaleDateString("en-US",{month:"long",year:"numeric",timeZone:"UTC"})}
      <small>{part.length} {part.length===1?"item":"items"}</small></span><Amounts rows={part}/></span></summary>
    {part.map(m=><div key={m.id} className="pp-payment">
     <small>{m.amount>0?"In":"Out"} · {forecastAmountBasis(m)} · Estimated date
      {m.planPhase&&" · "+phases[m.planPhase]}{m.progress?.ref?" · "+m.progress.ref:""}</small>
     {m.progress?.condition&&<p>{m.progress.condition}</p>}
     {m.amount>0&&<Split rows={[m]}/>}
     {items([m])}
    </div>)}
  </details>)}
 </>;
}

export function ProgressPayments({f,items,goJobs,funds=[]}:{f:Forecast;funds?:Payer[];items:(rows:Move[])=>ReactNode;goJobs:()=>void}){
 const [all,setAll]=useState(true);
 const end=all?f.end:day(f.start,90);
 const {rows,jobs,pending,removed}=projectCash(f,end);
 const outside=f.jobs.filter(j=>!jobs.some(g=>g.job?.id===j.id));
 const payments=rows.filter(m=>m.amount>0);
 const {conditional,difference}=breakdown(payments);
 return <section className="cp-panel pp" aria-labelledby="pp-title">
  <div className="pp-heading">
   <h2 id="pp-title">Project payments and costs</h2>
   <div className="pp-switch" role="group" aria-label="Payment dates">
    <button type="button" aria-pressed={!all} onClick={()=>setAll(false)}>Next 13 weeks</button>
    <button type="button" aria-pressed={all} onClick={()=>setAll(true)}>All dates</button>
   </div>
  </div>
  <div className="pp-total" aria-live="polite">
   <Amounts rows={rows}/>
   <small>{stamp(f.start)} to {stamp(end)} · {payments.length} payments in · {rows.length-payments.length} costs · Before company overhead</small>
  </div>
  {!!conditional&&<p className="pp-caution">{money(conditional)} depends on approvals, future agreements or lender funding. Check before spending it.</p>}
  {(f.incompleteReceipts||difference!==0)&&<p className="pp-caution">{difference?"Check payment splits.":"Some amounts need review. The totals may be incomplete."}</p>}
  <small className="pp-guide">All dates are estimates until money moves. A fixed price stays the same if a payment moves. Costs are budget estimates until each item is done. Open a job for details.</small>
  {jobs.map(({job,key,name,rows:part,pending:waiting,removed:off})=>{
    const coverage=job&&jobCoverage(job,f.events);
    const next=part.find(m=>m.amount>0);
    const sent=part.filter(m=>m.issuedOn||m.source==="Issued payment").reduce((n,m)=>n-m.amount,0);
    const expense=part.find(m=>m.amount<0&&!m.issuedOn&&m.source!=="Issued payment");
    return <details key={key} className="pp-job">
     <summary><span className="pp-row">
      <span>{name}
       {next&&<small>Est. in · {stamp(next.date)} · {money(next.amount)}</small>}
       {coverage&&!!(coverage.missingInvoices+coverage.missingDraws)&&<small className="pp-caution">{money(coverage.missingDraws+coverage.missingInvoices)} outside the full payment forecast</small>}
       {coverage&&!!coverage.uncoveredCosts&&<small className="pp-caution">Check {money(coverage.uncoveredCosts)} of remaining costs</small>}
       {!!sent&&<small>Already sent · {money(sent)} awaiting QuickBooks</small>}
       {expense&&<small>Est. out · {stamp(expense.date)} · {money(-expense.amount)}</small>}
       {!part.length&&<small>No scheduled cash in this period</small>}
       {!!(waiting.length+off.length)&&<small className="pp-caution">{waiting.length+off.length} left out of this plan</small>}
      </span>
      <Amounts rows={part}/>
     </span></summary>
     {job&&<Terms job={job} f={f} funds={funds}/>}
     <Split rows={part.filter(m=>m.amount>0)}/>
     <Schedule rows={part} items={items}/>
     {!!waiting.length&&<details><summary>Missing a date or possible duplicate · {waiting.length}</summary>{items(waiting)}</details>}
     {!!off.length&&<details><summary>Switched off · {off.length}</summary>{items(off)}</details>}
    </details>;
   })}
  {!jobs.length&&<p>No scheduled project payments or costs. Review jobs and missing dates.</p>}
  {!!outside.length&&<details className="pp-rest"><summary>Other jobs with no cash in this view · {outside.length}</summary>
   <small>These jobs have no dated cash here. Open a job to check its status, costs and payment schedule.</small>
   {outside.map(j=><details key={j.id}><summary>{j.name} · {j.stage} · {j.open+j.unbilled?money(j.open+j.unbilled)+" to check":"No scheduled payments"}</summary><Terms job={j} f={f} funds={funds}/></details>)}
  </details>}
  <details className="pp-other"><summary>What counts in these totals?</summary>
   <p>Only money expected to enter or leave the P5 account for jobs. Check unlinked receipts before using these numbers. Company payroll, cards and overhead appear in the cash flow chart.</p>
   <Split rows={payments}/>
   <p>Left out across all dates · {pending.length} to check · {removed.length} switched off</p>
   {f.jobs.filter(j=>f.selected.has(j.id)&&j.plannedReserve&&(j.plannedReserve.start||j.plannedReserve.entries.length)).map(j=>{
      const reserve=j.plannedReserve!;
      const total=reserve.entries.filter(x=>x.date<=end).reduce((n,x)=>n+x.amount,reserve.start);
      return <p key={j.id}>{j.name} · {money(Math.max(0,total))} set aside by {stamp(end)} using the original plan. Check after changing dates.</p>
   })}
  </details>
  <button type="button" className="pp-jobs" onClick={goJobs}>Review jobs</button>
 </section>;
}
