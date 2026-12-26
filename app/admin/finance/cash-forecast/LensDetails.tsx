"use client";
import {useState} from "react";
import type {FinancialDetails} from "./sources.ts";
import {day,money,type Snapshot,type Forecast} from "./model.ts";
import {percent,performance,possibleDuplicates} from "./insights.ts";
import {projectUrl} from "./projects.ts";

export const show=(n:number|null)=>n===null?"Unknown":money(n);
export function Stat({title,n,note}:{title:string;n:number|null;note?:string}){
 return <div><small>{title}</small><b className={n!==null&&n<0?"cp-bad":""}>{show(n)}</b>{note&&<small>{note}</small>}</div>;
}

export function detailsFor(f:Forecast,d:Snapshot,detail:FinancialDetails|null,job:string,query:string,division:string,kind:string,start:string,end:string){
 const q=query.toLowerCase().trim();
 const has=(id:number)=>!job||id===Number(job);
 const dates=(date:string)=>(!start||date>=start)&&(!end||date<=end);
 const words=(...parts:string[])=>!q||parts.join(" ").toLowerCase().includes(q);
 const projects=f.jobs.filter(j=>has(j.id));
 const contractJobs=projects.filter(j=>j.signed||j.stage==="Completed"&&j.contract+j.approved>0);
 const totals=performance(job?projects:contractJobs);
 const lines=(detail?.jobs??[]).filter(j=>has(j.id)).flatMap(j=>j.lines.map(l=>({...l,id:j.id,job:j.name})));
 const selected=lines.filter(l=>(!division||l.division===division)&&words(l.vendor,l.label,l.division,l.key,l.job,l.source));
 const docs=(detail?.documents??[]).filter(t=>has(t.job)&&dates(t.date)&&(!kind||t.kind===kind)&&words(t.number,t.customer,t.kind,t.status));
 const posted=d.actuals.filter(t=>has(t.job)&&dates(t.date)&&(!kind||t.kind===kind)&&words(t.party??"",t.label,t.kind,t.document??""));
 const duplicate=possibleDuplicates(d.actuals);
 const months=[...(detail?.months??[])].sort((a,b)=>b.month.localeCompare(a.month));
 return {projects,contractJobs,totals,lines,selected,docs,posted,duplicate,months};
}

