"use client";
import {workingBack,fundingSteps} from "./controls.ts";
import {useState} from "react";
import {money,sum,day,type Snapshot,type Forecast,type Move} from "./model.ts";
import {stamp} from "./FlowChart.tsx";
import type {DecisionReport} from "./cfo.ts";
import "./decisions.css";
import {InfoTip} from "../../InfoTip.tsx";

const label=(s:string)=>new Date(s+"T12:00:00Z").toLocaleDateString("en-US",{month:"short",year:"numeric",timeZone:"UTC"});
const amount=(v:number)=> <span className={v<0?"cp-bad":undefined}>{money(v)}</span>;
const fund=(v:number)=>v<0?money(-v)+" short":money(v)+" left";
type Target="Income"|"Calendar"|"Costs"|"Jobs"|"Plans"|"Forecast";
type Props={onDelay?:(n:0|30|60|90)=>void;minimum?:number;combined?:boolean;d:Snapshot;f:Forecast;report:DecisionReport;go:(to:Target)=>void;name:string;items:(list:Move[])=>React.ReactNode};
export function DecisionBoard({onDelay,minimum=0,combined=false,d,f,report:r,go,name,items}:Props){
 const [stress,toggle]=useState(false);
 const blocked=r.issues.length>0,books=d.accounts.length>0&&!!d.sync;
 const {expected,late,delay,earnings}=r;
 const test=onDelay?!!d.selectedDelay:stress&&!!delay.moves.length;
 const view=test?late:expected;
 const low=view.least,first=view.first;
 const [lead,setLead]=useState(5);
 const steps=fundingSteps(view.daily.filter(p=>p.date<=r.through),minimum,lead,test?d.selectedDelay||30:0);
 const tight=steps[0];
 const largest=steps.at(-1);
 const bankRisk=view.firstBank;
 const bankDeadline=bankRisk?fundingSteps([bankRisk],minimum,lead,test?d.selectedDelay||30:0)[0]:undefined;
 const next=r.paydays[0];
 const rows=test?delay.events:f.events;
 const dated=test?rows.filter(m=>m.date>=f.start&&m.date<=day(f.start,29)):r.dated;
 const receipt=dated.find(m=>m.amount>0&&["Invoice","Client payment","Lender draw"].includes(m.kind));
 const outgoing=dated.filter(m=>m.amount<0);
 const imminent=outgoing.filter(m=>m.date<=day(f.start,6));
 const due=outgoing.find(m=>m.committed||m.source==="QuickBooks"||m.source==="Reserve hold");
 const actions:{by?:string;impact?:number;title:string;body:string;link:string;href:string}[]=[];
 if(!d.fresh||!books||!d.connected||!!d.integrityChecks?.length)actions.push({title:"Check QuickBooks first",body:d.integrityChecks?.[0]??"Refresh the balances, payments and job costs before making a decision.",link:"See what needs a check",href:"#cash-checks",by:d.today,impact:Number.MAX_SAFE_INTEGER});
 if(expected.unmatched)actions.push({by:d.today,impact:expected.unmatched,title:"Protect "+money(expected.unmatched)+" for customers",body:"Confirm work completed and remaining costs by job. Until then, this amount stays set aside throughout the forecast.",href:"#cfo-holds",link:"See job amounts"});
 if(tight){
   const lateNow=tight.clear<d.today;
   const purpose=tight.bankOnly>0?"Bank could be short "+money(tight.bankOnly):"Check "+money(tight.needed)+" set aside";
   const timing=lateNow?"Check cleared funds and unpaid bills now. ":("Funds need to clear by "+stamp(tight.clear)+". ");
   actions.push({by:tight.clear,impact:tight.needed,title:purpose+(tight.date===d.today?" today":" on "+stamp(tight.date)),
     body:timing+(tight.bankOnly?"Confirm funding before committing to more work.":"This is a gap after protecting jobs, taxes and the operating minimum. The bank still covers that day’s bills."),href:"#cfo-fund",link:"See the payments"});
 }else if(view.firstBank||first){
   const risk=first??view.firstBank!;
   const bank=risk.bankLow<0;
   actions.push({by:workingBack(risk.date,1),impact:-risk.low,title:"Arrange "+money(-risk.low)+" before "+stamp(risk.date),
    body:(bank?"The bank may go negative. ":"Paying bills would use job or tax money. ")+"Confirm an earned draw or arrange funding before scheduling more work.",href:"#cfo-months",link:"Check dates"});
 }
 if(!tight&&view.firstGoal)actions.push({by:workingBack(view.firstGoal.date,1),impact:-view.firstGoal.ownRoom,title:workingBack(view.firstGoal.date,1)<d.today?"Review savings today":"Keep savings on track by "+stamp(workingBack(view.firstGoal.date,1)),
   body:"We need "+money(-view.firstGoal.ownRoom)+" more before "+stamp(view.firstGoal.date)+". The largest gap to goal is "+money(-view.gap.ownRoom)+" on "+stamp(view.gap.date)+".",link:"Check savings",href:"#cfo-method"});
 if(d.overdue)actions.push({by:d.today,impact:d.overdue,title:"Follow up on "+money(d.overdue)+" past due",body:"Check what has cleared. Get a payment date for each remaining invoice.",href:"/admin/finance/customers",link:"Review invoices"});
 if(due)actions.push({by:due.date,impact:-due.amount,title:"Verify "+money(-due.amount)+" by "+stamp(due.date),body:due.label+". Match issued checks before paying again.",href:"#cfo-bills",link:"Upcoming payments"});
 if(receipt)actions.push({by:receipt.date,impact:receipt.amount,title:"Confirm "+money(receipt.amount)+" by "+stamp(receipt.date),body:receipt.label+". Confirm the milestone and who receives the money.",href:"#cfo-bills",link:"Check the schedule"});
 if(blocked)actions.push({title:"Resolve the first open check",body:r.issues[0],link:"Review checks",href:"#cfo-method"});
 if(!actions.length)actions.push({title:"Review the next month",body:"Check for missing payments or bills before approving a new cost.",href:"#cfo-bills",link:"Check payments"});
 actions.sort((a,b)=>(a.by??"9999").localeCompare(b.by??"9999")||(b.impact??0)-(a.impact??0));
 const more=actions.slice(3);
 const urgent=more.filter(a=>a.by&&a.by<=d.today).length;
 const card=(a:typeof actions[number])=><li key={a.title}><div><strong>{a.title}</strong><small>{a.body}</small></div><a href={a.href}>{a.link}</a></li>;
 const held=view.yearEnd;
 const gate=blocked||r.safe<=0;
 return <section className="cfo" aria-label="CFO decision board">
  <div className="cfo-hero">
   <div className="cfo-meta"><strong>{gate?"Hold extra spending":"Room for a new cost"}</strong><span>{name}</span></div>
   <div className="cfo-cards">
    <div className="pg-metric"><a href="#cfo-now"><span>Cash in QuickBooks</span><b>{books?money(d.bank):"Check bank"}</b><small>{r.issues.some(i=>i.startsWith("Compare bank"))?"Check against the bank":"Book balance"}</small></a><InfoTip term="Cash in QuickBooks">All bank balances recorded in the books. Pending transactions can change what has actually cleared.</InfoTip></div>
    <div className="pg-metric"><a href="#cfo-now"><span>After commitments</span><b>{books?money(f.free):"Check bank"}</b><small>{f.free<0?"More is spoken for than we have":"Today, after setting money aside"}</small></a><InfoTip term="After commitments">Bank cash less money already set aside. A negative amount here means more is promised than we have. Check the bank balance separately.</InfoTip></div>
    <div className="pg-metric"><a href="#cfo-method"><span>Extra we can spend</span><b>{blocked?"Check first":money(r.safe)}</b><small>{blocked?"Waiting on checks":"After both timing tests"}</small></a><InfoTip term="Extra we can spend">The most the forecast leaves after protecting obligations and testing late payments. Check first means some inputs still need review.</InfoTip></div>
    <div className="pg-metric"><a href="#cfo-pay"><span>Next owner pay</span><b>{next?money(next.pay):"Check plan"}</b><small>{next?stamp(next.date)+" · both, planned":"No scheduled owner pay"}</small></a><InfoTip term="Next owner pay">Both owners together on the next planned date. This forecast never sends a payment.</InfoTip></div>
   </div>
  </div>
  <div className="cfo-main">
   <div className="cfo-title"><h2>What to do first</h2>{!combined&&<a href="#advisor">Ask the CFO</a>}</div>
   <ol>{actions.slice(0,3).map(card)}</ol>
   {more.length>0&&<details><summary>{more.length} more actions{urgent?" · "+urgent+" need attention today":""}</summary><ol start={4}>{more.map(card)}</ol></details>}
   <div className="cfo-title"><h3>Can we cover the next year?</h3>
    <div className="cfo-tabs"><button type="button" aria-pressed={!test} onClick={()=>onDelay?onDelay(0):toggle(false)}>Plan</button>
     <button type="button" disabled={!delay.moves.length} aria-pressed={test&&(!onDelay||d.selectedDelay===30)} onClick={()=>onDelay?onDelay(30):toggle(true)}>ICCU 30 days late</button>
     {onDelay&&([60,90] as const).map(days=><button type="button" key={days} disabled={!delay.moves.length} aria-pressed={d.selectedDelay===days} onClick={()=>onDelay(days)}>{days} days late</button>)}</div></div>
   <small>{test?"Only the listed payments move. Bills stay put. Check the payer before relying on these dates.":"All future dates are estimates. Bills go out before deposits arrive."}</small>
   <div className="cfo-pair" aria-live="polite">
    <div className="pg-metric"><a href="#cfo-months"><span>After job money and taxes</span><b>{books?fund(low.low):"Check bank"}</b><small>Tightest day · {stamp(low.date)}</small></a><InfoTip term="After job money and taxes">The tightest point before deposits, after setting aside customer money and taxes. It can be negative while the bank is still positive.</InfoTip></div>
    <a href="#cfo-months"><span>Savings at {stamp(held.date)}</span><b>{books?fund(held.left):"Check bank"}</b><small>Goal {money(held.goal)}{f.stretch?" · stretch "+money(f.stretch):""} · after loan hold</small></a>
   </div>
   {books&&<p>{view.firstBank?"Bank could go negative on "+stamp(view.firstBank.date)+". ":"The modeled bank balance stays above or at zero. "}{first?"We could need customer or tax money as early as "+stamp(first.date)+". ":""}{view.firstGoal?"Savings could fall behind on "+stamp(view.firstGoal.date)+".":""}</p>}
   {books&&bankRisk&&bankDeadline&&<details id="cfo-bank-risk">
    <summary>When could we run out? {stamp(bankRisk.date)} · {money(-bankRisk.bankLow)} short</summary>
    <p>We start that day with {money(bankRisk.bankLow+bankRisk.outflow)}. Bills and planned payments of {money(bankRisk.outflow)} leave {amount(bankRisk.bankLow)} before deposits. We expect {money(bankRisk.inflow)} later that day.</p>
    <p>{bankDeadline.clear<d.today?"Check cleared funds now.":"Have at least "+money(bankDeadline.bankOnly)+" more cleared by "+stamp(bankDeadline.clear)+" to reach zero."} {bankDeadline.invoice<d.today?"The estimated submission date has passed. Verify funding or agree on different terms now.":"If an earned draw can cover it, submit by "+stamp(bankDeadline.invoice)+". Allow "+lead+" working days"+(test?" plus the "+(d.selectedDelay||30)+"-day delay":"")+"."} Confirm the milestone and terms before starting the work.</p>
    <small>Protecting project money, taxes and the operating minimum raises the total needed that day to {money(bankDeadline.needed)}. This already includes the bank shortage. The largest bank shortage over the next year is {money(-view.bankLow.bankLow)} on {stamp(view.bankLow.date)}.</small>
    {rows.filter(m=>m.date===bankRisk.date&&m.amount<0).sort((a,b)=>a.amount-b.amount).map(m=><div className="cp-line" key={m.id}><span>{m.label}<small>{m.job?f.jobs.find(j=>j.id===m.job)?.name||"Check job":"Company"} · {m.estimated?"Estimated amount":"Check payment date"}</small></span>{amount(m.amount)}</div>)}
    <button type="button" onClick={()=>go("Calendar")}>Check payment dates</button>
   </details>}
   {tight&&largest&&<details id="cfo-fund"><summary>How to cover the shortfall · up to {money(largest.needed)} {largest.clear<d.today?"needed now":"by "+stamp(largest.clear)}</summary>
    <p>We pay bills before deposits each day. Each row shows the extra cleared money we would need if earlier gaps were covered and the funds stayed available. Moving a draw earlier also removes it from its old date. Test the move before relying on it.</p>
    <label>Working days for inspection, approval and payment<input type="number" min="0" max="90" value={lead} onChange={e=>setLead(Math.min(90,Math.max(0,Math.floor(Number(e.target.value)))))}/></label>
    <small>Planning estimate only. {test?"Also allows "+(d.selectedDelay||30)+" calendar days for the lender. ":""}The operating minimum of {money(minimum)} counts toward savings. The goal column includes savings and loan protection. Do not add the columns together.</small>
    {steps.map(p=><details key={p.date}><summary>{stamp(p.date)} · {money(p.extra)} more {p.clear<d.today?"needed now":"by "+stamp(p.clear)}</summary>
      <p>{p.invoice<d.today?"The "+stamp(p.invoice)+" submission date has passed. Confirm cleared funds or agree on new terms before committing.":"To rely on a draw, meet the milestone and submit by "+stamp(p.invoice)+"."}</p>
      <p>Bank gap {money(p.bankOnly)} · including job money, taxes and minimum {money(p.needed)} · including goal {money(p.goal)}</p>
      {rows.filter(m=>m.date===p.date&&m.amount<0).sort((a,b)=>a.amount-b.amount).map(m=><div className="cp-line" key={m.id}><span>{m.label}</span>{amount(m.amount)}</div>)}
    </details>)}
   </details>}
   <details id="cfo-months"><summary>Every month, including the next quarter</summary><div data-guide-return=""/>
    <small>{test?"ICCU delay test":"Selected plan"} · {stamp(f.start)} to {stamp(view.end.date)}. First and last months may be partial. Open a month to check the math. Pay is already in money out.</small>
    <div className="cfo-month cfo-head"><span>Month</span><span>In</span><span>Out</span><span>Bank at end</span><span>Ours at end</span></div>
    {view.monthly.map(m=><details key={m.date} className="cfo-line">
     <summary><span className="cfo-month"><strong>{label(m.date)}</strong>{amount(m.inflow)}{amount(m.outflow)}{amount(m.bank)}{amount(m.left)}</span></summary>
     <p>{money(m.bank)} in the bank less {money(m.jobMoney)} for jobs, {money(m.tax)} for taxes and {money(m.debt)} of financing without a marked principal payment leaves {amount(m.left)} at close. Savings goal {money(m.goal)}.</p>
     <p>Owner pay {money(m.pay)}. Tightest point after job money and taxes, including credit, {fund(m.low)}.</p>
     {test?rows.filter(mv=>mv.date<=m.date&&mv.date.startsWith(m.date.slice(0,7))).map(mv=><div key={mv.id} className="cp-line"><span>{stamp(mv.date,false)} · {mv.label}</span>{amount(mv.amount)}</div>):items(rows.filter(mv=>mv.date<=m.date&&mv.date.startsWith(m.date.slice(0,7))))}
    </details>)}
    <p>“Ours at end” includes savings but excludes customer money, estimated tax and borrowed principal. A negative amount can mean reliance on borrowing even when the bank stays positive.</p>
   </details>
   <details id="cfo-compare"><summary>What changes if ICCU pays late?</summary><div data-guide-return=""/>
    {books&&delay.changed.length>0&&<>
      <p>Bank balance before setting money aside · {d.selectedDelay||30} days late. Each row compares the same dates. Open a month for the lowest balance before deposits.</p>
      {expected.monthly.map((m,i)=>{
        const other=late.monthly[i];
        if(!other||other.date!==m.date)return <p key={m.date}>Check the dates for {label(m.date)}.</p>;
        return <details key={m.date}><summary>{label(m.date)} · {money(m.bank)} planned · {money(other.bank)} if late</summary>
          <p>Before deposits, the bank could get down to {money(m.bankLow)} as planned or {money(other.bankLow)} if late. With the delay, we expect {money(other.inflow)} in and {money(other.outflow)} out.</p>
          <small>Through {stamp(other.date)}. With the delay, after job funds, taxes and borrowing, {fund(other.left)}. Savings goal {money(other.goal)}.</small>
        </details>;
      })}
    </>}
    <p>Over 12 months the smallest amount after job and tax holds is {fund(expected.least.low)} as planned{delay.moves.length?" and "+fund(late.least.low)+" with the delay":""}. We use the planned date and count any delay already included only once.</p>
    {delay.warnings.map(w=><p key={w}>{w}</p>)}
    {delay.moves.map(m=><div key={m.id} className="cp-line"><span>{m.label}<small>{stamp(m.date)} to {stamp(delay.arrival(m))}</small></span>{amount(m.amount)}</div>)}
   </details>
   <details id="cfo-now"><summary>What’s already spoken for?</summary>
    {d.accounts.map((a,i)=><div className="cp-line" key={i}><span>{a.name}</span>{amount(a.balance)}</div>)}
    {([["Customer money",f.customerFunds.opening],["Bills",d.ap],["Credit cards",d.cards],["Tax and payroll due",d.taxDue],["Current tax reserve",d.tax],["Protected savings",f.protectedToday-d.tax],["Other commitments within 30 days",f.plannedHolds]] as const).map(([k,n])=><div className="cp-line" key={k}><span>{k}</span>{amount(-n)}</div>)}
    <details id="cfo-holds"><summary>Which jobs have money set aside?</summary>
     <p>For each job we compare two estimates. One uses collections less the work earned based on recorded costs. The other uses the remaining advance. We set aside the larger amount for that job. We then check the total against the company records.</p>
     {view.jobHolds.map(j=><div className="cp-line" key={j.id}><span>{j.name}
      <small>{money(j.collected)} collected · {money(j.earned)} estimated earned · {money(j.held)} by job calculation · {money(j.advance)} advance balance</small>
      <small>{j.scheduled?money(j.mapped)+" in the release schedule. ":""}{j.unmapped||!j.scheduled?"Verify work completed and when funds can be used.":""}</small></span><strong>{money(j.amount)} protected</strong></div>)}
     <p>The jobs add up to {money(f.customerFunds.subtotal)}. The company check adds {money(f.customerFunds.unassigned)} beyond that. We protect {money(f.customerFunds.opening)} in total, including {money(view.unmatched)} without a matched schedule. This estimate changes when costs or advances are recorded. It is not another bill.</p>
     <button type="button" onClick={()=>go("Jobs")}>Review jobs</button>
    </details>
    {view.daily[0]&&<details><summary>Why can today’s warning be different?</summary>
      <p>The figure above subtracts commitments from the opening balance. The daily check uses the payments on today’s calendar and the tax estimate for this month. These checks overlap. Do not add them.</p>
      <p>{money(d.bank)} at the start less {money(view.daily[0].outflow)} going out leaves {amount(view.daily[0].bankLow)} before deposits. Set aside {money(view.check.daily[0]?.held??0)} for jobs and {money(view.daily[0].tax)} for tax. We also check what’s left after deposits and any new job holds.</p>
      <p>The smaller amount is {amount(view.daily[0].low)}. With an operating minimum of {money(minimum)}, {view.daily[0].low<minimum?"we need "+money(minimum-view.daily[0].low)+" more to protect it.":"the minimum is covered today."}</p>
    </details>}
    {!combined&&<a href="#cash-proof">Check bank and card balances</a>}
    <p>Bank less these amounts leaves {amount(f.free)}. Longer-term payments can reduce this further. Undeposited funds are excluded.</p>
   </details>
   <details id="cfo-bills"><summary>Next 30 days · {money(-sum(imminent))} going out this week</summary>
    <p>{test?"ICCU delay preview.":"Planned dates."} A matching QuickBooks payment replaces a forecast item. Confirm anything unclear before paying.</p>{test?dated.map(m=><div key={m.id} className="cp-line"><span>{stamp(m.date)} · {m.label}</span>{amount(m.amount)}</div>):items(dated)}
   </details>
   <details id="cfo-pay"><summary>What can we pay ourselves?</summary>
    <p>Both owners combined. The limit tests 91 days starting on each payday, including other scheduled pay, job costs, taxes, financing, savings and the ICCU delay. It estimates how much of this planned amount fits. Earned pay must still be paid.</p>
    {blocked&&<p className="cp-bad">No new pay recommendation until the checks clear. {r.issues[0]} <a href="#cfo-method">See all checks</a>.</p>}
    {r.paydays.map(p=><div className="cp-line" key={p.date}><span>{stamp(p.date)} · {money(p.pay)} planned<small>{p.tight.ownRoom<0?money(-p.tight.ownRoom)+" below goal on "+stamp(p.tight.date):"Covers the modeled savings goal"}</small></span><b>{p.capacity===null?"Review":money(p.capacity)+" fits"}</b></div>)}
    {f.operatingBudget?.annual?<details><summary>Owner targets and payments in QuickBooks</summary>
     {[...new Set([d.today.slice(0,4),f.operatingBudget.payday.slice(0,4)])].filter(year=>year>=f.operatingBudget!.payday.slice(0,4)).map(year=>{
       const rows=f.payLedger.filter(row=>row.date.startsWith(year));
       const total=f.operatingBudget!.annual;
       return <div key={year}><b>{year} · {rows.length} dates in this forecast</b>
        {["Nick","Other owner"].map((owner,i)=>{
          const goal=i?total-Math.floor(total/2):Math.floor(total/2);
          const posted=(d.ownerPayPosted??[]).filter(x=>x.owner===owner&&x.date.startsWith(year)&&x.date>=f.operatingBudget!.payday).reduce((s,x)=>s+x.amount,0);
          return <p key={owner}>{owner} · {money(goal)} goal · {money(posted)} in posted draws · {money(Math.abs(goal-posted))} {goal>=posted?"left to reach goal":"above goal"}</p>;
        })}
        <small>Check pay from other sources before making up any difference. Bank clearance is separate.</small>
        {rows.map(row=><div key={row.date} className="cp-line"><span>{stamp(row.effective)} · {row.deferred?"Deferred":row.withheld?"Review missed pay":"Planned"}<small>{row.checks.map(x=>x.owner+" "+money(x.amount)).join(" · ")||"No linked draw"}</small></span><span>{money(row.target)} for both</span></div>)}
       </div>
     })}</details>:null}
    <button onClick={()=>go("Costs")}>Review pay and overhead</button>
   </details>
   <details><summary>Profit and P5 labor · {earnings.missingEarnings.length?"Partial estimate":money(earnings.before)+" before overhead"}</summary>
    <p>Through {stamp(r.through)}, {money(earnings.profit)} job profit plus {money(earnings.office)} in P5 labor gives {amount(earnings.before)}. Labor is already in the client price. We count pay once.</p>
    <p>Add {money(earnings.other)} in other income and subtract {money(earnings.expenses)} in business costs to get {amount(earnings.net)} before income taxes.</p>
    {(!earnings.earningsComplete||earnings.issues.length>0)&&<small>Planning subtotal only. Open Income to check pending jobs and missing amounts.</small>}
    <button onClick={()=>go("Income")}>Check each project</button>
   </details>
   <details id="cfo-method"><summary>How much more work do we need?</summary><div data-guide-return=""/>
    <p>We compare both schedules through {stamp(view.end.date)}. {r.risk.ownRoom<0?"The largest shortfall against savings is "+money(-r.risk.ownRoom)+" on "+stamp(r.risk.date)+".":"Both schedules meet the modeled savings floor."}</p>
    {r.sales!==null&&r.sales>0&&<p>At {r.gross}% contribution and a {Number(((d.taxBasis?.rate??0)*100).toFixed(2))}% tax hold, that takes about {money(r.sales)} of extra paid work. This assumes bills are covered as work progresses. Near-term gaps may require funding before new work can pay.</p>}
    <p>Extra spending cannot exceed the smaller of today’s available cash and the cushion across both schedules. We also check bank lows in the full plan. Any unresolved check pauses that recommendation.</p>
    <p>The tax estimate starts at {money(d.tax)}. {d.taxBasis?"Each month we protect "+Number((d.taxBasis.rate*100).toFixed(2))+"% of positive cumulative operating income if it increases this year’s estimate. We hold prior years separately pending review.":"No verified rate for future income. Check tax settings."} At {stamp(r.through)}, we hold {money(held.tax)}. This is a planning estimate. Linked tax payments reduce the opening hold on their scheduled dates.</p>
    {r.issues.length>0&&<ul>{r.issues.map(msg=><li key={msg}>{msg}</li>)}</ul>}
    <div className="cp-actions"><a href={combined?"/admin/finance/data-quality":"#cf-review"}>See open checks</a><button onClick={()=>go("Plans")}>Review assumptions</button></div>
   </details>
  </div>
 </section>;
}
