"use client";
import {workingBack,fundingSteps} from "./controls.ts";
import {useState} from "react";
import {money,sum,day,type Snapshot,type Forecast,type Move} from "./model.ts";
import {ownerPaySplit,type PaySplit} from "./job-planning.ts";
import {stamp} from "./FlowChart.tsx";
import type {DecisionReport} from "./cfo.ts";
import "./decisions.css";
import {InfoTip} from "../../InfoTip.tsx";
import {MonthlyMoney} from "./MonthlyMoney.tsx";
const amount=(v:number)=> <span className={v<0?"cp-bad":undefined}>{money(v)}</span>;
const fund=(v:number)=>v<0?money(-v)+" short":money(v)+" left";
type Target="Income"|"Calendar"|"Costs"|"Jobs"|"Plans"|"Forecast";
type Props={minimum?:number;basePaySplits?:PaySplit[];combined?:boolean;d:Snapshot;f:Forecast;report:DecisionReport;go:(to:Target)=>void;name:string;items:(list:Move[])=>React.ReactNode};
export function DecisionBoard({minimum=0,basePaySplits,combined=false,d,f,report:r,go,name,items}:Props){
 const blocked=r.issues.length>0,books=d.accounts.length>0&&!!d.sync;
 const {expected,earnings}=r;
 const view=expected;
 const low=view.least,first=view.first;
 const [lead,setLead]=useState(5);
 const steps=fundingSteps(view.daily,minimum,lead);
 const tight=steps[0];
 const largest=steps.at(-1);
 const bankRisk=view.firstBank;
 const bankDeadline=bankRisk?fundingSteps([bankRisk],minimum,lead)[0]:undefined;
 const next=r.paydays[0];
 const rows=f.events;
 const dated=r.dated;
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
    <div className="pg-metric"><a href="#cfo-method"><span>Extra we can spend</span><b>{blocked?"Check first":money(r.safe)}</b><small>{blocked?"Waiting on checks":"Using planned dates"}</small></a><InfoTip term="Extra we can spend">The most the forecast leaves after protecting obligations and the savings goal. Check first means some inputs still need review.</InfoTip></div>
    <div className="pg-metric"><a href="#cfo-pay"><span>Next owner pay</span><b>{next?money(next.pay):"Check plan"}</b><small>{next?stamp(next.date)+" · both, planned":"No scheduled owner pay"}</small></a><InfoTip term="Next owner pay">Both owners together on the next planned date. This forecast never sends a payment.</InfoTip></div>
   </div>
  </div>
 <MonthlyMoney d={d} f={f} report={r} items={items} />
  <div className="cfo-main">
   <div className="cfo-title"><h2>What to do first</h2>{!combined&&<a href="#advisor">Ask the CFO</a>}</div>
   <ol>{actions.slice(0,3).map(card)}</ol>
   {more.length>0&&<details><summary>{more.length} more actions{urgent?" · "+urgent+" need attention today":""}</summary><ol start={4}>{more.map(card)}</ol></details>}
   <div className="cfo-title"><h3>Can we cover the next year?</h3></div>
   <small>Planned dates. We count bills before deposits on the same day.</small>
   <div className="cfo-pair" aria-live="polite">
    <div className="pg-metric"><a href="#cfo-months"><span>After job money and taxes</span><b>{books?fund(low.low):"Check bank"}</b><small>Tightest day · {stamp(low.date)}</small></a><InfoTip term="After job money and taxes">The tightest point before deposits, after setting aside customer money and taxes. It can be negative while the bank is still positive.</InfoTip></div>
    <a href="#cfo-months"><span>After holds on {stamp(held.date)}</span><b>{books?fund(held.left):"Check bank"}</b><small>Goal {money(held.goal)}{f.stretch?" · stretch "+money(f.stretch):""} · after loan hold</small></a>
   </div>
   {books&&<p>{view.firstBank?"Bank could go negative on "+stamp(view.firstBank.date)+". ":"The modeled bank balance stays above or at zero. "}{first?"We could need customer or tax money as early as "+stamp(first.date)+". ":""}{view.firstGoal?"Savings could fall behind on "+stamp(view.firstGoal.date)+".":""}</p>}
   {books&&bankRisk&&bankDeadline&&<details id="cfo-bank-risk">
    <summary>When could we run out? {stamp(bankRisk.date)} · {money(-bankRisk.bankLow)} short</summary>
    <p>We start that day with {money(bankRisk.bankLow+bankRisk.outflow)}. Bills and planned payments of {money(bankRisk.outflow)} leave {amount(bankRisk.bankLow)} before deposits. We expect {money(bankRisk.inflow)} later that day.</p>
    <p>{bankDeadline.clear<d.today?"Check cleared funds now.":"Have at least "+money(bankDeadline.bankOnly)+" more cleared by "+stamp(bankDeadline.clear)+" to reach zero."} {bankDeadline.invoice<d.today?"The estimated submission date has passed. Verify funding or agree on different terms now.":"If an earned draw can cover it, submit by "+stamp(bankDeadline.invoice)+". Allow "+lead+" working days"+"."} Confirm the milestone and terms before starting the work.</p>
    <small>Protecting project money, taxes and the operating minimum raises the total needed that day to {money(bankDeadline.needed)}. This already includes the bank shortage. The largest bank shortage over the next year is {money(-view.bankLow.bankLow)} on {stamp(view.bankLow.date)}.</small>
    {rows.filter(m=>m.date===bankRisk.date&&m.amount<0).sort((a,b)=>a.amount-b.amount).map(m=><div className="cp-line" key={m.id}><span>{m.label}<small>{m.job?f.jobs.find(j=>j.id===m.job)?.name||"Check job":"Company"} · {m.estimated?"Estimated amount":"Check payment date"}</small></span>{amount(m.amount)}</div>)}
    <button type="button" onClick={()=>go("Calendar")}>Check payment dates</button>
   </details>}
   {tight&&largest&&<details id="cfo-fund"><summary>How to cover the shortfall · up to {money(largest.needed)} {largest.clear<d.today?"needed now":"by "+stamp(largest.clear)}</summary>
    <p>We pay bills before deposits each day. Each row shows the extra cleared money we would need if earlier gaps were covered and the funds stayed available. Moving a draw earlier also removes it from its old date. Test the move before relying on it.</p>
    <label>Working days for inspection, approval and payment<input type="number" min="0" max="90" value={lead} onChange={e=>setLead(Math.min(90,Math.max(0,Math.floor(Number(e.target.value)))))}/></label>
    <small>Planning estimate only. The operating minimum of {money(minimum)} counts toward savings. The goal column includes savings and loan protection. Do not add the columns together.</small>
    {steps.map(p=><details key={p.date}><summary>{stamp(p.date)} · {money(p.extra)} more {p.clear<d.today?"needed now":"by "+stamp(p.clear)}</summary>
      <p>{p.invoice<d.today?"The "+stamp(p.invoice)+" submission date has passed. Confirm cleared funds or agree on new terms before committing.":"To rely on a draw, meet the milestone and submit by "+stamp(p.invoice)+"."}</p>
      <p>Bank gap {money(p.bankOnly)} · including job money, taxes and minimum {money(p.needed)} · including goal {money(p.goal)}</p>
      {rows.filter(m=>m.date===p.date&&m.amount<0).sort((a,b)=>a.amount-b.amount).map(m=><div className="cp-line" key={m.id}><span>{m.label}</span>{amount(m.amount)}</div>)}
    </details>)}
   </details>}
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
    <p>A matching QuickBooks payment replaces a forecast item. Confirm anything unclear before paying.</p>{items(dated)}
   </details>
   <details id="cfo-pay"><summary>What can we pay ourselves?</summary>
    <p>Both owners combined. The limit tests 91 days starting on each payday, including other scheduled pay, job costs, taxes, financing and savings. It estimates how much of this planned amount fits. Earned pay must still be paid.</p>
    {blocked&&<p className="cp-bad">No new pay recommendation until the checks clear. {r.issues[0]} <a href="#cfo-method">See all checks</a>.</p>}
    {r.paydays.map(p=><div className="cp-line" key={p.date}><span>{stamp(p.date)} · {money(p.pay)} planned<small>{p.room<0?money(-p.room)+" below the protected balance on "+stamp(p.tight.date):"Covers the modeled savings goal"}</small></span><b>{p.capacity===null?"Review":money(p.capacity)+" fits"}</b></div>)}
    {f.operatingBudget&&f.payLedger.length>0?<details><summary>Owner targets and payments in QuickBooks</summary>
     {[...new Set(f.payLedger.map(row=>row.date.slice(0,4)))].filter(year=>year>=f.operatingBudget!.payday.slice(0,4)).map(year=>{
       const rows=f.payLedger.filter(row=>row.date.startsWith(year));
       const total=f.operatingBudget!.annual;
       const targets=rows.map(row=>ownerPaySplit(row.date,{paySplits:basePaySplits},f.scenario))
         .findLast(split=>split?.firstAnnual!==undefined&&split.secondAnnual!==undefined);
       return <div key={year}><b>{year} · {rows.length} dates in this forecast</b>
        {["Nick","Other owner"].map((owner,i)=>{
          const goal=i?(targets?.secondAnnual??total-Math.floor(total/2)):(targets?.firstAnnual??Math.floor(total/2));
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
    <DecisionMethod d={d} report={r} combined={combined} go={go}/>
   </details>
  </div>
 </section>;
}

export function DecisionMethod({d,report:r,combined,go}:Pick<Props,"d"|"report"|"combined"|"go">){
 const view=r.expected,held=view.yearEnd;
 return <>
    <p>We use planned dates through {stamp(view.end.date)}. {r.risk.ownRoom<0?"The largest shortfall against savings is "+money(-r.risk.ownRoom)+" on "+stamp(r.risk.date)+".":"The plan meets the savings goal."}</p>
    {r.sales!==null&&r.sales>0&&<p>At {r.gross}% contribution and a {Number(((d.taxBasis?.rate??0)*100).toFixed(2))}% tax hold, that takes about {money(r.sales)} of extra paid work. This assumes bills are covered as work progresses. Near-term gaps may require funding before new work can pay.</p>}
    <p>Extra spending cannot exceed the smaller of today’s available cash and the cushion on the planned dates. We also check bank lows in the full plan. Any unresolved check pauses that recommendation.</p>
    <p>The tax estimate starts at {money(d.tax)}. {d.taxBasis?"Each month we protect "+Number((d.taxBasis.rate*100).toFixed(2))+"% of positive cumulative operating income if it increases this year’s estimate. We hold prior years separately pending review.":"No verified rate for future income. Check tax settings."} At {stamp(r.through)}, we hold {money(held.tax)}. This is a planning estimate. Linked tax payments reduce the opening hold on their scheduled dates.</p>
    {r.issues.length>0&&<ul>{r.issues.map(msg=><li key={msg}>{msg}</li>)}</ul>}
    <div className="cp-actions"><a href={combined?"/admin/finance/data-quality":"#cf-review"}>See open checks</a><button onClick={()=>go("Plans")}>Review assumptions</button></div>
 </>;
}
