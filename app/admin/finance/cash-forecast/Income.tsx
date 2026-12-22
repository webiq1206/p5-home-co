"use client";
import {useState} from "react";
import {cents,day,money,periods,type Forecast,type Mode,type Rules,type Scenario,type TrialJob} from "./model.ts";
import {incomeFor} from "./income.ts";
import {costName} from "./cost-rules.ts";
import {percent,validDay} from "../margins/model.ts";

type Props={
  f:Forecast; baseline:Forecast; mode:Mode; rules:Rules; scenario?:Scenario;
  warnings:string[]; sync:string; addJob:(job:TrialJob)=>void; removeJob:(id:string)=>void;
  openJob:boolean; showJob:(adding:boolean)=>void; full:boolean; quick:()=>void; canAdd:boolean; costs:()=>void; jobs:()=>void;
  range:[string,string]; select:(range:[string,string])=>void;
};
const label=(s:string)=>new Date(s+"T12:00:00Z").toLocaleDateString("en-US",{month:"short",year:"numeric",timeZone:"UTC"});
const signed=(n:number)=>(n>0?"+":"")+money(n);
const units=["Month","Quarter","Half year","Year"] as const;
const nameFor=(kind:string)=>kind==="Debt service"?"Loan & vehicle payments":kind==="Accounting"?"Accounting & CPA":costName(kind);
const monetary=(v:string)=>/^\d+(\.\d{1,2})?$/.test(v)&&cents(v)<=100_000_000_000;
function JobForm({f,onAdd,close}:{f:Forecast;onAdd:Props["addJob"];close:()=>void}){
  const [name,setName]=useState(""),[start,setStart]=useState(f.start),[finish,setFinish]=useState(""),[collect,setCollect]=useState("");
  const [price,setPrice]=useState(""),[budget,setBudget]=useState(""),[labor,setLabor]=useState("");
  const revenue=cents(price), cost=cents(budget), office=cents(labor);
  const ok=[price,budget,labor].every(monetary)&&revenue>0&&office<=cost;
  const valid=!!name.trim()&&ok&&[start,finish,collect||finish].every(s=>validDay(s)&&s>=f.start&&s<=f.end)&&finish>=start;
  const field=(title:string,value:string,set:(s:string)=>void)=><label>{title}<input required inputMode="decimal" value={value} placeholder="0.00" onChange={e=>set(e.target.value.replace(/[$,]/g,""))}/></label>;
  return <form className="cp-panel ci-form" onSubmit={e=>{
    e.preventDefault();
    if(valid){onAdd({name:name.trim(),id:crypto.randomUUID(),start,finish,collect:collect||finish,revenue,cost,office});close()}
  }}>
    <h3>What if we took on another job?</h3>
    <div className="ci-fields">
      <label>Job name<input required maxLength={90} value={name} onChange={e=>setName(e.target.value)}/></label>
      <label>Work starts<input type="date" min={f.start} max={f.end} required value={start} onChange={e=>setStart(e.target.value)}/></label>
      <label>Work ends<input type="date" min={start||f.start} max={f.end} required value={finish} onChange={e=>setFinish(e.target.value)}/></label>
      <label>Payment date<input type="date" min={f.start} max={f.end} value={collect||finish} onChange={e=>setCollect(e.target.value)}/></label>
      {field("Contract ($)",price,setPrice)}{field("Total cost including office ($)",budget,setBudget)}{field("Office labor inside cost ($)",labor,setLabor)}
    </div>
    <small>Use 0 if no office time is included. One payment is modeled on the chosen date. Add any new payroll as a separate expense.</small>
    {ok?<p>Job profit {money(revenue-cost)} ({percent(revenue-cost,revenue)}) · P5 before office {money(revenue-cost+office)} ({percent(revenue-cost+office,revenue)})</p>:<small>Enter a positive price and both costs to the cent. Office labor cannot exceed total cost.</small>}
    <div className="cp-actions"><button type="submit" disabled={!valid} className="cp-primary">Preview job</button><button type="button" onClick={close}>Cancel</button></div>
  </form>;
}
type Summary=ReturnType<typeof incomeFor>;
type Row=Pick<Summary,"revenue"|"cost"|"office"|"profit"|"before">;
function Table({rows,title,headers}:{title:string;headers:string[];rows:(string|number)[][]}){
  return <div className="ci-table"><table><caption>{title}</caption>
    <thead><tr>{headers.map(h=><th scope="col" key={h}>{h}</th>)}</tr></thead>
    <tbody>{rows.map(([first,...values],i)=><tr key={i}><th scope="row">{first}</th>{values.map((v,k)=><td key={k} data-title={headers[k+1]} className={typeof v==="number"&&v<0?"cp-bad":undefined}>{typeof v==="number"?money(v):v}</td>)}</tr>)}</tbody>
  </table></div>
}
const marginHead=["Revenue","All costs","Office","Job profit","Margin","P5 before office","P5 margin"];
const marginValues=(r:Row)=>[r.revenue,r.cost,r.office,r.profit,percent(r.profit,r.revenue),r.before,percent(r.before,r.revenue)];
export function Income(p:Props){
  const {f,baseline,scenario,mode,rules,range,select}=p;
  const {openJob:adding,showJob:setAdding}=p;
  const [start,finish]=range;
  const fmt=(s:string)=>s||"Choose a date";
  const choices=units.map(unit=>{
    const groups=periods(f.days,unit);
    return {unit,options:groups.map((g,i)=>({title:unit==="Month"?label(g.date):g.label,start:g.date,finish:groups[i+1]?day(groups[i+1].date,-1):f.end}))}
  });
  const all=choices.flatMap(g=>g.options);
  const chosen=all.findIndex(g=>g.start===start&&g.finish===finish);
  const valid=validDay(start)&&validDay(finish)&&start>=f.start&&finish<=f.end&&finish>=start;
  const controls=<div className="ci-fields ci-screen">
    <label>Period<select value={start===f.start&&finish===f.end?"all":chosen<0?"custom":String(chosen)} onChange={e=>{
      const option=all[Number(e.target.value)];
      select(option?[option.start,option.finish]:e.target.value==="all"?[f.start,f.end]:["",""]);
    }}>
      <option value="all">Full forecast</option><option value="custom">Custom dates</option>
      {choices.map(({unit,options})=><optgroup key={unit} label={unit}>{options.map(g=><option value={all.indexOf(g)} key={g.title}>{g.title}</option>)}</optgroup>)}
    </select></label>
    <label>From<input type="date" min={f.start} max={f.end} value={start} onChange={e=>select([e.target.value,finish])}/></label>
    <label>Through<input type="date" min={f.start} max={f.end} value={finish} onChange={e=>select([start,e.target.value])}/></label>
  </div>;
  if(!valid)return <section className="cp-panel">{controls}<p role="alert">Choose dates from {f.start} to {f.end} in order.</p></section>;
  const total=incomeFor(f,scenario,start,finish,mode,rules);
  const base=scenario?incomeFor(baseline,undefined,start,finish,mode,rules):total;
  const months=choices[0].options.filter(g=>g.finish>=start&&g.start<=finish).map(g=>{
    const a=g.start<start?start:g.start,b=g.finish>finish?finish:g.finish;
    return {name:g.title,r:incomeFor(f,scenario,a,b,mode,rules),base:scenario?incomeFor(baseline,undefined,a,b,mode,rules):undefined}
  });
  const problems=[...new Set([...p.warnings,...total.issues,...(scenario?base.issues.map(s=>"Baseline · "+s):[])])];
  const details=(r:Summary)=>[r.before,r.other,r.expenses,r.net,r.incoming-r.outgoing,r.closing];
  const card=(title:string,value:number,n:number,extra?:string)=><div><small>{title}</small><strong className={value<0?"cp-bad":undefined}>{money(value)}</strong><small>{extra} {scenario?signed(value-n)+" vs. plan":""}</small></div>;
  return <section className="ci-income">
    <div className="cp-line"><h2>Income &amp; expenses</h2><button className="ci-screen" onClick={()=>window.print()}>Print / Save PDF</button></div>
    {controls}
    <p><b>{scenario?.name??"Operating plan"}</b> · {mode} · {fmt(start)} to {fmt(finish)}<small>Forecast as of {f.start} · QuickBooks sync {p.sync||"unavailable"}. First and last months can be partial.</small></p>
    {problems.length>0&&<div role="status" className="ci-warn"><strong>Partial projection · {problems.length} checks</strong>
      <small>Missing job amounts are excluded. Review the checks below before relying on these totals.</small></div>}
    <div className="ci-cards">
      {card("Job revenue",total.revenue,base.revenue)}
      {card("Job profit",total.profit,base.profit,percent(total.profit,total.revenue))}
      {card("P5 before office",total.before,base.before,percent(total.before,total.revenue))}
      {card("Internal & extra costs",total.expenses,base.expenses)}
      {card("Operating income",total.net,base.net)}
      {card("Closing cash",total.closing,base.closing)}
    </div>
    <div className="ci-screen">
      <div className="cp-actions"><button className="cp-primary" disabled={p.full} onClick={()=>setAdding(true)}>Model another job</button>
        <button onClick={p.quick} disabled={!p.canAdd}>Test income or expense</button>
        <button onClick={p.costs}>Manage costs</button><button onClick={p.jobs}>Review jobs</button>
      </div>
      {adding&&!p.full&&<JobForm f={f} onAdd={p.addJob} close={()=>setAdding(false)}/>}
      {p.full&&<small>Scenario limit reached. Remove a trial job or an unused scenario.</small>}
    </div>
    {scenario?.trialJobs?.map(j=><div key={j.id} className="cp-line"><span>What-if · {j.name} · {j.start} to {j.finish}<small>{money(j.revenue)} on {j.collect} · {money(j.cost)} cost including {money(j.office)} office</small></span><button className="ci-screen" onClick={()=>p.removeJob(j.id)}>Remove job</button></div>)}
    <Table title="Monthly outlook" headers={["Month","P5 before office","Other income","Internal & extra","Operating income","Cash change","Closing cash",...(scenario?["Income change"]:[])]}
      rows={[...months.map(m=>[m.name,...details(m.r),...(m.base?[signed(m.r.net-m.base.net)]:[])]),["Period",...details(total),...(scenario?[signed(total.net-base.net)]:[])]]}/>
    <small>Operating income is P5 before office plus other income less internal and additional costs. Client payments, advances and loan proceeds affect cash separately.</small>
    <Table title="Margin by job" headers={["Project",...marginHead]} rows={[...total.jobs.map(j=>[j.name,...marginValues(j)]),["Period",...marginValues(total)]]}/>
    <small>Job profit deducts all job costs. P5 before office adds back the office labor already included in those costs. Both margins use total job revenue.</small>
    <Table title="Internal and additional expenses" headers={["Category","Selected dates",...(scenario?["Baseline","Change"]:[])]} rows={[
      ...Array.from(new Set([...total.categories,...base.categories].map(x=>x.kind))).sort().map(k=>{
        const n=total.categories.find(c=>c.kind===k)?.amount??0,b=base.categories.find(c=>c.kind===k)?.amount??0;
        return [nameFor(k),n,...(scenario?[b,signed(n-b)]:[])]
      }),["Total",total.expenses,...(scenario?[base.expenses,signed(total.expenses-base.expenses)]:[])]
    ]}/>
    {total.cashOnly.length>0&&<Table title="Other cash payments excluded from operating income" headers={["Category","Amount"]} rows={total.cashOnly.map(k=>[nameFor(k.kind),k.amount])}/>}
    <Table title="Monthly job detail" headers={["Month / project",...marginHead]} rows={months.flatMap(({name,r})=>[...r.jobs.map(j=>[name+" · "+j.name,...marginValues(j)]),[name+" total",...marginValues(r)]])}/>
    <Table title="Monthly spending detail" headers={["Month","Category","Treatment","Amount"]} rows={months.flatMap(({name,r})=>[...r.categories.map(k=>[name,nameFor(k.kind),"Operating",k.amount]),...r.cashOnly.map(k=>[name,nameFor(k.kind),"Cash only",k.amount])])}/>
    {problems.length>0&&<div className="ci-warn"><h3>Items to review</h3><ul>{problems.map(s=><li key={s}>{s}</li>)}</ul></div>}
    <p><strong>How the forecast works</strong></p>
    <small>Remaining contract revenue and costs follow the share of work left based on cost progress. They are spread evenly over remaining calendar days on each job. Actual billing can differ. The outlook adjusts projected direct costs and estimated spending. Payroll comes from the operating plan. Confirm overhead and dates in Costs and Jobs. What-if changes stay in P5 and never post to QuickBooks.</small>
  </section>
}
