"use client";

import {useMemo,useState} from "react";
import {analyzeDecision,billChoices,iccuDraws,windows,type WindowName,type Decision} from "./advisor.ts";
import {drawTiming,eligibleDraws} from "./draw-timing.ts";
import {interpretQuestion} from "./interpret.ts";
import {localIntent,questionToDecision,questionWindow} from "./questions.ts";
import {money,plan,reserveSchedule,type Snapshot,type Book,type Scenario,type Mode} from "./model.ts";
import type {DecisionReport} from "./cfo.ts";
import {Stat} from "./LensDetails.tsx";
import {stamp} from "./FlowChart.tsx";

type Turn={text:string;context?:Decision;decision?:Decision;clarify?:string;engine:string};
const examples=["How much can we pay ourselves next payday?","What should we prioritize over the next 90 days?","Can we afford a $75,000 annual hire?","Could we run $10,000 a month in ads?","How much cash should we reserve?","When should we pay vendors?","How much revenue covers our overhead?","Where can we improve profit?"];
const labels={Expected:"As planned",Conservative:"If things go worse",Optimistic:"If things go better"};
const dates=(message:string)=>message.replace(/\b\d{4}-\d{2}-\d{2}\b/g,d=>{
  const date=new Date(d+"T12:00:00Z");
  return !Number.isNaN(date.getTime())&&date.toISOString().startsWith(d)?stamp(d):d;
});
const least=(cash:number)=>cash<0?"Short by "+money(-cash):money(cash)+" left";
const initial:Decision={kind:"priorities"};
export function AdvisorPanel({d,book,scenario,provisional,mode="Expected",onTest,onIncome,decision:report}:{
 d:Snapshot;book:Book;scenario?:Scenario;provisional:boolean;mode?:Mode;onTest?:(preview:Scenario)=>void;onIncome?:()=>void;decision?:DecisionReport
}){
 const [turns,save]=useState<Turn[]>([]),[text,edit]=useState(""),[ai,enable]=useState(false),[pending,wait]=useState(false);
 const [horizon,choose]=useState<WindowName>("90 days");
 const [drawId,selectDraw]=useState("");
 const [billId,selectBill]=useState("");
 const [lenderId,chooseLender]=useState("");
 const [lead,setLead]=useState([2,2,1]);
 const f=useMemo(()=>plan(d,book,"Expected",scenario),[d,book,scenario]);
 const draws=useMemo(()=>iccuDraws(f,book),[f,book]);
 const lenders=useMemo(()=>eligibleDraws(f,book),[f,book]);
 const bills=useMemo(()=>billChoices(f),[f]);
 const last=turns.at(-1);
 const decision=turns.findLast(t=>t.decision)?.decision??initial;
 const result=useMemo(()=>analyzeDecision(d,book,scenario,decision,{mode,horizon,report}),[d,book,scenario,decision,mode,horizon,report]);
 const near=result.horizons.find(r=>r.mode===mode&&r.label===horizon)!;
 const timing=useMemo(()=>report&&decision.funding?drawTiming(d,book,scenario,mode,report,decision.funding,lead[0],lead[1],lead[2],near.through):null,
    [d,book,scenario,mode,report,decision.funding,lead,near.through]);
 const blocked=provisional||result.provisional;
 const deadline=reserveSchedule(d,book.rules).reserveBuild?.finish;
 const ownerQuestion=!!last&&!last.clarify&&decision.kind==="priorities"&&(decision.payDay||/pay ourselves|pay us|owner pay|owner compensation|paycheck|payday|payroll/i.test(last.text));
 const payday=report?.paydays.find(p=>!decision.payDay||Number(p.date.slice(-2))===decision.payDay);
 const payYear=payday?.date.slice(0,4);
 const yearPay=payYear?report?.paydays.filter(p=>p.date.startsWith(payYear)).reduce((n,p)=>n+p.pay,0)??0:0;
 const recorded=payYear?(d.ownerPayPosted??[]).filter(x=>x.date.startsWith(payYear)).reduce((n,x)=>n+x.amount,0):0;
 const payGap=(book.budget?.annual??0)-yearPay-recorded+(payday&&payday.capacity!=null?payday.pay-payday.capacity:0);
 async function ask(value:string){
   const question=value.trim();
   if(!question||pending)return;
   wait(true);
   try{
    const prior=last?.context??last?.decision;
    if(/\bdraw\b/i.test(question)&&/early|earlier|when|how much|what amount|latest|how soon|clear/i.test(question)&&!/late\b|delay/i.test(question)){
      const words=new Set(question.toLowerCase().match(/[a-z0-9]+/g));
      const named=lenders.filter(m=>f.jobs.find(j=>j.id===m.job)?.name.toLowerCase().split(/[^a-z0-9]/).some(w=>w.length>=4&&words.has(w)));
      const matches=named.length===1?named:lenderId?lenders.filter(m=>m.id===lenderId&&(!named.length||named.includes(m))):[];
      const response=matches.length===1?{decision:{kind:"priorities" as const,funding:matches[0]}}:
         {clarify:"Select one dated draw in Check lender timing, then run the test."};
      save(t=>[...t.slice(-9),{text:question,...response,engine:"Local timing test"}]);
      edit("");return;
    }
    const model=ai&&!/iccu|idaho central|draw/i.test(question)&&!prior?.iccu?await interpretQuestion(question,prior?.kind).catch(()=>null):null;
    const intent=model??localIntent(question);
    const response=questionToDecision(question,intent,d.today,prior,draws,drawId,bills,billId);
    const span=questionWindow(question);
    if(span&&"decision" in response)choose(span);
    const context:Decision|undefined="decision" in response?response.decision:intent.kind==="clarify"||intent.kind==="delay"?undefined:{kind:intent.kind};
    save(t=>[...t.slice(-9),{text:question,context,...response,engine:model?"AI interpretation":ai?"AI unavailable · local interpretation":"Local interpretation"}]);
    edit("");
   }finally{wait(false)}
 }
 return <details className="fa" id="advisor">
  <summary><span>Ask the financial advisor<small>{last?.text??(blocked?"Review the plan before spending":horizon+" · "+least(near.low)+" on "+stamp(near.lowDate)+" before deposits")}</small></span></summary>
  <p>Using <b>{scenario?.name??book.base.name}</b> · {labels[mode]}. This tests the data on this page. No changes to your plan, QuickBooks or payments.</p>
  <details className="cp-detail"><summary>Questions you can ask</summary><div className="fa-examples">{examples.map(q=><button key={q} disabled={pending} onClick={()=>ask(q)}>{q}</button>)}</div></details>
  {lenders.length>0&&<details className="cp-detail"><summary>Check lender timing</summary>
    <label>Scheduled draw<select value={lenderId} onChange={e=>chooseLender(e.target.value)}>
     <option value="">Select a draw</option>
     {lenders.map(m=><option key={m.id} value={m.id}>{stamp(m.date)} · {money(m.amount)} · {f.jobs.find(j=>j.id===m.job)?.name} {m.label}</option>)}
    </select></label>
    <button type="button" disabled={!lenderId||pending} onClick={()=>ask("How early must the selected draw clear?")}>Check latest timing</button>
  </details>}
  {draws.length>0&&<details className="cp-detail"><summary>Test a late ICCU draw</summary>
   <label>Verified draw<select value={drawId} onChange={e=>selectDraw(e.target.value)}>
    <option value="">{draws.length===1?"Only verified draw":"Select a draw"}</option>
    {draws.map(m=><option key={m.id} value={m.id}>{stamp(m.date)} · {money(m.amount)} · {d.jobs.find(j=>j.id===m.job)?.name} {m.label}</option>)}
   </select></label>
   {!!bills.length&&<label>Bill for an optional earlier payment<select value={billId} onChange={e=>selectBill(e.target.value)}>
    <option value="">Select one bill</option>
    {bills.map(b=><option key={b.id} value={b.id}>{stamp(b.date)} · {money(-b.amount)} · {b.label}</option>)}
   </select></label>}
   <button type="button" disabled={pending||(!drawId&&draws.length!==1)} onClick={()=>ask("What if ICCU pays 30 days late?")}>Test a 30-day delay</button>
   {billId&&<button type="button" disabled={pending||(!drawId&&draws.length!==1)}
    onClick={()=>ask("What if ICCU pays 30 days late and a subcontractor needs payment a week earlier?")}>Also pay this bill a week earlier</button>}
  </details>}
  <form className="fa-ask" onSubmit={e=>{e.preventDefault();void ask(text)}}>
   <label>Ask a question or change your last example<input value={text} disabled={pending} maxLength={500} placeholder="Can we spend $8,000?" onChange={e=>edit(e.target.value)}/></label>
   <button className="cp-primary" disabled={!text.trim()||pending}>{pending?"Checking…":"Ask"}</button>
  </form>
  <label className="fa-ai"><input type="checkbox" checked={ai} onChange={e=>enable(e.target.checked)}/>Use AI to interpret questions</label>
  <small>Only standard financial keywords are shared with OpenAI. Names, dates, amounts, job records and calculations stay here.</small>
  {!!turns.length&&<div className="cp-actions"><button onClick={()=>{save([]);edit("");choose("90 days")}}>Clear chat</button>
   {turns.length>1&&<details className="cp-detail"><summary>Earlier questions</summary>{turns.slice(0,-1).map((t,i)=><button key={i} onClick={()=>save(old=>[...old.slice(-9),t])}>{t.text}</button>)}</details>}
  </div>}
  <label>Compare through<select value={horizon} onChange={e=>choose(e.target.value as WindowName)}>{windows.map(n=><option key={n}>{n}</option>)}</select></label>
  <div role="status">{last&&<p><strong>{last.text}</strong><small>{last.engine}</small></p>}
    {timing&&!last?.clarify?<><h3>Draw timing · {decision.funding?.label}</h3>
      {timing.draw&&<><p>At least {money(timing.need)} would need to clear by <b>{stamp(timing.clear)}</b> to cover the gap through the original receipt or the selected end. The draw is {money(timing.draw.amount)} on {stamp(timing.draw.date)}.</p>
        <p>Submit by {stamp(timing.submit)} · Inspect by {stamp(timing.inspect)} · Approve by {stamp(timing.approve)}. {timing.draw.progress?.condition||"Check the milestone requirements."}</p></>}
      <p>{timing.reason}</p>
      {timing.preview&&<p>Moving that full amount changes the worst gap from {money(timing.worst)} to {money(timing.remaining)}.
        {timing.firstAfter&&" The revised plan still falls below minimum on "+stamp(timing.firstAfter)+". Check another receipt or discuss payment terms before bills are due."}
        {onTest&&<button type="button" onClick={()=>onTest(timing.preview)}>Preview on Money Map</button>}</p>}
      <details className="cp-detail"><summary>Working-day assumptions · {lead.join(" + ")}</summary>
       {["Submission to inspection","Inspection to approval","Approval to clearance"].map((label,i)=><label key={label}>{label}
        <input type="number" min="0" max="90" value={lead[i]} onChange={e=>{const n=Number(e.target.value);setLead(v=>v.map((old,j)=>i===j?n:old))}}/></label>)}
       <small>Allow cleared funds one banking day before the first gap. These are editable planning assumptions.</small>
      </details></>:ownerQuestion&&report?<><h3>Owner pay</h3>
      {payday?<p>The next planned payment for both owners is <b>{money(payday.pay)}</b> on {stamp(payday.date)}.
       {" "}{blocked||payday.capacity==null?"Capacity is unverified. Review the checks before making new commitments.":"The 13-week cash test supports up to "+money(payday.capacity)+" of that total."}
       {" "}The tightest date in that test is {stamp(payday.tight.date)}. Pay earned wages on time.</p>:
       <p>There is no owner payment on the requested schedule. Review Costs before relying on a pay amount.</p>}
      {payday&&book.budget&&<p>{payYear} target for both owners · {money(book.budget.annual)}. Linked draws · {money(recorded)}. Remaining scheduled pay · {money(yearPay)}.
       {!blocked&&payday.capacity!==null&&" At the tested amount, recorded draws and planned checks would be "+money(Math.abs(payGap))+(payGap>0?" below":" above")+" target."}
       {" "}Check other payroll sources before making up any gap.</p>}
      <a href="#cfo-pay">Review paydays and the 13-week cash check</a></>:
    last?.clarify?<p>{last.clarify}</p>:<>
     <h3>{result.title}</h3>
     {result.monthDetail&&<p><b>Selected month</b> · {dates(result.monthDetail)}</p>}
     {result.reserveTest&&<p><b>{dates(result.reserveTest.title)}</b>{" "}{dates(result.reserveTest.detail)}{" "}
        {onTest&&<button type="button" onClick={()=>onTest(result.reserveTest!.preview)}>Preview pause on Money Map</button>}</p>}
     <p>{provisional&&!result.provisional?"Check the flagged items before deciding how much to spend.":dates(result.recommendation)}</p>
     <p><b>{horizon} · {labels[mode]}</b> · Through {stamp(near.through)}<br/>
      Bank before deposits could reach {money(near.low)} on {stamp(near.lowDate)}.
      {near.baselineLow!==near.low&&" Before the change it could reach "+money(near.baselineLow)+"."}
      {" "}Ending bank balance {money(near.close)}{near.close!==near.baselineClose&&" compared with "+money(near.baselineClose)+" before this change"}.
     </p>
     {near.outside&&<p>After set-asides, the low is <b>{money(near.outside.low)}</b> on {stamp(near.outside.date)}.{" "}
       {near.outside.first?"First below minimum on "+stamp(near.outside.first)+". Largest gap "+money(near.outside.gap)+".":"No breach of the configured cash minimum in this window."}</p>}
     {result.scenario&&<p>{dates(result.calculations[0])}{" "}
      {onTest&&<button type="button" onClick={()=>onTest(result.scenario!)}>Preview on Money Map</button>}</p>}
     {blocked&&<p className="cp-bad">Hold extra spending until the checks are clear. <a href="#cf-review">See checks</a>{" "} {onIncome?<button type="button" onClick={onIncome}>Review job payments and costs</button>:<a href="#income">Review job payments and costs</a>}</p>}
    </>}
  </div>
  {!last?.clarify&&!timing&&!(ownerQuestion&&report)&&<>
   <h3>What to do now</h3>
   <ol>{result.actions.slice(0,3).map((s,i)=><li key={i}>{dates(s)}</li>)}</ol>
   {result.actions.length>3&&<details className="cp-detail"><summary>{result.actions.length-3} more actions</summary>
    <ol start={4}>{result.actions.slice(3).map((s,i)=><li key={i}>{dates(s)}</li>)}</ol></details>}
   <details className="cp-detail"><summary>Spending and sales targets</summary>
   <div className="fl-stats">
    <Stat title={deadline?"Savings and taxes by "+stamp(deadline):"Savings and tax goal"} n={result.targets.reserve}
     note={d.reserveBuild?money(result.targets.protectedNow)+" protected today":undefined}/>
    <Stat title="Extra we can spend" n={blocked?null:result.targets.safeSpend} note={blocked?"Checks pending":"Even if things go worse"}/>
    <Stat title="Yearly sales to cover costs" n={blocked?null:result.targets.breakEven}/>
    <Stat title="Extra yearly sales needed" n={blocked?null:result.targets.additionalSales} note={blocked?"Checks pending":decision.amount&&["profit","revenue"].includes(decision.kind)?"For the requested target":"To keep $18 of each $100"}/>
   </div>
   <small>Extra spending checks the full 36 months, even when the comparison shows fewer days. Annual sales targets cover the next 12 months.</small></details>
   {d.reserveBuild&&<p>Pay bills first. Keep existing savings and taxes set aside. The forecast checks what you can save on the 1st and 15th. A missed savings goal alone does not mean bills will go unpaid.</p>}
   <div className="fa-cases">{result.horizons.filter(r=>r.label===horizon).map(r=><div key={r.mode}>
     <b>{labels[r.mode]}{r.mode===mode?" · selected":""}</b><small>Before this change · {least(r.baselineLow)}</small>
     <strong className={r.low<result.targets.protectedNow?"cp-bad":""}>{least(r.low)}</strong><small>Before deposits on {stamp(r.lowDate)}</small>
     {r.firstShort?<small>First day we may be short on bills · {stamp(r.firstShort)}</small>:
      r.low<result.targets.protectedNow&&<small>May use {money(result.targets.protectedNow-r.low)} set aside for taxes and savings.</small>}
     <small>{r.gap?money(r.gap)+" below the "+money(r.gapGoal)+" savings and tax goal on "+stamp(r.gapDate)+".":blocked?"Check amounts and dates":"Meets each day’s savings and tax goal."}</small>
     {r.firstShort&&<small>The goal already accounts for bills. Do not add the two amounts.</small>}
     <small>Money in · {money(r.incoming)}</small><small>Money out · {money(r.outgoing)}</small>
     <small>Left at the end · {money(r.close)}</small></div>)}</div>
   <small>Bills come before deposits. Each comparison starts from its own outlook. {" "}{result.scenario?decision.earlyBill?"Only the selected draw and bill move.":"Only the selected ICCU draw moves.":"Lender draws keep their scheduled dates."} Other receipts may move {book.rules.late} days later or {book.rules.early} days earlier. Variable costs may rise {book.rules.overrun}% or fall {book.rules.savings}%. {decision.kind==="delay"&&!decision.iccu?"Only the selected direct customer payments move in this test.":""}</small>
   <details className="cp-detail" open={!!last}><summary>How we got these numbers</summary>
     <ul>{result.calculations.map((s,i)=><li key={i}>{dates(s)}</li>)}</ul></details>
   {!!result.deadlines.length&&<details className="cp-detail"><summary>Payment dates · {result.deadlines.length}</summary>
    {result.deadlines.map((r,i)=><div key={i} className="cp-line"><span>{stamp(r.date)} · {r.label}</span><strong>{money(r.amount)}</strong></div>)}</details>}
   {!!result.warnings.length&&<details className="cp-detail"><summary>Before deciding · {result.warnings.length} checks</summary><ul>{result.warnings.map((s,i)=><li key={i}>{dates(s)}</li>)}</ul></details>}
  </>}
 </details>;
}
