"use client";
import {InfoTip} from "../../InfoTip.tsx";
import {useEffect,useRef,useState} from "react";
import {cents,day,month,money,periods,type Forecast,type Mode,type Move,type Rules,type Scenario,type TrialJob} from "./model.ts";
import {forecastAmountBasis,incomeFor,receiptChecks} from "./income.ts";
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
      <label>Estimated payment date<input type="date" min={f.start} max={f.end} value={collect||finish} onChange={e=>setCollect(e.target.value)}/></label>
      {field("Contract ($)",price,setPrice)}{field("Total cost including office ($)",budget,setBudget)}{field("Office labor inside cost ($)",labor,setLabor)}
    </div>
    <small>Use 0 if no office time is included. One payment is modeled on the chosen date. Add any new payroll as a separate expense.</small>
    {ok?<p>Job profit {money(revenue-cost)} ({percent(revenue-cost,revenue)}) · Before office pay {money(revenue-cost+office)} ({percent(revenue-cost+office,revenue)})</p>:<small>Enter a positive price and both costs to the cent. Office labor cannot exceed total cost.</small>}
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
const marginHead=["Revenue","All costs","P5 labor","Job profit","Margin","Profit + labor","P5 margin"];
const marginValues=(r:Row)=>[r.revenue,r.cost,r.office,r.profit,percent(r.profit,r.revenue),r.before,percent(r.before,r.revenue)];

type CashGroup={key:string;name:string;incoming:number;outgoing:number;items:Move[]};
// Use the planner's final cash events, including posted obligations on jobs
// that are switched off. An expense can precede every receipt for its job.
function cashGroups(f:Forecast,scenario:Scenario|undefined){
  const names=new Map(f.jobs.map(j=>["job:"+j.id,j.name]));
  for(const trial of scenario?.trialJobs??[])names.set("trial:"+trial.id,trial.name+" · What if");
  const keyFor=(m:Move)=>{
    // Trial costs and receipts have different dates and kinds. Their original
    // event IDs keep the same trial prefix even when a date is changed.
    const key=m.source==="Scenario job"?m.id.slice(0,m.id.lastIndexOf(":"+m.kind+":")):"job:"+m.job;
    return names.has(key)?key:"";
  };
  const nameForKey=(key:string)=>names.get(key)??"Company and unlinked items";
  const period=(summary:Summary,from:string,through:string)=>{
    const groups=new Map<string,CashGroup>();
    for(const item of f.events){
      if(item.date<from||item.date>through||!item.amount)continue;
      const key=keyFor(item);
      const group:CashGroup=groups.get(key)??{key,name:nameForKey(key),incoming:0,outgoing:0,items:[]};
      if(item.amount>0)group.incoming+=item.amount;
      else group.outgoing-=item.amount;
      group.items.push(item);
      groups.set(key,group);
    }
    const receipts=new Map(summary.receiptsByJob.map(j=>[j.key,j.amount]));
    receipts.set("",summary.unassignedCash);
    const rows=[...groups.values()].sort((a,b)=>Number(!a.key)-Number(!b.key)||a.name.localeCompare(b.name))
      .map(g=>({...g,clientCash:receipts.get(g.key)??0}));
    const matches=rows.reduce((s,g)=>s+g.incoming,0)===summary.incoming&&
      rows.reduce((s,g)=>s+g.outgoing,0)===summary.outgoing&&
      rows.reduce((s,g)=>s+g.clientCash,0)===summary.clientCash&&rows.every(g=>g.clientCash<=g.incoming);
    return {rows,matches};
  };
  return {period,jobName:(item:Move)=>nameForKey(keyFor(item))};
}
const cashHeaders=["Client payments","Other money in","Total in","Total out","In minus out"];
const cashValues=({clientCash,incoming,outgoing}:Pick<Summary,"clientCash"|"incoming"|"outgoing">)=>
  [clientCash,incoming-clientCash,incoming,outgoing,incoming-outgoing];
