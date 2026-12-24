"use client";

import {useMemo,useState} from "react";
import {analyzeDecision,type Decision} from "./advisor.ts";
import {interpretQuestion} from "./interpret.ts";
import {localIntent,questionToDecision} from "./questions.ts";
import {money,type Snapshot,type Book,type Scenario} from "./model.ts";
import {Stat} from "./LensDetails.tsx";
import {stamp} from "./FlowChart.tsx";

type Turn={text:string;context?:Decision;decision?:Decision;clarify?:string;engine:string};
const examples=["What should we prioritize over the next 90 days?","Can we afford a $75,000 annual hire?","What if the next payment is 30 days late?","Could we run $10,000 a month in ads?","How much cash should we reserve?","When should we pay vendors?","How much revenue covers our overhead?","Where can we improve profit?"];
const labels={Expected:"Expected",Conservative:"Downside",Optimistic:"Upside"};
const initial:Decision={kind:"priorities"};
export function AdvisorPanel({d,book,scenario,provisional}:{d:Snapshot;book:Book;scenario?:Scenario;provisional:boolean}){
 const [turns,save]=useState<Turn[]>([]),[text,edit]=useState(""),[ai,enable]=useState(false),[pending,wait]=useState(false);
 const [horizon,choose]=useState("90 days");
 const last=turns.at(-1);
 const decision=turns.findLast(t=>t.decision)?.decision??initial;
 const result=useMemo(()=>analyzeDecision(d,book,scenario,decision),[d,book,scenario,decision]);
 const near=result.horizons.find(r=>r.mode==="Expected"&&r.label==="90 days");
 const blocked=provisional||result.provisional;
 async function ask(value:string){
   const question=value.trim();
   if(!question||pending)return;
   wait(true);
   try{
    const prior=last?.context??last?.decision;
    const model=ai?await interpretQuestion(question,prior?.kind).catch(()=>null):null;
    const intent=model??localIntent(question);
    const response=questionToDecision(question,intent,d.today,prior);
    const context:Decision|undefined="decision" in response?response.decision:intent.kind==="clarify"?undefined:{kind:intent.kind};
    save(t=>[...t.slice(-9),{text:question,context,...response,engine:model?"AI interpretation":ai?"AI unavailable · local interpretation":"Local interpretation"}]);
    edit("");
   }finally{wait(false)}
 }
 return <details className="fa" id="advisor">
  <summary><span>Ask the financial advisor<small>{last?.text??(near?"90-day low · "+money(near.low)+" on "+stamp(near.lowDate):"Review your next 90 days")}</small></span></summary>
  <p>Uses the current dashboard plan · {scenario?.name??book.base.name}. Questions rerun on the latest snapshot. Nothing is posted, saved or paid.</p>
  <details className="cp-detail"><summary>Questions you can ask</summary><div className="fa-examples">{examples.map(q=><button key={q} disabled={pending} onClick={()=>ask(q)}>{q}</button>)}</div></details>
  <form className="fa-ask" onSubmit={e=>{e.preventDefault();void ask(text)}}>
   <label>Ask a question or change the last assumption<input value={text} disabled={pending} maxLength={500} placeholder="Could we spend $8,000 on equipment?" onChange={e=>edit(e.target.value)}/></label>
   <button className="cp-primary" disabled={!text.trim()||pending}>{pending?"Checking…":"Ask"}</button>
  </form>
  <label className="fa-ai"><input type="checkbox" checked={ai} onChange={e=>enable(e.target.checked)}/>Use AI to interpret questions</label>
  <small>AI sends the question with numbers and email addresses masked to the configured OpenAI service. Leave out names and private details. Calculations run here using your financial data.</small>
  {!!turns.length&&<div className="cp-actions"><button onClick={()=>{save([]);edit("")}}>Clear chat</button>
   {turns.length>1&&<details className="cp-detail"><summary>Earlier questions</summary>{turns.slice(0,-1).map((t,i)=><button key={i} onClick={()=>save(old=>[...old.slice(-9),t])}>{t.text}</button>)}</details>}
  </div>}
  <div role="status">{last&&<p><strong>{last.text}</strong><small>{last.engine}</small></p>}
    {last?.clarify?<p>{last.clarify}</p>:<>
     <h3>{result.title}</h3>
     {blocked&&<p className="cp-bad">Provisional. Resolve missing data or assumptions before committing cash.</p>}
     <p>{provisional&&!result.provisional?"Review the open finance checks. Spending capacity is withheld.":result.recommendation}</p>
    </>}
  </div>
  {!last?.clarify&&<>
   <div className="fl-stats">
    <Stat title="Reserve with taxes" n={result.targets.reserve}/>
    <Stat title="Extra spending capacity" n={blocked?null:result.targets.safeSpend} note={blocked?"Checks pending":"After downside test"}/>
    <Stat title="Annual break-even sales" n={result.targets.breakEven}/>
    <Stat title="Additional annual sales" n={result.targets.additionalSales} note={decision.amount&&["profit","revenue"].includes(decision.kind)?"For the requested target":"For 18% net margin"}/>
   </div>
   <h3>What to do now</h3>
   <ol>{result.actions.map((s,i)=><li key={i}>{s}</li>)}</ol>
   <label>Compare through<select value={horizon} onChange={e=>choose(e.target.value)}>{["30 days","90 days","365 days","24 months"].map(n=><option key={n}>{n}</option>)}</select></label>
   <div className="fa-cases">{result.horizons.filter(r=>r.label===horizon).map(r=><div key={r.mode}>
     <b>{labels[r.mode]}</b><small>Before · {money(r.baselineLow)} low</small>
     <strong className={r.gap?"cp-bad":""}>{money(r.low)}</strong><small>Low · {stamp(r.lowDate)}</small>
     <small>Reserve gap · {money(r.gap)}</small><small>In · {money(r.incoming)}</small><small>Out · {money(r.outgoing)}</small>
     <small>Close · {money(r.close)}</small></div>)}</div>
   <small>Downside delays receipts {book.rules.late} days and raises variable costs {book.rules.overrun}%. Upside brings eligible receipts forward {book.rules.early} days and reduces variable costs {book.rules.savings}%. These are scenarios, not guaranteed limits.</small>
   <details className="cp-detail" open={!!last}><summary>Assumptions and calculations</summary>
     <ul>{result.calculations.map((s,i)=><li key={i}>{s}</li>)}</ul></details>
   {!!result.deadlines.length&&<details className="cp-detail"><summary>Payment dates · {result.deadlines.length}</summary>
    {result.deadlines.map((r,i)=><div key={i} className="cp-line"><span>{r.date} · {r.label}</span><strong>{money(r.amount)}</strong></div>)}</details>}
   {!!result.warnings.length&&<details className="cp-detail"><summary>Before deciding · {result.warnings.length} checks</summary><ul>{result.warnings.map((s,i)=><li key={i}>{s}</li>)}</ul></details>}
  </>}
 </details>;
}
