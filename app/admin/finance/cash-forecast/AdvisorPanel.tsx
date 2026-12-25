"use client";

import {useMemo,useState} from "react";
import {analyzeDecision,windows,type WindowName,type Decision} from "./advisor.ts";
import {interpretQuestion} from "./interpret.ts";
import {localIntent,questionToDecision,questionWindow} from "./questions.ts";
import {money,type Snapshot,type Book,type Scenario,type Mode} from "./model.ts";
import type {DecisionReport} from "./cfo.ts";
import {Stat} from "./LensDetails.tsx";
import {stamp} from "./FlowChart.tsx";

type Turn={text:string;context?:Decision;decision?:Decision;clarify?:string;engine:string};
const examples=["What if ICCU pays 30 days late?","How much can we pay ourselves next payday?","What should we prioritize over the next 90 days?","Can we afford a $75,000 annual hire?","What if the next payment is 30 days late?","Could we run $10,000 a month in ads?","How much cash should we reserve?","When should we pay vendors?","How much revenue covers our overhead?","Where can we improve profit?"];
const labels={Expected:"As planned",Conservative:"If things go worse",Optimistic:"If things go better"};
const dates=(message:string)=>message.replace(/\b\d{4}-\d{2}-\d{2}\b/g,d=>{
  const date=new Date(d+"T12:00:00Z");
  return !Number.isNaN(date.getTime())&&date.toISOString().startsWith(d)?stamp(d):d;
});
const least=(cash:number)=>cash<0?"Short by "+money(-cash):money(cash)+" left";
const initial:Decision={kind:"priorities"};
export function AdvisorPanel({d,book,scenario,provisional,mode="Expected",onIncome,decision:report}:{
 d:Snapshot;book:Book;scenario?:Scenario;provisional:boolean;mode?:Mode;onIncome?:()=>void;decision?:DecisionReport
}){
 const [turns,save]=useState<Turn[]>([]),[text,edit]=useState(""),[ai,enable]=useState(false),[pending,wait]=useState(false);
 const [horizon,choose]=useState<WindowName>("90 days");
 const last=turns.at(-1);
 const decision=turns.findLast(t=>t.decision)?.decision??initial;
 const result=useMemo(()=>analyzeDecision(d,book,scenario,decision,{mode,horizon,report}),[d,book,scenario,decision,mode,horizon,report]);
 const near=result.horizons.find(r=>r.mode===mode&&r.label===horizon)!;
 const blocked=provisional||result.provisional;
 const ownerQuestion=!!last&&/pay ourselves|pay us|owner pay|owner compensation|paycheck|payday|payroll/i.test(last.text);
 const payday=report?.paydays[0];
 async function ask(value:string){
   const question=value.trim();
   if(!question||pending)return;
   wait(true);
   try{
    const prior=last?.context??last?.decision;
    const model=ai?await interpretQuestion(question,prior?.kind).catch(()=>null):null;
    const intent=model??localIntent(question);
    const response=questionToDecision(question,intent,d.today,prior);
    const span=questionWindow(question);
    if(span&&"decision" in response)choose(span);
    const context:Decision|undefined="decision" in response?response.decision:intent.kind==="clarify"?undefined:{kind:intent.kind};
    save(t=>[...t.slice(-9),{text:question,context,...response,engine:model?"AI interpretation":ai?"AI unavailable · local interpretation":"Local interpretation"}]);
    edit("");
   }finally{wait(false)}
 }
 return <details className="fa" id="advisor">
  <summary><span>Ask the financial advisor<small>{last?.text??(blocked?"Review the plan before spending":horizon+" · "+least(near.low)+" on "+stamp(near.lowDate)+" before deposits")}</small></span></summary>
  <p>Using <b>{scenario?.name??book.base.name}</b> · {labels[mode]}. This tests the data on this page. No changes to your plan, QuickBooks or payments.</p>
  <details className="cp-detail"><summary>Questions you can ask</summary><div className="fa-examples">{examples.map(q=><button key={q} disabled={pending} onClick={()=>ask(q)}>{q}</button>)}</div></details>
  <form className="fa-ask" onSubmit={e=>{e.preventDefault();void ask(text)}}>
   <label>Ask a question or change your last example<input value={text} disabled={pending} maxLength={500} placeholder="Can we spend $8,000?" onChange={e=>edit(e.target.value)}/></label>
   <button className="cp-primary" disabled={!text.trim()||pending}>{pending?"Checking…":"Ask"}</button>
  </form>
  <label className="fa-ai"><input type="checkbox" checked={ai} onChange={e=>enable(e.target.checked)}/>Use AI to interpret questions</label>
  <small>If you turn this on, we hide numbers and email addresses in your question before sending it to OpenAI. Leave out names and private details. We do the math here.</small>
  {!!turns.length&&<div className="cp-actions"><button onClick={()=>{save([]);edit("");choose("90 days")}}>Clear chat</button>
   {turns.length>1&&<details className="cp-detail"><summary>Earlier questions</summary>{turns.slice(0,-1).map((t,i)=><button key={i} onClick={()=>save(old=>[...old.slice(-9),t])}>{t.text}</button>)}</details>}
  </div>}
  <label>Compare through<select value={horizon} onChange={e=>choose(e.target.value as WindowName)}>{windows.map(n=><option key={n}>{n}</option>)}</select></label>
  <div role="status">{last&&<p><strong>{last.text}</strong><small>{last.engine}</small></p>}
    {ownerQuestion&&report?<><h3>Owner pay</h3>
      {payday?<p>The next planned payment for both owners is <b>{money(payday.pay)}</b> on {stamp(payday.date)}.
       {" "}{blocked||payday.capacity==null?"Capacity is unverified. Review the checks before making new commitments.":"The 13-week cash test supports up to "+money(payday.capacity)+" of that total."}
       {" "}The tightest date in that test is {stamp(payday.tight.date)}. Pay earned wages on time.</p>:
       <p>There is no dated owner payment in the next year. Review Costs before relying on a pay amount.</p>}
      <a href="#cfo-pay">Review paydays and the 13-week cash check</a></>:
    last?.clarify?<p>{last.clarify}</p>:<>
     <h3>{result.title}</h3>
     <p>{provisional&&!result.provisional?"Check the flagged items before deciding how much to spend.":dates(result.recommendation)}</p>
     <p><b>{horizon} · {labels[mode]}</b> · Through {stamp(near.through)}<br/>
      Bank before deposits could reach {money(near.low)} on {stamp(near.lowDate)}.
      {near.baselineLow!==near.low&&" Before the change it could reach "+money(near.baselineLow)+"."}
      {" "}Ending bank balance {money(near.close)}{near.close!==near.baselineClose&&" compared with "+money(near.baselineClose)+" before this change"}.
     </p>
     {blocked&&<p className="cp-bad">Hold extra spending until the checks are clear. <a href="#cf-review">See checks</a>{" "} {onIncome?<button type="button" onClick={onIncome}>Review job payments and costs</button>:<a href="#income">Review job payments and costs</a>}</p>}
    </>}
  </div>
  {!last?.clarify&&!(ownerQuestion&&report)&&<>
   <h3>What to do now</h3>
   <ol>{result.actions.slice(0,3).map((s,i)=><li key={i}>{dates(s)}</li>)}</ol>
   {result.actions.length>3&&<details className="cp-detail"><summary>{result.actions.length-3} more actions</summary>
    <ol start={4}>{result.actions.slice(3).map((s,i)=><li key={i}>{dates(s)}</li>)}</ol></details>}
   <details className="cp-detail"><summary>Spending and sales targets</summary>
   <div className="fl-stats">
    <Stat title={d.reserveBuild?"Savings and taxes by "+stamp(d.reserveBuild.finish):"Savings and tax goal"} n={result.targets.reserve}
     note={d.reserveBuild?money(result.targets.protectedNow)+" protected today":undefined}/>
    <Stat title="Extra we can spend" n={blocked?null:result.targets.safeSpend} note={blocked?"Checks pending":"Even if things go worse"}/>
    <Stat title="Yearly sales to cover costs" n={blocked?null:result.targets.breakEven}/>
    <Stat title="Extra yearly sales needed" n={blocked?null:result.targets.additionalSales} note={blocked?"Checks pending":decision.amount&&["profit","revenue"].includes(decision.kind)?"For the requested target":"To keep $18 of each $100"}/>
   </div>
   <small>Extra spending checks the full 24 months, even when the comparison shows fewer days. Annual sales targets cover the next 12 months.</small></details>
   {d.reserveBuild&&<p>Pay bills first. Keep existing savings and taxes set aside. Build savings a little each month as cash allows. A missed savings goal alone does not mean bills will go unpaid.</p>}
   <div className="fa-cases">{result.horizons.filter(r=>r.label===horizon).map(r=><div key={r.mode}>
     <b>{labels[r.mode]}{r.mode===mode?" · selected":""}</b><small>Before this change · {least(r.baselineLow)}</small>
     <strong className={r.low<result.targets.protectedNow?"cp-bad":""}>{least(r.low)}</strong><small>Before deposits on {stamp(r.lowDate)}</small>
     {r.firstShort?<small>First day we may be short on bills · {stamp(r.firstShort)}</small>:
      r.low<result.targets.protectedNow&&<small>May use {money(result.targets.protectedNow-r.low)} set aside for taxes and savings.</small>}
     <small>{r.gap?money(r.gap)+" below the "+money(r.gapGoal)+" savings and tax goal on "+stamp(r.gapDate)+".":blocked?"Check amounts and dates":"Meets each day’s savings and tax goal."}</small>
     {r.firstShort&&<small>The goal already accounts for bills. Do not add the two amounts.</small>}
     <small>Money in · {money(r.incoming)}</small><small>Money out · {money(r.outgoing)}</small>
     <small>Left at the end · {money(r.close)}</small></div>)}</div>
   <small>Bills come before deposits. Each comparison starts from its own outlook. The downside tests {book.rules.late} days later and {book.rules.overrun}% higher variable costs. The upside tests {book.rules.early} days earlier and {book.rules.savings}% lower variable costs. {decision.kind==="delay"?"The requested delay applies once to matched receipts. Other dates stay as shown in each outlook.":""}</small>
   <details className="cp-detail" open={!!last}><summary>How we got these numbers</summary>
     <ul>{result.calculations.map((s,i)=><li key={i}>{dates(s)}</li>)}</ul></details>
   {!!result.deadlines.length&&<details className="cp-detail"><summary>Payment dates · {result.deadlines.length}</summary>
    {result.deadlines.map((r,i)=><div key={i} className="cp-line"><span>{stamp(r.date)} · {r.label}</span><strong>{money(r.amount)}</strong></div>)}</details>}
   {!!result.warnings.length&&<details className="cp-detail"><summary>Before deciding · {result.warnings.length} checks</summary><ul>{result.warnings.map((s,i)=><li key={i}>{dates(s)}</li>)}</ul></details>}
  </>}
 </details>;
}
