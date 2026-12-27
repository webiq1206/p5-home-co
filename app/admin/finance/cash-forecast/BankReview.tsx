import {planningCash} from "./bank-opening.ts";
import {money,type Snapshot,type Forecast} from "./model.ts";
import {stamp} from "./MapChart.tsx";
import {cardReview} from "./map-review.ts";
import type {BankActivity} from "./map-bank.ts";

type Props={d:Snapshot;f:Forecast;activity?:BankActivity|null;visit:(name:string)=>void;bank:()=>void;review:()=>void;jobs:()=>void};
export function BankReview({d,f,activity,visit,bank,review,jobs}:Props){
 const record=d.bankPreview?undefined:d.bankRecord;
 const cards=cardReview(d,f);
 const unplaced=f.pending.filter(m=>m.amount<0);
 const name=(id:string)=>d.reconciliation?.find(a=>a.id===id)?.name??"Unknown account";
 const docs=d.register;
 const active=f.jobs.filter(j=>f.selected.has(j.id));
 return <div className="mm-bank">
   <section><h2>Where the cash comes from</h2>
    {record?<><small>Bank snapshot · {stamp(record.date,true)}</small>
      <Line label="Checking in QuickBooks" amount={record.book}/>
      <Line label="Bank minus books" amount={record.current-record.book}/>
      <Line label="Posted checking" amount={record.current}/>
      <Line label="Check hold" amount={-record.hold}/>
      <Line label="Available checking" amount={record.available}/>
      {!!record.unassigned&&<>
        <Line label="Deposits awaiting a job match" amount={record.unassigned}/>
        <Line label="Already on bank hold" amount={record.overlap??0}/>
        <Line label="Planning cash before bills" amount={planningCash(d)}/>
        <small>The bank hold appears to cover part of a deposit. The plan protects that money once. Match deposits before relying on future draws.</small>
      </>}
      <Line label="Separate membership share" amount={record.share}/>
      <small>{d.holdRelease?"Estimated release "+stamp(d.holdRelease,true)+". ":""}Releasing the hold changes available cash only. It adds no income.</small>
     </>:<>{d.accounts.map((a,i)=><Line key={i} label={a.name} amount={a.balance}/>)}
       <small>{d.bankPreview?"Temporary bank figures.":"Book balances can differ from the cash available at the bank."}</small></>}
    <button onClick={bank}>See starting cash ›</button>
    <button onClick={()=>visit("opening")}>Check bank figures ›</button>
   </section>
   <section><h2>Credit cards</h2>
    {cards.accounts.map(a=><Line key={a.id} label={a.name} amount={a.balance}/>)}
    <Line label="Card payments and holds" amount={d.cards}/>
    <small>Card purchases affect job costs. Only payments from checking reduce bank cash.</small>
    {cards.rows.map(m=><Line key={m.id} label={m.label+" · "+(m.source==="Reserve hold"&&!m.retimed||m.needsDate&&!m.retimed?"Set aside now, date unknown":(m.estimated?"Estimated ":"")+stamp(m.date,true))} amount={m.amount}/>)}
    {cards.issues.map(issue=><p key={issue}>{issue}</p>)}
    <button onClick={()=>visit("cash-checks")}>Check statements ›</button>
    <button onClick={()=>visit("timing")}>Review payment dates ›</button>
   </section>
   <section><h2>Projects and payments</h2>
    <small>{docs?docs.linked+" of "+docs.active+" active QuickBooks jobs linked":"QuickBooks job list unavailable"} · {active.length} projects selected</small>
    <Line label="Unpaid invoices in the books" amount={d.ar}/>
    <Line label="Open bills in the books" amount={d.ap}/>
    {unplaced.length>0&&<><h3>Outside scheduled cash</h3>
      {unplaced.map(m=><Line key={m.id} label={m.label} amount={m.amount}/>)}</>}
    <button onClick={jobs}>Compare jobs and budgets ›</button>
    <button onClick={review}>Review forecast checks ›</button>
   </section>
   <section><h2>Transfers between accounts</h2>
    <small>These moves stay within the business and add nothing to money in or money out.</small>
    {!activity||activity.partial?<p>Transfer history is incomplete.</p>:activity.transfers?.length?
      activity.transfers.map(t=><Line key={t.id} label={stamp(t.date,true)+" · "+name(t.from)+" to "+name(t.to)} amount={t.amount}/>):
      <p>No internal transfers found in the activity loaded.</p>}
    <button onClick={()=>visit("reserves")}>See future transfers ›</button>
   </section>
 </div>;
}
function Line({label,amount}:{label:string;amount:number|null}){
 return <div className="mm-line"><span>{label}</span><b>{amount===null?"Check balance":money(amount)}</b></div>;
}