export function LensDetails({d,f,detail,inspect,exportReport,marginTarget}:{d:Snapshot;f:Forecast;detail:FinancialDetails|null;
 inspect:(id:number)=>void;exportReport:(format:"pdf"|"xlsx",sections:{title:string;headers:string[];rows:(string|number|null)[][]}[],note:string)=>void; marginTarget:number}){
 const [job,choose]=useState(""),[division,code]=useState(""),[kind,type]=useState(""),[q,search]=useState("");
 const [start,from]=useState(""),[end,through]=useState(""),[limit,more]=useState(18);
 const {projects,contractJobs,totals:t,lines,selected,docs,posted,duplicate,months}=detailsFor(f,d,detail,job,q,division,kind,start,end);
 const known=months.find(m=>m.income!==null&&m.net!==null&&m.gross!==null);
 const latest=months[0],prior=months[1];
 const slipping=latest?.income&&latest.income>0&&prior?.income&&prior.income>0&&prior.net!==null&&latest.net!==null&&latest.net/latest.income<prior.net/prior.income;
 const over=projects.filter(j=>j.budget>0&&j.actual+j.committed>j.budget);
 const below=contractJobs.filter(j=>j.net!==null&&j.net*100<(j.contract+j.approved)*marginTarget);
 const flags=(detail?.jobs??[]).filter(j=>!job||j.id===+job).flatMap(j=>j.flags.map(note=>({...j,note})));
 const warnings=over.length+below.length+flags.length+Number(!!slipping);
 const upcoming=d.moves.filter(m=>m.source==="QuickBooks"&&m.amount<0&&m.date&&m.date<=day(d.today,7));
 const cashDates=new Map(f.events.map(m=>[m.id,m.date]));
 const kinds=[...new Set([...d.actuals,...(detail?.documents??[])].map(r=>r.kind))].sort();
 const sections=[
   {title:"Project costs by line",headers:["Project","Code / scope","Vendor","Client","Budget","Actual","Budget left"],rows:selected.map(l=>[l.job,l.division+" "+l.label,l.vendor,l.price,l.budget,l.actual,l.budget===null?null:l.budget-l.actual])},
   {title:"Sales records (do not sum)",headers:["Record date","Due date","Type","Number","Customer","Status","Amount","Open"],rows:docs.map(l=>[l.date,l.due,l.kind,l.number,l.customer,l.status,l.amount,l.open])},
   {title:"Posted activity (do not sum)",headers:["Date","Type","Description","Amount","Review"],rows:posted.map(l=>[l.date,l.kind,l.label,l.amount,duplicate.has(l.id)?"Possible repeat":""])},
   {title:"Company results",headers:["Month","Revenue","Gross","Net","Net margin"],rows:months.map(m=>[m.month,m.income,m.gross,m.net,percent(m.net,m.income??0)])}
 ];
 return <>
  {!detail&&<p role="alert" className="cp-bad">QuickBooks line detail and income history are unavailable. Check the connection.</p>}
  <details className="fl-expand"><summary>What needs attention <span>{money(d.overdue)} overdue · {upcoming.length} payments to check</span></summary>
    {d.overdue>0&&<a href="/admin/finance/customers">Check overdue invoices and when we expect payment</a>}
    {upcoming.map(m=><p key={m.id}>{m.label} · {money(-m.amount)}
      <small>{m.needsDate?"QuickBooks due date missing":"QuickBooks due date "+m.date+(m.date<d.today?" · past due":"")}
        {" · "}{cashDates.has(m.id)?"Estimated payment "+cashDates.get(m.id):"Check payment timing"}</small></p>)}
    {slipping&&<p className="cp-bad">We kept less profit per dollar of sales than last month. Check if this month is still in progress.</p>}
    {!!duplicate.size&&<p>{duplicate.size} entries have the same name, date, amount and type. Check for repeats in the list below before making changes.</p>}
    {over.map(j=><button key={j.id} onClick={()=>inspect(j.id)}>{j.name} · {money(j.actual+j.committed-j.budget)} over budget after counting costs we agreed to pay</button>)}
    {below.map(j=><p key={j.id}>{j.name} · projected net {percent(j.net,j.contract+j.approved)} is below {marginTarget}%. Review unpriced changes and remaining costs.</p>)}
    {flags.slice(0,limit).map((j,i)=><p key={i}><a href={projectUrl(j.id,"lines")}>{j.name}</a> · {j.note}</p>)}
    {flags.length>limit&&<button onClick={()=>more(limit+30)}>Show more checks</button>}
    {!warnings&&<small>See the data checks below for additional company and schedule gaps.</small>}
  </details>
  <details className="fl-expand"><summary>Profit and business costs <span>{known?known.month+" · "+show(known.net)+" net":"Check profit and loss"}</span></summary>
   <p>Posted QuickBooks {detail?.basis||"profit and loss"} results. This month may still be in progress. A customer may pay us before we earn the money.</p>
   {detail?.sync&&<small>Report through last sync · {new Date(detail.sync).toLocaleString("en-US",{timeZone:"America/Boise"})} MT</small>}
   {!months.length&&<p role="status">No usable profit and loss report returned. Refresh QuickBooks and check report access.</p>}
   {months.map(m=><details className="cp-detail" key={m.month}><summary>{m.month} · {show(m.income)} revenue · {show(m.net)} net</summary>
    <div className="fl-stats"><Stat title="Revenue" n={m.income}/><Stat title="Gross profit" n={m.gross} note={percent(m.gross,m.income??0)}/><Stat title="Net income" n={m.net} note={percent(m.net,m.income??0)}/></div>
    {d.actualMonths?.find(v=>v.month===m.month)?.lines.map((l,i)=><div className="cp-line" key={i}><span>{l.name}</span><b>{money(l.amount)}</b></div>)}
    <small>Each percent shows how much we keep per $100 of sales. See Costs for the monthly plan.</small>
   </details>)}
  </details>
  <details className="fl-expand"><summary>Projects and QuickBooks detail <span>{contractJobs.length} priced {contractJobs.length===1?"job":"jobs"} · {money(t.price)} revised value</span></summary>
    <label>Project<select value={job} onChange={e=>{choose(e.target.value);code("");more(18)}}><option value="">All signed and completed work</option>{f.jobs.map(j=><option key={j.id} value={j.id}>{j.name} · {j.stage}</option>)}</select></label>
    <div className="fl-stats">
      <Stat title="Client price" n={t.price} note="Including approved changes"/>
      <Stat title="Collected" n={t.received}/><Stat title="Unpaid invoices" n={t.due}/>
      <Stat title="Cost to finish" n={t.complete===null||t.actual===null?null:Math.max(0,t.complete-t.actual)} note={t.complete===null?"Final profit still unknown":"Includes unfinished work"}/>
      <Stat title="Budget left" n={t.variance} note={percent(t.variance,t.budget??0)+(t.variance!==null&&t.variance<0?" · over budget":" · left")}/>
      <Stat title="Profit on work done" n={t.earnedProfit} note={percent(t.earnedProfit,t.earned)+" · of sales earned"}/>
      <Stat title="Costs so far" n={t.actual}/><Stat title="Costs we agreed to pay" n={t.committed}/><Stat title="Estimated final cost" n={t.complete}/>
      <Stat title="Projected gross profit" n={t.forecast} note={percent(t.forecast,t.price)}/>
    </div>
    <small>{job?"Selected job · "+(projects[0]?.stage??"Check selection")+".":"Totals cover priced signed and completed jobs. Detail below includes proposals for review."} {t.variance===null?"We need every budget to show how much is left.":""} Profit depends on the cost to finish. Money left in the budget may still be needed for work ahead.</small>
    {projects.map(j=><button key={j.id} className="fl-job" onClick={()=>inspect(j.id)}><span>{j.name}<small>{j.stage} · {money(j.actual)} spent</small></span><span>{j.budget?money(Math.abs(j.budget-j.actual))+(j.budget<j.actual?" over budget":" left"):"Review budget"} ›</span></button>)}
    <div className="fl-fields"><label>Vendor, item or reference<input type="search" value={q} onChange={e=>search(e.target.value)}/></label>
    <label>Cost division<select value={division} onChange={e=>code(e.target.value)}><option value="">All cost lines</option>{[...new Set(lines.map(l=>l.division))].filter(Boolean).sort().map(v=><option key={v}>{v}</option>)}</select></label></div>
    <details className="cp-detail"><summary>Budget lines · {selected.length}</summary>
      {selected.slice(0,limit).map((l,i)=><details className="cp-detail" key={i}><summary>{l.division||"Unassigned"} · {l.label} · {money(l.actual)} spent</summary>
        <p>{l.job} · {l.vendor||"Vendor unavailable"} · {l.source} · {l.key}</p>
        <div className="fl-stats"><Stat title="Budget" n={l.budget}/><Stat title="Client price" n={l.price}/><Stat title="Actual" n={l.actual}/>
          <Stat title="Paid" n={l.paid}/><Stat title="Costs we agreed to pay" n={l.committed}/>
          <Stat title="Budget left" n={l.budget===null?null:l.budget-l.actual} note={l.budget?percent(l.budget-l.actual,l.budget):"Unknown"}/>
          <Stat title="Price minus costs" n={l.price===null?null:l.price-l.actual} note={l.price?percent(l.price-l.actual,l.price):"Unknown"}/>
        </div><a href={projectUrl(l.id,"lines")}>Open job cost detail</a></details>)}
      {selected.length>limit&&<button onClick={()=>more(limit+30)}>More lines</button>}
    </details>
    <div className="fl-fields"><label>Transaction type<select value={kind} onChange={e=>type(e.target.value)}><option value="">All records</option>{kinds.map(v=><option key={v}>{v}</option>)}</select></label>
      <label>Posted from<input type="date" value={start} onChange={e=>from(e.target.value)}/></label><label>Through<input type="date" value={end} min={start} onChange={e=>through(e.target.value)}/></label>
    </div>
    {end&&end<start&&<p role="alert">Choose an end date on or after the start.</p>}
    <small>Dates and types narrow the records below. Due dates tell us when payment is owed. We use the posted payment to see when it happened. A quote, invoice, payment and deposit may all show the same money. Count it once.</small>
    <details className="cp-detail"><summary>Sales records · {docs.length}</summary>
     {docs.slice(0,limit).map(t=><div className="cp-line" key={t.id}><span>{t.customer} · {t.kind} {t.number} · {t.status}<small>{t.date} {t.due?" · Due "+t.due:""}{t.job?"":" · Check assignment"}</small>{t.link&&<a href={t.link} rel="noreferrer" target="_blank">QuickBooks</a>}</span><strong>{money(t.amount)}{t.open!==null&&<small>{money(t.open)} open</small>}</strong></div>)}
     {docs.length>limit&&<button onClick={()=>more(limit+30)}>More records</button>}
    </details>
    <details className="cp-detail"><summary>Posted activity · {posted.length}</summary>
     {posted.slice(0,limit).map((m,i)=><div className="cp-line" key={i}><span>{m.label}<small>{m.date} · {m.kind}{duplicate.has(m.id)?" · Possible repeat":""}{m.job?"":" · Company or unassigned"}</small>{m.link&&<a href={m.link} target="_blank" rel="noreferrer">QuickBooks</a>}</span><strong>{money(m.amount)}</strong></div>)}
     {posted.length>limit&&<button onClick={()=>more(limit+30)}>More activity</button>}
    </details>
    <div className="cp-actions"><button onClick={()=>{choose("");search("");code("");type("");from("");through("")}}>Clear filters</button>
      {(["pdf","xlsx"] as const).map(fmt=><button key={fmt} disabled={!!end&&end<start} onClick={()=>exportReport(fmt,sections,["Posted",start||"earliest","to",end||"latest",kind,division,q,job?projects[0]?.name:"All jobs","Company results cover all report months."].filter(Boolean).join(" "))}>Detail {fmt==="pdf"?"PDF":"Excel"}</button>)}</div>
  </details>
 </>;
}