const estimatedDate=(m:Pick<Move,"date"|"retimed">)=>m.date?m.date+(m.retimed?" · edited":""):"Unknown";
function DatedCash({group}:{group:CashGroup}){
  const split=group.items.filter(m=>m.progress&&(m.progress.direct||m.progress.credit));
  return <details className="cp-detail">
    <summary>{group.name} · {money(group.incoming)} in · {money(group.outgoing)} out</summary>
    <Table title={"Payments and costs · "+group.name} headers={["Item","Estimated cash date","Amount based on","Money in","Money out"]}
      rows={group.items.map(m=>[m.label||nameFor(m.kind),estimatedDate(m),forecastAmountBasis(m),m.amount>0?m.amount:"",m.amount<0?-m.amount:""])}/>
    {group.items.some(m=>m.progress?.phase==="lender")&&<small>The contract sets the total price. The size and date of each lender payment are estimates.</small>}
    {split.length>0&&<>
      <small>The lender may pay a vendor directly, or a client may have paid an advance. Only the rest reaches our bank.</small>
      <Table title="How each draw is split" headers={["Draw","Estimated cash date","Planned amount","Lender pays vendors","Paid earlier","P5 expects"]}
        rows={split.map(m=>[m.label,m.date,m.progress!.gross,m.progress!.direct,m.progress!.credit,m.amount])}/>
    </>}
  </details>;
}
export function Income(p:Props){
  const {f,baseline,scenario,mode,rules,range,select}=p;
  const {openJob:adding,showJob:setAdding}=p;
  const [start,finish]=range;
  const section=useRef<HTMLElement>(null);
  useEffect(()=>{
    let closed:HTMLDetailsElement[]=[];
    const expand=()=>{
      closed.push(...Array.from(section.current?.querySelectorAll<HTMLDetailsElement>("details:not([open])")??[]));
      for(const block of closed)block.open=true;
    };
    const restore=()=>{for(const block of closed)block.open=false;closed=[]};
    window.addEventListener("beforeprint",expand);
    window.addEventListener("afterprint",restore);
    return ()=>{window.removeEventListener("beforeprint",expand);window.removeEventListener("afterprint",restore)};
  },[]);
  const fmt=(s:string)=>s||"Choose a date";
  const choices=units.map(unit=>{
    const groups=periods(f.days,unit);
    return {unit,options:groups.map((g,i)=>({title:unit==="Month"?label(g.date):g.label,start:g.date,finish:groups[i+1]?day(groups[i+1].date,-1):f.end}))}
  });
  const all=choices.flatMap(g=>g.options);
  const yearEnd=day(month(f.start,12),-1);
  const chosen=all.findIndex(g=>g.start===start&&g.finish===finish);
  const valid=validDay(start)&&validDay(finish)&&start>=f.start&&finish<=f.end&&finish>=start;
  const controls=<div className="ci-fields ci-screen">
    <label>Period<select value={start===f.start&&finish===f.end?"all":start===f.start&&finish===yearEnd?"year":chosen<0?"custom":String(chosen)} onChange={e=>{
      const option=all[Number(e.target.value)];
      select(option?[option.start,option.finish]:e.target.value==="all"?[f.start,f.end]:e.target.value==="year"?[f.start,yearEnd]:["",""]);
    }}>
      <option value="year">Next 12 months</option><option value="all">Full forecast</option><option value="custom">Custom dates</option>
      {choices.map(({unit,options})=><optgroup key={unit} label={unit}>{options.map(g=><option value={all.indexOf(g)} key={g.title}>{g.title}</option>)}</optgroup>)}
    </select></label>
    <label>From<input type="date" min={f.start} max={f.end} value={start} onChange={e=>select([e.target.value,finish])}/></label>
    <label>Through<input type="date" min={f.start} max={f.end} value={finish} onChange={e=>select([start,e.target.value])}/></label>
  </div>;
  if(!valid)return <section className="cp-panel">{controls}<p role="alert">Choose dates from {f.start} to {f.end} in order.</p></section>;
  const total=incomeFor(f,scenario,start,finish,mode,rules);
  const checks=receiptChecks(f);
  const base=scenario?incomeFor(baseline,undefined,start,finish,mode,rules):total;
  const groups=cashGroups(f,scenario);
  const byJob=groups.period(total,start,finish);
  const noCash=f.jobs.filter(j=>f.selected.has(j.id)&&!byJob.rows.some(r=>r.key==="job:"+j.id));
  const excludedCosts=[...f.pending,...f.removed].filter(m=>m.amount<0);
  const months=choices[0].options.filter(g=>g.finish>=start&&g.start<=finish).map(g=>{
    const a=g.start<start?start:g.start,b=g.finish>finish?finish:g.finish;
    const r=incomeFor(f,scenario,a,b,mode,rules);
    return {name:g.title,r,byJob:groups.period(r,a,b),base:scenario?incomeFor(baseline,undefined,a,b,mode,rules):undefined}
  });
  const problems=[...new Set([...p.warnings,...total.issues,...(scenario?base.issues.map(s=>"Baseline · "+s):[])])];
  const earned=(r:Summary,key:"office"|"before"|"revenue"|"profit"|"net")=>r.earningsComplete||r.jobs.length?r[key]:null;
  const details=(r:Summary)=>[earned(r,"profit")??"Check jobs",earned(r,"office")??"Check jobs",
    earned(r,"before")??"Check jobs",r.other,r.expenses,earned(r,"net")??"Check jobs"];
  const incomeChange=(r:Summary,other:Summary)=>r.earningsComplete&&other.earningsComplete?signed(r.net-other.net):"Need details";
  const cash=(r:Summary)=>[r.projectCash,r.unassignedCash,r.otherCash,r.incoming,r.outgoing,r.incoming-r.outgoing,r.closing];
  const card=(title:string,value:number|null,n:number|null,extra?:string)=><div><small>{title}</small>
    <strong className={value!==null&&value<0?"cp-bad":undefined}>{value===null?"Need details":money(value)}</strong>
    <small>{extra} {scenario&&value!==null&&n!==null?signed(value-n)+" vs. plan":""}</small></div>;
  const earningsCard=(title:string,key:"office"|"before"|"revenue"|"profit"|"net",explain:string)=>
    card(title,earned(total,key),total.earningsComplete&&base.earningsComplete?earned(base,key):null,explain);
  const named=(r:Summary)=>r.jobs.map(j=>{
    const values=marginValues(j);
    if(r.unsplitKeys.includes(j.key)){
      values[2]="Not split";
      values[3]="Not split";
      values[4]="Check labor";
    }
    return [j.name+(r.provisionalKeys.includes(j.key)?" · estimate to check":""),...values];
  });
  return <section className="ci-income" ref={section}>
    <div className="cp-line"><h2>Income &amp; expenses <InfoTip term="profit and labor">Job profit plus identified P5 labor helps pay company costs. That labor is already part of client pricing. Never add a second cash receipt.</InfoTip></h2><button className="ci-screen" onClick={()=>window.print()}>Print / Save PDF</button></div>
    {controls}
    <p><b>{scenario?.name??"Operating plan"}</b> · {mode} · {fmt(start)} to {fmt(finish)}<small>Forecast as of {f.start} · QuickBooks sync {p.sync||"unavailable"}. First and last months can be partial.</small></p>
    <h3>Money in and out</h3>
    <small>Every payment date is an estimate, even when we use a QuickBooks due date. A contract can set the amount while the date still changes. We count payments as actual only when they post in QuickBooks.</small>
    <div className="ci-cards">
      {card("Expected client payments",total.clientCash,base.clientCash,"Part of the money coming in")}
      {card("All money in",total.incoming,base.incoming,"Includes other income and loans")}
      {card("Money out",total.outgoing,base.outgoing)}
      {card("Left at the end",total.closing,base.closing)}
    </div>
    {(!total.earningsComplete||problems.length>0||total.excludedReceipts.length>0)&&<div role="status" className="ci-warn">
      <strong>Check the plan before spending</strong>
      {checks.conditional>0&&<p>{money(checks.conditional)} in the full plan depends on work or payments that still need confirmation.</p>}
      {checks.incomplete&&<p>Some jobs need a payment schedule. Check the milestone amounts and dates in Jobs.</p>}
      {total.unassignedCash>0&&<p>{money(total.unassignedCash)} is in the cash total. Check which jobs these customer payments belong to.</p>}
      {total.excludedReceipts.length>0&&<p>Some payments are left out. Review the list below for missing dates or possible duplicates.</p>}
      {!total.earningsComplete&&<p>Profit includes only the work we can price. Check any missing or conditional jobs before relying on it.</p>}
      {problems.length>0&&<small>See the {problems.length===1?"item":problems.length+" items"} to review below.</small>}
    </div>}
    <h3>{total.earningsComplete?"What P5 expects to earn":"Estimated earnings for listed work only"}</h3>
    <small>We count work as it gets done. A deposit changes the bank balance. It does not add to job profit a second time.</small>
    {total.missingEarnings.length>0&&<p className="ci-warn">Left out of earnings · {total.missingEarnings.join(", ")}. Check dates, prices and costs.</p>}
    <div className="ci-cards">
      {earningsCard("Job revenue","revenue","Value of work during these dates")}
      {earningsCard(total.unsplitKeys.length?"Profit plus unsplit labor":"Job profit","profit","After outside costs and identified P5 labor")}
      {earningsCard("Identified P5 labor","office","Management, administration and accounting")}
      {earningsCard("Profit + P5 labor","before","What the work contributes to the business")}
      {card("Business costs",total.expenses,base.expenses,"Includes any scheduled owner pay")}
      {earningsCard(total.earningsComplete?"Operating income":"Partial operating result","net","Before income taxes")}
    </div>
    {total.jobs.length>0&&<p><b>{money(total.profit)} profit{total.unsplitKeys.length?" including unsplit labor":""} + {money(total.office)} identified P5 labor = {money(total.before)} before company expenses.</b>
      <small>We add back labor inside job costs because company payroll covers that work. We deduct payroll once. The labor amount is part of the client price.</small>
      {!!total.provisionalLabor&&<small>{money(total.provisionalLabor)} of labor is based on estimates that need review.</small>}
    </p>}
    <details className="cp-detail"><summary>See earnings by month</summary>
    <Table title="Monthly outlook" headers={["Month",total.unsplitKeys.length?"Profit + unsplit labor":"Job profit","Identified labor","Profit + labor","Other income","Business costs","Operating result",...(scenario?["Income change"]:[])]}
      rows={[...months.map(m=>[m.name+(m.r.earningsComplete?"":" · partial"),...details(m.r),...(m.base?[incomeChange(m.r,m.base)]:[])]),[total.earningsComplete?"Period":"Listed work",...details(total),...(scenario?[incomeChange(total,base)]:[])]]}/>
    <small>Operating result equals profit plus P5 labor plus other income, less business costs. Partial rows exclude unpriced work and may include conditional estimates. We count planning fees and labor from estimated statements, even when the client paid in advance.</small>
    </details>
    {total.jobs.length>0&&<details className="cp-detail"><summary>See profit by job</summary>
    <Table title="Margin by job" headers={["Project",...marginHead]} rows={[...named(total),[total.earningsComplete?"Period":"Listed jobs only",...marginValues(total)]]}/>
    <small>All costs include P5 labor. Each margin shows the share of revenue left at that step. Where labor still needs a split, any unsplit amount remains in job profit.</small>
    <Table title="Monthly job detail" headers={["Month / project",...marginHead]} rows={months.flatMap(({name,r})=>r.jobs.length?[...named(r).map(([job,...values])=>[name+" · "+job,...values]),[name+(r.earningsComplete?" total":" listed jobs only"),...marginValues(r)]]:[])}/>
    </details>}
    <div className="ci-screen">
      <div className="cp-actions"><button className="cp-primary" disabled={p.full} onClick={()=>setAdding(true)}>Model another job</button>
        <button onClick={p.quick} disabled={!p.canAdd}>Test income or expense</button>
        <button onClick={p.costs}>Manage costs</button><button onClick={p.jobs}>Review jobs</button>
      </div>
      {adding&&!p.full&&<JobForm f={f} onAdd={p.addJob} close={()=>setAdding(false)}/>}
      {p.full&&<small>Scenario limit reached. Remove a trial job or an unused scenario.</small>}
    </div>
    {scenario?.trialJobs?.map(j=><div key={j.id} className="cp-line"><span>What-if · {j.name} · {j.start} to {j.finish}<small>{money(j.revenue)} · Estimated payment date {j.collect} · {money(j.cost)} cost estimate including {money(j.office)} office</small></span><button className="ci-screen" onClick={()=>p.removeJob(j.id)}>Remove job</button></div>)}
    {(!byJob.matches||months.some(m=>!m.byJob.matches))&&<p role="alert" className="ci-warn">The job amounts don’t match the cash forecast. Refresh and check the dates before spending.</p>}
    <Table title="Expected cash by job" headers={["Project",...cashHeaders]}
      rows={[...byJob.rows.map(g=>[g.name,...cashValues(g)]),
        ["All cash",...cashValues(total)]]}/>
    <small>Total in includes client payments and other money, such as loans. We subtract the payments P5 makes to show how much cash each job adds or uses. Profit appears below.</small>
    {noCash.length>0&&<p>No payments or costs scheduled for these dates · {noCash.map(j=>j.name).join(", ")}. Check dates in Jobs.</p>}
    {byJob.rows.length>0&&<><h3>Open a job to see each payment and cost</h3>
      {byJob.rows.map(g=><DatedCash key={g.key} group={g}/>)}
    </>}
    {total.receipts.length>0&&<details className="cp-detail"><summary>See each client payment in date order · {total.receipts.length}</summary>
      <small>Only money we expect in our bank counts here. This list shows the same client payments included above.</small>
      <Table title="Expected customer payments" headers={["Job","Estimated cash date","Payment","Amount based on","Money in"]}
        rows={total.receipts.map(m=>[m.name,m.date,m.label||m.kind,m.amountBasis,m.amount])}/>
    </details>}
    {total.excludedReceipts.length>0&&<details className="cp-detail"><summary>Payments left out of the forecast · {total.excludedReceipts.length}</summary>
      <small>Across the whole plan. Check each item before adding it. A duplicate may already appear above.</small>
      <Table title="Excluded payments" headers={["Job","Estimated cash date","Payment","Why","Amount"]}
        rows={total.excludedReceipts.map(m=>[m.name,m.date||"Unknown",m.label,m.reason,m.amount])}/>
    </details>}
    {excludedCosts.length>0&&<details className="cp-detail"><summary>Costs left out of the forecast · {excludedCosts.length}</summary>
      <small>Across the whole plan. Check for a matching payment before adding any amount.</small>
      <Table title="Excluded costs" headers={["Item","Job","Estimated cash date","Why","Amount"]}
        rows={excludedCosts.map(m=>[m.label,groups.jobName(m),m.date||"Unknown",f.removed.includes(m)?"Switched off":
          m.source==="Possible duplicate"?"Check for a duplicate":!m.date?"Date needed":m.date<f.start?"Past due":"Check payment",-m.amount])}/>
    </details>}
    <details className="cp-detail"><summary>See money in and out by month</summary>
      <Table title="Monthly cash" headers={["Month","Job payments","No job linked","Other money in","All money in","Money out","Change","Left at the end"]}
        rows={[...months.map(m=>[m.name,...cash(m.r)]),["Period",...cash(total)]]}/>
      <Table title="Cash by month and job" headers={["Month / project",...cashHeaders]}
        rows={months.flatMap(({name,r,byJob})=>[...byJob.rows.map(g=>[name+" · "+g.name,...cashValues(g)]),
          [name+" total",...cashValues(r)]])}/>
    </details>
    <details className="cp-detail"><summary>See business costs and other spending</summary>
    <Table title="Internal and additional expenses" headers={["Category","Selected dates",...(scenario?["Baseline","Change"]:[])]} rows={[
      ...Array.from(new Set([...total.categories,...base.categories].map(x=>x.kind))).sort().map(k=>{
        const n=total.categories.find(c=>c.kind===k)?.amount??0,b=base.categories.find(c=>c.kind===k)?.amount??0;
        return [nameFor(k),n,...(scenario?[b,signed(n-b)]:[])]
      }),["Total",total.expenses,...(scenario?[base.expenses,signed(total.expenses-base.expenses)]:[])]
    ]}/>
    {total.cashOnly.length>0&&<Table title="Other cash payments excluded from operating income" headers={["Category","Amount"]} rows={total.cashOnly.map(k=>[nameFor(k.kind),k.amount])}/>}
    <Table title="Monthly spending detail" headers={["Month","Category","Treatment","Amount"]} rows={months.flatMap(({name,r})=>[...r.categories.map(k=>[name,nameFor(k.kind),"Operating",k.amount]),...r.cashOnly.map(k=>[name,nameFor(k.kind),"Cash only",k.amount])])}/>
    </details>
    {problems.length>0&&<details className="cp-detail"><summary>Items to review · {problems.length}</summary><ul>{problems.map(s=><li key={s}>{s}</li>)}</ul></details>}
    <p><strong>How the forecast works</strong></p>
    <small>We use costs so far to estimate how much work is left. We spread the remaining sales and costs over the days left on each job. Clients may pay on other dates. Check paydays and costs in Costs, and dates in Jobs. What-if plans never change QuickBooks.</small>
  </section>
}
