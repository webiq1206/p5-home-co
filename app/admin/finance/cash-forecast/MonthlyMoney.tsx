"use client";
import {useMemo,useState,useRef} from "react";
import {money,type Snapshot,type Forecast,type Move} from "./model.ts";
import {monthlyMoney,type MonthlyRow} from "./monthly-money.ts";
import {savedNow} from "./map-summary.ts";
import {stamp} from "./FlowChart.tsx";
import type {DecisionReport} from "./cfo.ts";
import "./monthly-money.css";

type Props={d:Snapshot;f:Forecast;report:DecisionReport;items:(list:Move[])=>React.ReactNode};
const monthName=(key:string,short=false)=>new Date(key+"-01T12:00:00Z").toLocaleDateString("en-US",{month:short?"short":"long",year:"numeric",timeZone:"UTC"});
const signed=(amount:number)=>(amount>0?"+":"")+money(amount);
const line=(name:string,n:number|string,style="")=><div className={"mm-line "+style}><span>{name}</span><b>{typeof n==="number"?money(n):n}</b></div>;
function Listed({name,total,groups,items}:{name:string;total:number;groups:MonthlyRow["received"];items:Props["items"]}){
 if(!groups.length)return line(name,0);
 return <details className="mm-entry"><summary>{line(name,total)}</summary>
   {groups.length===1&&groups[0].name===name?items(groups[0].items):groups.map(g=>
     <details className="mm-sub" key={g.key}><summary>{line(g.name,g.amount)}</summary>{items(g.items)}</details>)}
 </details>;
}
function Draws({rows}:{rows:DecisionReport["drawChecks"]}){
 const missing=rows.filter(r=>r.overdue||!r.date);
 return <details id="cfo-draws" className="mm-draws">
  <summary>{missing.length?"Check funding now · "+missing.length+" draws need review":rows.length?"Next lender draw · "+stamp(rows[0].date)+" · "+money(rows[0].amount):"When to pause work"}</summary>
  <p>Use each scheduled date. Verify the deposit in the bank before the next stage. If it hasn’t cleared, pause new work on that job. Bills already owed still count.</p>
  <small>This list is a reminder. It cannot verify bank clearance or stop work automatically.</small>
  {rows.map(r=><div key={r.id} className="mm-line"><span>{r.date?stamp(r.date):"Date needed"} · {r.name}<small>{r.label} {r.condition}</small></span><b>{money(r.amount)}</b></div>)}
 </details>;
}
export function MonthlyMoney({d,f,report,items}:Props){
 const compare=useRef<HTMLDetailsElement>(null);
 const months=useMemo(()=>monthlyMoney(d,f,report),[d,f,report]);
 const [selected,select]=useState("");
 const index=months.findIndex(m=>m.key===selected);
 const ix=index>=0?index:Number(months.length>1&&Number(f.start.slice(8))>20);
 const m=months[ix];
 if(!m)return <p className="cp-alert">No months available. Check the plan dates.</p>;
 const bank=!!d.sync&&d.accounts.length>0;
 const verified=savedNow(d).tax!==null;
 const rate=d.taxBasis?.rate;
 const known=rate!=null&&Number.isFinite(rate)&&rate>=0&&rate<=1;
 const check=!d.connected||!d.fresh||!bank;
 const openMonth=(key:string)=>{
   select(key);
   document.getElementById("cfo-months")?.scrollIntoView({block:"start"});
 };
 return <section id="cfo-months" className="mm" tabIndex={-1} aria-label="Monthly cash breakdown">
  <div className="cfo-title"><h2>Where the money goes</h2>
   <div className="mm-pick">
    <button type="button" aria-label="Previous month" disabled={!ix} onClick={()=>select(months[ix-1].key)}>‹</button>
    <select aria-label="Choose month" value={m.key} onChange={e=>select(e.target.value)}>
     {months.map(row=><option key={row.key} value={row.key}>{monthName(row.key)}{row.partial?" · Partial":""}</option>)}
    </select>
    <button type="button" aria-label="Next month" disabled={ix===months.length-1} onClick={()=>select(months[ix+1].key)}>›</button>
   </div>
  </div>
  <small>Forecast for {stamp(m.start,false)} to {stamp(m.date)}{m.partial?" · Part of the month":""}. Open a payment to see the dates and amounts. <a href="#mm-compare" onClick={()=>{if(compare.current)compare.current.open=true}}>Compare months</a></small>
  {check?<p className="mm-note">Check QuickBooks. {bank?"These balances could be out of date.":"Bank balances are unavailable."}</p>:
   (f.pending.length>0||report.issues.length>0)&&<small className="mm-note">Estimate only. {f.pending.length?f.pending.length+" items are outside the dated forecast. ":""}<a href="#cfo-method">See what needs checking</a></small>}
  {!m.balanced?<p role="alert">The payments don’t add up to the bank balance. Check the forecast before using this month.</p>:<>
   <div className="mm-math" aria-live="polite" aria-atomic="true">
    {line("Starting bank balance",bank?m.opening:"Check bank")}
    {line("Money in",m.inflow,"mm-in")}
    {line("Money out",m.outflow,"mm-out")}
    {line("Ending bank balance",bank?m.bank:"Check bank",m.bank<0?"mm-red":"")}
   </div>
   <div className="mm-net">Cash {m.change<0?"decreases by ":m.change>0?"increases by ":"stays the same"}<strong>{m.change?money(Math.abs(m.change)):""}</strong>. Profit is shown separately in Income.</div>
   {bank&&m.bankLow<0&&<p className="mm-note mm-red">By {stamp(m.lowDate)}, the bank could be short {money(-m.bankLow)} before that day’s deposits. Check the payments below.</p>}
   <div key={m.key} className="mm-split">
    <div>
     <h3>What comes in</h3>
     {m.received.length?m.received.map(g=><details className="mm-entry" key={g.key}><summary>{line(g.name,g.amount)}</summary>{items(g.items)}</details>):<small>No deposits scheduled for these dates.</small>}
     <h3>What goes out</h3>
     {m.payments.map(g=><Listed key={g.key} name={g.name} total={g.total} groups={g.parts} items={items}/>)}
     {line("Total going out",m.outflow,"mm-total")}
     <small>Job costs include payments tied to a job. Owner pay and company bills appear separately. Payments already sent count once while they clear.</small>
    </div>
    <div className="mm-hold">
     <h3>Required this month</h3>
     <small>Transfers stay in the bank and don’t count as spending.</small>
     {line("New operating reserve",verified?m.savings.budgetOperating:"Check balances")}
     {line("New tax reserve",verified?m.savings.budgetTax:"Check balances")}
     {line("Required tax balance",verified?m.savings.plannedTax:"Check balances")}
     <details><summary>How we calculated reserves</summary>
      {line("Operating goal change",signed(m.goalChange))}
      {line("New tax estimate",known?money(m.taxAdded):"Check rate")}
      {!!m.used&&line("Linked tax payments",-m.used)}
      <p>The operating goal starts at {money(m.goalOpening)} and ends at {money(m.goal)}. On the 1st and 15th, the forecast checks bills, protected funds and the {money(m.savings.minimum)} checking minimum before planning a transfer. No money moves.</p>
      <p>The tax estimate starts at {money(m.taxOpening)}. {known?"The plan uses "+Number((rate*100).toFixed(2))+"% of projected earnings. The estimate rises when the year’s projected tax exceeds its previous high.":"No valid tax rate. Only known holds are included."} A linked tax payment reduces the estimate once.</p>
      <a href="#cfo-method">Check the assumptions</a>
     </details>
     {(!known||!d.taxBasis?.confirmed)&&<small className="mm-note">Tax estimate needs accountant review.</small>}
     <h3>What’s left at month end</h3>
     {bank?<>
      {line("Ending bank balance",m.bank)}
      {verified?<><div className="mm-progress"><b>Operating reserve</b>
       {line("Goal by month end",m.goal)}
       {line("Covered by projected transfers and savings",m.savings.operating)}
       {m.goal>0&&<progress aria-label="Operating goal covered" value={m.covered} max={m.goal}/>}
       {m.unfunded>0?line("Behind schedule",m.unfunded,"mm-red"):m.extra>0?line("Above the goal",m.extra):<small>On schedule</small>}
      </div>
      {line("Both required reserves",-m.savings.plannedTax-m.savings.plannedOperating)}
      {!!m.savings.restricted&&line("Holds and unmatched deposits",-m.savings.restricted)}
      {line(m.afterSavings<0?"Funding gap":"Cash after savings",m.afterSavings,m.afterSavings<0?"mm-total mm-red":"mm-total")}
      <details><summary>What else must this cash cover?</summary>
       {line("Customer funds",-m.jobMoney)}
       <small>Both reserves are already deducted.</small>
       {!!m.debt&&line("Borrowed money still owed",-m.debt)}
       {line("Checking minimum",-m.savings.minimum)}
       {line("After these amounts",m.afterHolds,m.afterHolds<0?"mm-total mm-red":"mm-total")}
       <small>Later bills may need this money. <a href="#cfo-holds">Why keep job money aside?</a></small>
      </details>
      </>:<small>Check the opening reserve balances before using the projected amounts.</small>}
     </>:<small>Check the bank connection to see how much of the reserve is covered.</small>}
    </div>
   </div>
  </>}
  <details id="mm-compare" className="mm-all" ref={compare}>
   <summary>Compare all months</summary>
   <small>Choose a month to see the payments. The last two columns show changes to reserve targets. Both stay outside money out.</small>
   <div tabIndex={0} role="region" aria-label="Scroll for more monthly totals">
    <table><thead><tr>{["Month","In","Job costs","Owner pay","Staff & payroll tax","Marketing","Other out","Total out","Ending bank","Operating goal change","New tax estimate"].map(h=><th key={h} scope="col">{h}</th>)}</tr></thead>
    <tbody>{months.map(row=>{
      const cost=(key:string)=>row.payments.find(g=>g.key===key)?.total??0;
      const payroll=cost("staff")+cost("paytax");
      const rest=row.outflow-cost("jobs")-cost("owners")-cost("ads")-payroll;
      return <tr key={row.key} aria-current={row===m?"true":undefined}><th scope="row"><button type="button" onClick={()=>openMonth(row.key)}>{monthName(row.key,true)}{row.partial?" *":""}</button></th>
       {row.balanced?[row.inflow,cost("jobs"),cost("owners"),payroll,cost("ads"),rest,row.outflow,bank?row.bank:null,row.goalChange,known?row.taxAdded:null].map((n,i)=><td key={i} className={n!=null&&n<0?"mm-red":undefined}>{n==null?"Check":money(n)}</td>):<td colSpan={10}>Check totals</td>}</tr>;
    })}</tbody></table>
   </div>
   <small>* Partial month. Other out includes all other payments, including any already issued and waiting to clear.</small>
  </details>
  <Draws rows={report.drawChecks}/>
 </section>;
}
