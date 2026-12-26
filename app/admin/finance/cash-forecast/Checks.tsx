"use client";
import {useState} from "react";
import {money,cents,isProvisionPayment,provisionMatch,type TaxLink,type Snapshot,type Book,type Move,type Payer,type Forecast} from "./model.ts";
import {clientReceipt,payerFor} from "./receipt-delay.ts";
import {reconciliations} from "./controls.ts";

type Account=ReturnType<typeof reconciliations>[number];
export type HistoryRow={asOf:string;date:string;expected:number;observed:number|null;days:number};
function Compare({row,today,save}:{row:Account;today:string;save:(v:NonNullable<Account["match"]>)=>void}){
 const old=row.match;
 const [external,set]=useState(""),[add,plus]=useState("0"),[subtract,minus]=useState("0"),[proof,note]=useState("");
 const amount=(s:string)=>/^-?\d{1,9}(\.\d{1,2})?$/.test(s)?cents(s):NaN;
 const valid=[external,add,subtract].every(s=>Number.isFinite(amount(s)))&&amount(add)>=0&&amount(subtract)>=0&&row.balance!==null;
 const diff=valid?amount(external)+amount(add)-amount(subtract)-row.balance!:null;
 return <details className="cp-detail"><summary>{row.name} · {row.balance===null?"Missing":money(row.balance)} · {row.reason||"Checked today"}</summary>
   {old&&<p>Last check {old.asOf} · {money(old.external)} plus {money(old.add)} less {money(old.subtract)}. {old.proof} {row.variance!==null&&"Difference from today’s books "+money(row.variance)}</p>}
   <p>Compare the posted balance for {today} with QuickBooks. {row.card?"Enter what we owe as a positive amount.":"Leave out pending transactions."} Use the adjustments for items already in QuickBooks that have not cleared.</p>
   <div className="fl-fields">
    <label>{row.card?"Card balance owed":"Bank balance"} ($)<input inputMode="decimal" value={external} onChange={e=>set(e.target.value)}/></label>
    <label>{row.card?"Uncleared charges":"Deposits in transit"} ($)<input inputMode="decimal" value={add} onChange={e=>plus(e.target.value)}/></label>
    <label>{row.card?"Pending payments or credits":"Uncleared checks and payments"} ($)<input inputMode="decimal" value={subtract} onChange={e=>minus(e.target.value)}/></label>
    <label>Source and items still pending<input maxLength={180} placeholder="Bank activity or statement reference" value={proof} onChange={e=>note(e.target.value)}/></label>
   </div>
   <div className="cp-line"><strong>{diff===null?"Enter amounts to compare":diff?"Difference "+money(diff):"Amounts match"}</strong>
   <button type="button" disabled={!valid||proof.trim().length<2} onClick={()=>save({id:row.id,asOf:today,balance:row.balance!,external:amount(external),add:amount(add),subtract:amount(subtract),proof})}>Keep this check in draft</button></div>
 </details>
}

function TaxPayment({m,available,hold,attach}:{m:Move;available:number;hold:number;attach:(v:TaxLink)=>void}){
 const [proof,note]=useState("");
 return <details><summary>{m.label} · {m.date} · {money(-m.amount)}</summary>
   {!isProvisionPayment(m)?<p>Only a committed company tax payment in the operating plan can use the opening hold.</p>:
   -m.amount>available?<p>Only {money(available)} remains in the hold. Split the payment if part covers another period.</p>:
   <><label>What confirms this tax is in the opening hold?<input value={proof} maxLength={180} onChange={e=>note(e.target.value)} placeholder="Tax period and accountant’s reference"/></label>
    <button type="button" disabled={proof.trim().length<2} onClick={()=>attach({id:m.id,label:m.label,date:m.date,amount:-m.amount,hold,proof:proof.trim()})}>Use {money(-m.amount)} of the hold on this date</button></>}
 </details>
}

