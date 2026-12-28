import {closingFunds} from "./funding-plan.ts";
import {planningCash} from "./bank-opening.ts";
import {type ReactNode} from "react";
import {money,type Snapshot,type Forecast,type Move} from "./model.ts";
import {titles,bucket} from "./monthly-money.ts";
import {group,type Period,type MapView} from "./map-reserves.ts";
import {stamp} from "./MapChart.tsx";
import {paymentOrigin,traceCashLow} from "./cash-trail.ts";
import {savedNow} from "./map-summary.ts";
import type {BankActivity} from "./map-bank.ts";
import "./map-details.css";
import {MapYear} from "./MapYear.tsx";
import type {InvoiceContext} from "./map-job-cash.ts";
import {ReserveProgress} from "./ReservePlanner.tsx";
import {StatementView} from "./StatementView.tsx";

export type Focus="Savings and available cash"|"Opening cash"|"Money in"|"Money out"|"Lowest cash after savings"|"Net change"|"Closing cash"|"Safe to spend now"|"In the bank"|"Days and weeks"|"Monthly breakdown";
export function Metric({label,value}:{label:string;value:string|number}){
 return <div className="mp-metric"><span>{label}</span><b>{typeof value==="number"?money(value):value}</b></div>;
}

export function MapDetails({preview,balanceSync,row,focus,view,d,f,items,activity,inspect,navigate,scope,credits}:{credits?:InvoiceContext;scope?:ReactNode;preview:boolean;balanceSync:string;row:Period;focus:Focus;view:MapView;d:Snapshot;f:Forecast;items:(list:Move[])=>ReactNode;activity?:BankActivity|null;inspect:(job:number)=>void;navigate:(id:string)=>void}){
 if(focus==="Monthly breakdown")return <StatementView {...{row,view,d,f,items,navigate,inspect,preview}}/>;
 const jobs=new Map(f.jobs.map(j=>[j.id,j.name]));
 const {low}=row;
 const limit=view.days.reduce((a,b)=>a.usable<=b.usable?a:b);
 const all=row.points.flatMap(p=>p.items);
 const inflow=focus==="Money in",outflow=focus==="Money out";
 function breakdown(incoming:boolean){
   const total=incoming?row.incoming:row.outgoing;
   const groups=new Map<string,Move[]>();
   for(const m of all){
     if(!m.amount||(m.amount>0)!==incoming)continue;
     const key=incoming?(jobs.get(m.job)??m.kind):titles[bucket(m)];
     const set=groups.get(key)??[];set.push(m);groups.set(key,set);
   }
   const entries=Array.from(groups,([title,list])=>({title,list,amount:Math.abs(list.reduce((s,m)=>s+m.amount,0))})).sort((a,b)=>b.amount-a.amount);
   return <div className="md-flow">
     <h3>{incoming?"Where the money comes from":"Where the money goes"}</h3>
     <div className={"md-total"+(incoming?"":" md-out")}><Metric label={incoming?"Expected receipts":"Planned payments"} value={total}/></div>
     {!total?<p>No {incoming?"receipts":"payments"} scheduled for this period.</p>:
       <p>Open a category for dates and amounts. Arrows mark payments you can edit.</p>}
     {entries.map(({title,list,amount})=>{
       const projects=new Map<number,number>();
       for(const m of list)if(m.job)projects.set(m.job,(projects.get(m.job)??0)+Math.abs(m.amount));
       return <details className="md-group" key={title} open={entries.length===1||undefined}>
         <summary><span>{title}<small>{list.length} {list.length===1?"item":"items"} · {(amount*100/total).toFixed(1)}%</small></span><b>{money(amount)}</b></summary>
         <div className="md-body">
           {Array.from(projects,([id,subtotal])=><div className="mp-break" key={id}>
             <button className="mp-link" onClick={()=>inspect(id)}>View job{jobs.has(id)?" · "+jobs.get(id):""}</button>
             {projects.size>1&&<b>{money(subtotal)}</b>}
           </div>)}
           {items(list)}
         </div>
       </details>;
     })}
   </div>;
 }
 const last=row.points.at(-1)!;
 const savings=savedNow(d);
 const record=d.bankRecord;
 const startingCash=d.bankPreview?
   "This preview uses your starting balance of "+money(d.bank)+" on "+stamp(d.today,true)+". It doesn’t change QuickBooks.":
   record?"Based on "+money(record.available)+" available on "+stamp(record.date,true)+". Cleared checks are excluded. Confirm later activity before spending.":
   d.accounts.length?"This estimate starts with the QuickBooks balance of "+money(d.bank)+" for "+stamp(d.today,true)+". Check it against your bank.":
   "The starting balance is unavailable. Verify your accounts before using this estimate.";
 const prior=view.days.findLast(p=>p.date<row.start);
 const tax=prior?.tax??savings.tax,operating=prior?.operating??savings.operating;
 const accountNames=new Map(d.reconciliation?.map(a=>[a.id,a.name]));
 const funds=closingFunds(row,view.operatingGoal);
 const known=savings.tax!==null&&tax!==null&&operating!==null&&row.balanced&&!view.failures.length;
 const split=known?<section className="md-block">
   <h3>What’s left on {stamp(row.end,true)}</h3>
   {view.taxReview&&<p className="md-check">{view.taxReview}</p>}
   <Metric label="Total in the bank" value={funds.bank}/>
   <Metric label="Operating reserve" value={-funds.plannedOperating||0}/>
   <Metric label="Tax savings" value={-funds.plannedTax||0}/>
   <Metric label="Holds and unmatched deposits" value={-funds.held||0}/>
   <div className={"md-total"+(funds.afterPlan<0?" md-out":"")}><Metric label={funds.afterPlan<0?"Funding gap":"Available operating cash"} value={funds.afterPlan}/></div>
   <p>Both reserves are required. {funds.afterPlan<0?"This gap shows the extra cash needed to cover the plan.":"Upcoming bills and client commitments can reduce what’s safe to spend."}</p>
   {row.low.outside<0&&<div>
     <Metric label="First gap this period" value={stamp(row.points.find(p=>p.outside<0)!.date,true)}/>
     <Metric label={"Largest gap to zero · "+stamp(row.low.date,true)} value={row.low.outside}/>
     <small>Daily lows count bills before deposits.</small>
   </div>}
 </section>:<p role="alert">Check the bank and savings balances before using this projection.</p>;
 const reserves=<div className="md-reserves">
   <h3>Required this period</h3>
   <p>Transfers between accounts leave the bank total unchanged. Money already reserved counts once.</p>
   {known&&<>
   <Metric label="New operating reserve" value={row.budgetOperating}/>
   <Metric label="New estimated tax reserve" value={row.budgetTax}/>
   {row.usedPlanTax>0&&<Metric label="Applied to tax payments" value={-row.usedPlanTax}/>}
   <h3>What transfers can cover</h3>
   <p>These projections protect upcoming bills. Any amount still needed stays in the plan.</p>
   <div className="md-columns">
     <div><h4>Tax savings</h4>
       <Metric label="Starting savings" value={tax}/>
       <Metric label="Projected transfers" value={row.toTax}/>
       {tax+row.toTax>last.tax&&<Metric label="Used for taxes" value={last.tax-tax-row.toTax}/>}
       <Metric label="Projected savings" value={last.tax}/>
       <Metric label="Estimated tax goal" value={last.taxTarget}/>
       <Metric label="Still needed for taxes" value={last.taxGap}/></div>
     <div><h4>Operating savings</h4>
       <Metric label="Starting savings" value={operating}/>
       <Metric label="Projected transfers" value={row.toOperating}/>
       <Metric label="Projected savings" value={last.operating}/>
       <Metric label={"Goal by "+stamp(last.date,true)} value={last.operatingTarget}/>
       <Metric label="Behind schedule" value={last.opGap}/></div>
   </div>
   <ReserveProgress view={view} point={last}/></>}
   <button onClick={()=>navigate("reserves")}>Plan savings transfers</button>
 </div>;
 if(focus==="Savings and available cash")return <div className="md-sheet">{split}{reserves}</div>;
 if(focus==="Safe to spend now"||focus==="In the bank")return <div className="md-sheet">
   <section className="md-block">
   <h3>{d.bankPreview?"Starting cash preview":record?"Bank review · "+stamp(record.date,true):"QuickBooks balances"}</h3>
   {!d.bankPreview&&!record&&<p>{d.balanceSync?"Last balance sync · "+balanceSync:"Balance sync date unavailable."}</p>}
   <p>{d.bankPreview||record?startingCash:"Compare each balance with your bank. Pending payments and deposits can make the amounts differ."}</p>
   {d.accounts.map((a,i)=><Metric key={i} label={a.name} value={a.balance}/>)}
   <div className="md-total"><Metric label={d.bankPreview?"Preview total":record?"Starting cash":"QuickBooks total"} value={d.bankPreview||d.accounts.length?d.bank:"Unavailable"}/></div>
   {record&&!d.bankPreview&&<Metric label="Unavailable at last check" value={-record.share+record.shareAvailable-record.hold}/>}
   {!d.bankPreview&&!!record?.unassigned&&<Metric label="Unmatched deposits beyond the check hold" value={-record.unassigned+(record.overlap??0)}/>}
   <Metric label="Tax savings" value={savings.tax??"Check balance"}/>
   <Metric label="Operating savings" value={savings.operating??"Check balance"}/>
   <Metric label="Cash after savings" value={savings.remaining??"Unavailable"}/>
   </section>
   {record&&<section className="md-block">
     <h3>Bank and QuickBooks · {stamp(record.date,true)}</h3>
     <Metric label="Checking at bank" value={record.current}/>
     <Metric label="Membership share" value={record.share}/>
     <Metric label="Total at bank" value={record.current+record.share}/>
     <Metric label="Unavailable share" value={-record.share+record.shareAvailable}/>
     <Metric label="Check hold" value={-record.hold}/>
     <div className="md-total"><Metric label="Available at bank" value={record.available}/></div>
     {d.holdRelease&&<p>Estimated release · {stamp(d.holdRelease,true)}. The check hold frees up existing cash. There’s no second deposit.</p>}
     <p>The bank already deducted these checks. The forecast matches them to the issued payments by amount and timing. Confirm the payees in QuickBooks.</p>
     <Metric label="Two owner checks" value={-record.owner}/>
     <Metric label="Project check" value={-record.issued}/>
     <details><summary>Why the books differ · {money(record.book-record.current)}</summary>
      <Metric label="Checking in the books" value={record.book}/>
      {record.rows.filter(r=>r[2]!==r[3]).map(([when,name,bank,book],i)=>
       <Metric key={i} label={stamp(when)+" · "+name+(bank===null?" · Books only":" · Bank only")} value={(bank??0)-(book??0)}/>)}
      <Metric label="Checking at bank" value={record.current}/>
      <p>These entries explain the difference. Confirm the deposits, payees and transfers before posting. Credit card amounts still need review.</p>
      <Metric label="Separate wallet in books" value={record.other}/>
     </details>
   </section>}
   <section className="md-block">
   <h3>What the cash needs to cover</h3>
   <p>These amounts reduce what’s available to spend. Savings count once.</p>
   {record&&!d.bankPreview&&<Metric label="Available before commitments" value={planningCash(d)}/>}
   <Metric label="Customer funds protected" value={f.customerFunds.opening}/>
   <Metric label="Savings and tax protection" value={f.protectedToday}/>
   <Metric label="Unpaid bills" value={d.ap}/><Metric label="Credit cards" value={d.cards}/>
   <Metric label="Payroll and taxes due" value={d.taxDue}/><Metric label="Other upcoming commitments" value={f.plannedHolds}/>
   <Metric label="After current commitments" value={f.free}/>
   <div className="md-total"><Metric label="Safe to spend now" value={view.available??"Needs review"}/></div>
   {view.available===0&&<p>{f.free<=0?"Current obligations already use the available balance.":limit.usable<=0?"Protected funds and the minimum limit spending on "+stamp(limit.date,true)+".":"The forward cash check leaves no room for extra spending."}</p>}
   <p>Safe to spend is extra money left after protecting customer deposits, bills, taxes, payroll and your minimum balance through {stamp(f.end,true)}.</p>
   {view.available===null&&<p role="status">{preview||d.bankPreview?"This is a preview. Return to the saved plan to check spending.":"Review the forecast and verify bank activity before spending."}</p>}
   {view.problems.length>0&&<ul>{view.problems.map((p,i)=><li key={i}>{p}</li>)}</ul>}
   <div className="cp-actions"><button onClick={()=>navigate("cash-checks")}>Verify balances</button><button onClick={()=>navigate("reserves")}>Reserve plan</button><button onClick={()=>navigate("cfo-method")}>CFO calculations</button></div>
   </section>
   <section className="md-block">
   <h3>Bank activity this month</h3>
   {activity?.partial||!activity?<p>Full activity unavailable. Check QuickBooks before relying on the opening cash.</p>:<><p>QuickBooks already includes these posted payments and deposits.</p>{activity.items.map(m=><Metric key={m.id} label={stamp(m.date)+" · "+m.label} value={m.amount}/>)}
     {!activity.items.length&&<p>No posted income or payments this month.</p>}
     <h3>Between P5 accounts</h3>
     <p>Internal transfers change where P5 keeps cash. They don’t count as money in or money out.</p>
     {activity.transfers?.map(t=><Metric key={t.id} label={stamp(t.date)+" · "+(accountNames.get(t.from)??"P5 account")+" → "+(accountNames.get(t.to)??"P5 account")} value={t.amount}/>)}
     {activity.transfers&&!activity.transfers.length&&<p>No internal transfers recorded this month.</p>}</>}
   </section>
 </div>;
 if(focus==="Lowest cash after savings"){
   const trail=traceCashLow(view,low);
   if(!trail)return <div className="md-sheet">
     <p role="alert">These payments don’t match the cash balance. Check the forecast before using this amount.</p>
     <button onClick={()=>navigate("cash-checks")}>Verify balances</button>
   </div>;
   const known=savings.tax!==null&&savings.operating!==null;
   const minimum=view.minimumSet?view.policy.minimum:0;
   const entries=(list:Move[])=>list.map(m=><div key={m.id} className="md-entry">
     <small>{paymentOrigin(m)}</small>{items([m])}
   </div>);
   return <div className="md-sheet md-trail">
     <div className={"md-total"+(low.short?" md-out":" md-neutral")}>
       <Metric label={(preview||d.bankPreview?"Preview":"Estimated low")+" · "+stamp(low.date,true)} value={low.outside}/>
     </div>
     {!known&&<p className="md-check" role="alert">The savings balances need verification. Treat this low as an estimate.</p>}
     <p className={!d.connected||!d.fresh||!!d.integrityChecks?.length?"md-check":undefined}>{startingCash}</p>
     <p>Payments may clear before deposits on the same day. We deduct both required reserves even when transfers fall behind. A gap shows how much extra cash the plan needs.</p>
   <section className="md-block">
     <h3>Before deposits on {stamp(low.date)}</h3>
     <Metric label={"Opening on "+stamp(low.date)} value={low.opening}/>
     <Metric label="Payments due" value={-low.outgoing}/>
     <Metric label="Bank before deposits" value={low.low}/>
     {low.restricted>0&&<Metric label="Holds and unmatched deposits" value={-low.restricted}/>}
     {known?<><Metric label="Less tax savings" value={-low.plannedTax}/>
       <Metric label="Less operating savings" value={-low.plannedOperating}/></>:
       <Metric label="Estimated savings" value={low.outside-low.low+low.restricted}/>}
     <div className={"md-total"+(low.short?" md-out":" md-neutral")}><Metric label="Cash after savings" value={low.outside}/></div>
     {minimum>0&&<Metric label="Minimum to keep" value={minimum}/>}
     {low.short>0&&<Metric label={minimum?"Needed to keep minimum":"Gap to $0"} value={low.short}/>}
     {!view.minimumSet&&<p>No minimum balance is set. This forecast checks for cash below $0.</p>}
   </section>
   <section className="md-block">
     <h3>Payments on {stamp(low.date)}</h3>
     {trail.payments.length?entries(trail.payments):<p>No payments due. The low reflects the opening balance and savings.</p>}
     {trail.end&&<details className="md-group md-earlier">
       <summary><span>How the day started<small>{stamp(trail.start)}{trail.end!==trail.start&&" to "+stamp(trail.end)}</small></span><b>{money(low.opening)}</b></summary>
       <div className="md-body">
         <Metric label={"Opening on "+stamp(trail.start)} value={trail.opening}/>
         <Metric label="Money in" value={trail.received}/>
         <Metric label="Money out" value={-trail.paid}/>
         <Metric label={"Bank at close on "+stamp(trail.end)} value={low.opening}/>
         {trail.dates.map(p=><details className="md-group" key={p.date}>
           <summary><span>{stamp(p.date)}<small>Bank at close</small></span><b>{money(p.cash)}</b></summary>
           <div className="md-steps">
             <Metric label="Opening bank balance" value={p.opening}/>
             {entries(p.items.filter(m=>m.amount<0))}
             <Metric label="Bank before deposits" value={p.low}/>
             {entries(p.items.filter(m=>m.amount>0))}
             <Metric label="Bank at close" value={p.cash}/>
             {p.budgetTax>0&&<Metric label="Required for taxes" value={p.budgetTax}/>}
             {p.budgetOperating>0&&<Metric label="Required for operations" value={p.budgetOperating}/>}
             {p.restricted>0&&<Metric label="Holds and unmatched deposits" value={-p.restricted}/>}
             <Metric label={known?"Low after savings":"Estimated low after savings"} value={p.outside}/>
           </div>
         </details>)}
       </div>
     </details>}
   </section>
   <section className="md-block">
     <h3>After deposits on {stamp(low.date)}</h3>
     {trail.deposits.length?entries(trail.deposits):<p>No deposits expected on this date.</p>}
     <Metric label="Money in" value={low.incoming}/>
     <Metric label="Bank at close" value={low.cash}/>
     <Metric label="Closing cash after savings" value={trail.after}/>
     {!!low.short&&<p>{trail.recovered?
       "The next full day at or above "+money(minimum)+" after savings is "+stamp(trail.recovered,true)+".":
       "No later full day stays at or above "+money(minimum)+" after savings in this forecast."}</p>}
   </section>
     <button onClick={()=>navigate("reserves")}>Review transfers</button>
   </div>;
 }
 if(inflow||outflow)return <div className="md-sheet">{breakdown(inflow)}
   <div className="cp-actions"><button onClick={()=>navigate("timing")}>Edit payments</button>
   <button onClick={()=>navigate("reserves")}>See savings separately</button></div></div>;
 const history=<div className="md-history">
   <h3>Daily balances by week</h3>
   <p>Open a week to check the daily lowest cash after savings, closing bank cash and scheduled payments.</p>
   {group(row.points,"week").map(w=><details className="md-group" key={w.start} open={focus==="Days and weeks"&&row.points.length<20||undefined}>
      <summary><span>{stamp(w.start)} to {stamp(w.end)}</span><b><small>Closing cash</small>{money(w.closing)}</b></summary>
      <div className="md-body">
        {w.points.map(p=><div className="md-day" key={p.date}>
          <h4>{stamp(p.date,true)}</h4>
          <Metric label="Lowest cash after savings" value={p.outside}/>
          <Metric label="Closing cash" value={p.cash}/>
          {p.items.length>0&&items(p.items)}
        </div>)}
      </div>
   </details>)}
 </div>;
 const annual=row.start.slice(0,7)!==row.end.slice(0,7);
 return <div className="md-sheet">
   <p>{startingCash}</p>
   {annual?<MapYear row={row} f={f} scope={scope} credits={credits}/>:<>
   <section className="md-block">
   <h3>How the forecast changes</h3>
   <Metric label={"Opening on "+stamp(row.start,true)} value={row.opening}/>
   <Metric label="+ Money in" value={row.incoming}/>
   <Metric label="− Money out" value={row.outgoing}/>
   <div className="md-total"><Metric label={"Closing on "+stamp(row.end,true)} value={row.closing}/></div>
   <Metric label="Net change (in − out)" value={row.net}/>
   <p>The closing balance becomes the next period’s opening balance.</p></section></>}
   {focus==="Days and weeks"&&history}
   {split}
   {reserves}
   <div className="md-columns">{breakdown(true)}{breakdown(false)}</div>
   {focus!=="Days and weeks"&&history}
 </div>;
}