export function Checks({d,book,apply,f,history,preview}:{d:Snapshot;book:Book;apply:(v:Book)=>void;f:Forecast;history:HistoryRow[]|null;preview:boolean}){
 const accounts=reconciliations(d,book);
 const draws=f.events.filter(clientReceipt);
 const tax=f.events.filter(m=>m.amount<0&&m.kind==="Tax");
 const links=book.taxLinks??[];
 const available=Math.max(0,d.tax-(f.days.at(-1)?.taxUsed??0));
 const h=d.collectionHistory;
 const change=(m:Move,v:string)=>{
   const funds=(book.funds??[]).filter(x=>x.id!==m.id);
   if(v)funds.push({id:m.id,job:m.job,label:m.label,amount:m.amount,payer:v as Payer["payer"]});
   apply({...book,funds});
 };
 return <details className="cp-panel" id="cash-proof"><summary>Check the numbers · {accounts.length?accounts.filter(a=>a.reason).length+" accounts to check":"Accounts unavailable"} · {draws.length} upcoming payments</summary><div data-guide-return=""/>
  <p>Save the plan to keep a review. These notes never post money to QuickBooks. The check reopens when the balance changes or a new day starts.</p>
  {preview&&<small>Return to the operating plan and planned dates to make changes.</small>}
  <fieldset disabled={preview}>
  {accounts.map(a=><Compare key={a.id+":"+a.balance+":"+d.today} row={a} today={d.today} save={v=>apply({...book,verified:[...(book.verified??[]).filter(x=>x.id!==a.id),v]})}/>)}
  <details className="cp-detail" id="draw-payers"><summary>Who pays each draw?</summary><div data-guide-return=""/>
   <p>Only choose a payer you can verify. A confirmed client payment stays on its planned date during a lender delay. Split mixed draws into separate installments before assigning a payer. Check again if the source amount changes.</p>
   {draws.map(m=><div key={m.id} className="cp-line"><span>{m.date} · {money(m.amount)}<small>{f.jobs.find(j=>j.id===m.job)?.name} · {m.label}</small></span>
   <select aria-label={"Payer for "+m.label+" on "+m.date} value={payerFor(m,book.funds)?.payer??""} onChange={e=>change(m,e.target.value)}>
      <option value="">Check source</option><option>ICCU</option><option>Client</option><option value="Other">Other lender</option>
   </select></div>)}
  </details>
  {(tax.length>0||links.length>0)&&<details className="cp-detail"><summary>Are any tax payments already set aside?</summary>
   <p>Opening estimate {money(d.tax)}. Only link a payment if your accountant confirms it covers the same tax. The cash still goes out. Its share of the hold ends on the payment date. Changes require another check.</p>
   {links.map(l=><div className="cp-line" key={l.id}><span>{l.label} · {l.date} · {money(l.amount)}
     <small>{tax.some(m=>provisionMatch(m,l,d.tax))&&f.days.at(-1)?.taxUsed?"Linked in this forecast":"Review again. No credit applied."} {l.proof}</small></span>
     <button onClick={()=>apply({...book,taxLinks:links.filter(v=>v.id!==l.id)})}>Remove link</button></div>)}
   {tax.filter(m=>!links.some(l=>l.id===m.id)).map(m=><TaxPayment key={[m.id,m.date,m.amount,m.label,d.tax].join(":")} m={m} available={available} hold={d.tax} attach={l=>apply({...book,taxLinks:[...links,l]})}/>)}
  </details>}
  </fieldset>
  <details className="cp-detail"><summary>When do customers usually pay?</summary>
   {h?<><p>From {h.from} to {h.through}, {h.used} payments each settled one invoice in full. We left out {h.excluded} other payments. We use the QuickBooks payment date. Bank clearance can come later.</p>
    <small>Early and on-time payments count as zero days late. The middle value is the median. These results never move a draw automatically.</small>
    {!h.customers.length&&<p>No comparable payment records yet.</p>}
    {h.customers.map((r,i)=><div className="cp-line" key={i}><span>{r.customer}<small>{r.late} of {r.count} late · {r.excluded} excluded{r.lastPayment?" · last paid "+r.lastPayment:""}{r.count<3?" · Limited history":""}</small></span>
     <strong>{r.medianDaysLate===null?"No qualifying payment":"Median "+r.medianDaysLate+(r.medianDaysLate===1?" day late":" days late")}</strong></div>)}</>:<p>Payment history is unavailable. Check QuickBooks before moving a payment date.</p>}
  </details>
  <details className="cp-detail"><summary>How close were our forecasts?</summary>
   <p>Compare expected opening cash with the QuickBooks balance observed on the target date. These are book balances. Only bank records can confirm what cleared.</p>
   {history===null?<small>History unavailable. Check the daily sync.</small>:history.length===0?<small>Waiting for the first saved forecast. Past results are never backfilled.</small>:
     ([7,28,91] as const).map(n=>{
       const checks=history.filter(r=>r.days===n),done=checks.filter(r=>r.observed!==null);
       return <details key={n}><summary>{n/7} {n===7?"week":"weeks"} ahead · {done.length?money(Math.round(done.reduce((v,r)=>v+Math.abs(r.observed!-r.expected),0)/done.length))+" average miss":"Waiting for a comparison"}</summary>
       {checks.map(r=><p key={r.date}>{r.asOf} for {r.date} · expected {money(r.expected)} · {r.observed===null?(r.date<=d.today?"No comparable snapshot":"Pending"):"observed "+money(r.observed)+" · difference "+money(r.observed-r.expected)}</p>)}</details>;
     })}
  </details>
 </details>
}
