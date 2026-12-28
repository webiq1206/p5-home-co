import { budgetIssue, projectSourceIssue } from "../project-review.ts";
import Link from "next/link";
import {getSessionUser} from "../../../lib/auth.ts";
import {qboLink,type ProjectView} from "../../../lib/finance/dashboard.ts";
import type {Item} from "../../../lib/finance/project-books.ts";
import {BookCheck,ReviewMatches} from "./BookCheck.tsx";
import "./job-books.css";

const money=(n:number|null)=>n==null?"Unknown":(n/100).toLocaleString("en-US",{style:"currency",currency:"USD"});
const pct=(n:number|null,price:number|null)=>n===null||price===null||price<=0?"Unknown":(100*n/price).toFixed(1)+"%";
const when=(s:string)=>s?new Date(s).toLocaleString("en-US",{month:"short",day:"numeric",year:"numeric",hour:"numeric",minute:"2-digit",timeZone:"America/Boise"})+" MT":"Not checked";
function Source({kind,id,label}:{kind:string;id:string;label:string}){
 const href=qboLink(kind,id);
 return href?<a href={href} target="_blank" rel="noreferrer">{label}</a>:<span>{label}</span>
}
function Value({label,n,alert=false}:{label:string;n:number|null|string;alert?:boolean}){
 return <div><dt>{label}</dt><dd className={alert?"jb-neg":""}>{typeof n==="string"?n:money(n)}</dd></div>
}
function EstimateFields({x}:{x:Item}){
 const markup=x.reportedMarkup;
 const gain=x.estimateCost!==null&&!x.costCheck&&x.price!==null?x.price-x.estimateCost:null;
 return <>
   <Value label="Unit cost" n={x.estimateUnit==null?"Unknown":x.estimateUnit.toLocaleString("en-US",{style:"currency",currency:"USD",maximumFractionDigits:6})}/>
   <Value label="Estimate total cost" n={x.estimateCost}/>
   <Value label={markup===null?"Calculated markup":"QuickBooks markup"} n={markup===null?pct(gain,x.estimateCost):markup.toFixed(2)+"%"}/>
   <Value label="Estimated gross margin" n={pct(gain,x.price)}/>
 </>
}
function Quote({data,title}:{data:NonNullable<ProjectView["books"]>["quotes"];title:string}){
 if(!data.length)return null;
 return <details className="jb-block"><summary>{title} · {data.length}</summary>
   <p>Excluded from the contract and margin. Confirm the project and approval in QuickBooks.</p>
   {data.map(q=><article key={q.id}><h3><Source id={q.id} kind="Estimate" label={"Estimate "+q.doc}/> · {money(q.total)}</h3>
   {q.lines.map(x=><details className="jb-quote" key={x.key}><summary>{x.label} · {money(x.price)}</summary><p>{x.detail}</p><dl>
    <Value label="Quoted price" n={x.price}/><EstimateFields x={x}/>
   </dl></details>)}</article>)}</details>
}
function status(x:Item){
 if(x.cost===null)return "No verified budget";
 const used=x.actual+x.committed;
 if(used>x.cost)return money(used-x.cost)+" over";
 if(x.projection!==null&&x.projection>x.cost)return money(x.projection-x.cost)+" over forecast";
 if(x.complete)return used===x.cost?"On budget":money(x.cost-used)+" under";
 return money(x.cost-used)+" left";
}
function Line({row:x,provisional,allow}:{row:Item;provisional:boolean;allow:boolean}){
 const price=x.price,budget=x.cost,used=x.actual+x.committed;
 const gp=allow&&price!==null&&x.projection!==null&&x.cost!==null?price-x.projection:null;
 return <details className="jb-line"><summary>
  <span>{x.label}<small>{x.source}</small></span>
  <span><small>{price===null?"Billed":"Client price"}</small>{money(price??x.billed)}</span>
  <span><small>Collected{x.allocated?" *":""}</small>{money(x.collected)}</span>
  <span className={budget!==null&&used>budget?"jb-neg":""}><small>Cost status</small>{status(x)}</span>
 </summary>
 {x.itemName&&x.itemName!==x.label&&<p><b>{x.itemName}</b></p>}
 {x.costCheck&&<p className="jb-neg">{x.costCheck}</p>}
 {x.detail&&x.detail!==x.label&&<p>{x.detail}</p>}
 <dl>
   <Value label="Quantity" n={x.quantity===null?"Unknown":String(x.quantity)}/><Value label="Unit price" n={x.rate}/>
   {x.key.startsWith("Estimate:")&&<EstimateFields x={x}/>}
   {x.budgetQty!=null&&<Value label="Budget quantity" n={String(x.budgetQty)}/>}
   {x.budgetUnit!=null&&<Value label="Budget unit cost" n={x.budgetUnit.toLocaleString("en-US",{style:"currency",currency:"USD",maximumFractionDigits:6})}/>}
   <Value label="Client price" n={price}/><Value label="Net billed" n={x.billed}/>
   <Value label={x.allocated?"Allocated receipts *":"Collected"} n={x.collected}/>
   <Value label={x.allocated?"Allocated open *":"Open invoice"} n={x.open}/>
   <Value label={provisional?"Before unmatched draws":"Still to bill"} n={price===null?null:Math.max(0,price-x.billed)}/>
   <Value label="Cost budget" n={budget}/><Value label="Actual cost" n={x.actual}/>
   <Value label="Paid cost" n={x.paid}/><Value label="Unpaid cost" n={x.actual-x.paid}/><Value label="Open orders" n={x.committed}/>
   <Value label="Budget less costs and orders" n={budget===null?null:budget-used} alert={budget!==null&&used>budget}/>
   <Value label="Projected cost" n={x.projection}/><Value label="Projected gross profit" n={gp}/><Value label="Projected gross margin" n={pct(gp,price)}/>
 </dl>
 {x.allocated&&<p>* Estimated split based on each line’s share of the invoice. Check the invoice for the exact open balance.</p>}
 {x.docId&&<Source kind={x.key.startsWith("Estimate:")?"Estimate":x.source.split(" ")[0]} id={x.docId} label={"View "+x.source.split(" · ")[0]}/>}
 {x.bills.map((d,i)=><p key={i}><Source kind={d.type} id={d.id} label={d.type+" "+d.doc}/> · {money(d.amount)} {d.label!==x.detail&&d.label}</p>)}
 {x.costs.map(c=><p key={c.key}><Source kind={c.txnType} id={c.qboId} label={[c.txnType,c.docNumber,c.vendor].filter(Boolean).join(" ")}/> · {money(Math.round(c.amount*100))}</p>)}
 </details>
}
export default async function JobBooks({view:v,filter}:{view:ProjectView;filter?:string}){
 const viewer=await getSessionUser();
 if(!viewer||!["manager","administrator"].includes(viewer.role))return null;
 const b=v.books,r=v.result;
 if(!b)return <section className="app-card">No QuickBooks project link. Review this job in Finance.</section>;
 const stale=b.stale || b.currentLink === false;
 const cost=Math.round(r.actualCost*100),orders=Math.round(r.committed*100),contract=Math.round(r.revisedContract*100);
 const budget=budgetIssue(v)?null:Math.round(r.revisedBudget*100);
 const ready = budget !== null && !projectSourceIssue(v);
 const net=b.billed-b.credits;
 const rows=b.lines.filter(x=>filter==="over"?x.cost!==null&&x.actual+x.committed>x.cost:filter==="under"?x.cost!==null&&x.complete&&x.actual+x.committed<x.cost:filter==="open"?x.open>0:filter==="missing"?x.cost===null:true);
 return <section data-keep className="jb">
   <div className="jb-block">
    <h2>QuickBooks project</h2>
    <p className={stale?"jb-neg":""}>{stale?"Check connection or stale data":"Accounting sync"} · {when(b.last)}</p>
    <BookCheck id={v.head.id} administrator={viewer.role==="administrator"} budget={b.budgetId} connected={b.connected} linked={!!b.project}/>
    <dl className="jb-total">
      <Value label="Contract with changes" n={contract||null}/><Value label="Net billed" n={net}/>
      <Value label="Collected on invoices" n={b.received}/><Value label="Open invoices" n={b.outstanding}/>
      <Value label="Still to bill" n={contract?Math.max(0,contract-net):null}/>
      <Value label="Remaining to collect" n={contract?Math.max(0,contract-b.received-b.unapplied):b.outstanding}/>
      <Value label="Cost budget" n={budget}/><Value label="Actual costs" n={cost}/>
      <Value label="Open orders" n={orders}/><Value label="Budget left after orders" n={budget===null?null:budget-cost-orders} alert={budget!==null&&cost+orders>budget}/>
      <Value label="Budgeted gross margin" n={ready&&v.plan?v.plan.grossPct.toFixed(2)+"%":"Unknown"}/>
      <Value label="Budgeted net margin" n={ready&&v.plan?v.plan.netPct.toFixed(2)+"%":"Unknown"}/>
      <Value label="P5 labor within budget" n={Math.round(v.labor.amount*100)}/>
      <Value label="Payroll within P5 labor" n={Math.round(v.labor.covered*100)}/>
      <Value label="Total office recovery" n={v.allocation?Math.round(v.allocation.total*100):null}/>
      <Value label="Added beyond budget" n={v.plan?Math.round(r.companyCost*100):null}/>
      <Value label="Projected gross margin" n={ready&&contract?pct(Math.round(r.projectedGrossProfit*100),contract):"Unknown"}/>
      <Value label="Projected net margin" n={ready&&contract&&r.projectedNetPct!==null?pct(Math.round(r.projectedNetProfit*100),contract):"Unknown"}/>
    </dl>
    {b.deposits>0&&<p>Collections include {money(b.deposits)} in deposits recorded on invoices.</p>}
    {b.unapplied!==0&&<p>Unapplied receipts · {money(b.unapplied)}</p>}
    {b.credits!==0&&<p>Customer credits · {money(b.credits)}</p>}
    <details className="jb-native"><summary>Estimate costs · {b.estimates.reduce((n,d)=>n+d.covered,0)} of {b.estimates.reduce((n,d)=>n+d.count,0)} priced lines</summary>
     <p>Markup uses cost as the denominator. Gross margin uses client price. Calculated markup only appears when QuickBooks supplies a usable cost and price.</p>
     {b.estimates.map(d=><article key={d.id}><h3><Source kind="Estimate" id={d.id} label={"Estimate "+d.doc}/></h3>
       <p>{d.covered} of {d.count} priced lines have costs. {d.conflict?"Totals disagree. Review in QuickBooks.":d.covered<d.count?"Check missing costs in QuickBooks.":""}</p>
       <dl><Value label="Reported total cost" n={d.header||null}/><Value label="Known line costs" n={d.sum||null}/></dl>
     </article>)}
     {!b.estimates.length&&<p>No accepted estimates returned for this project.</p>}
    </details>
    {b.divisions.length>0&&<details className="jb-native"><summary>Costs by division · {b.divisions.length}</summary>
     <p>Only matched items appear here. Unassigned costs stay in job totals. Budgeted net includes office hours once. Line margins use the original cost assignments.</p>
     {b.divisions.map(d=><article key={d.division}><h3>Div {d.division}</h3>
       <dl><Value label="Client price" n={d.price}/><Value label="Cost budget" n={d.cost}/>
       <Value label="Actual cost" n={d.actual}/><Value label="Open orders" n={d.committed}/>
       <Value label="Remaining budget" n={d.cost===null?null:d.cost-d.actual-d.committed}/>
       <Value label="Budget margin" n={pct(stale||d.cost===null?null:d.price-d.cost,d.price)}/></dl>
     </article>)}
    </details>}
    {!b.projectsEnabled&&!b.native&&<p>Projects access is unconfirmed. <Link prefetch={false} href="/admin/finance/projects">Check QuickBooks access</Link></p>}
    {b.native?<details className="jb-native"><summary>Project budget {b.native.id} · {b.native.archived?"Archived":b.native.state}</summary>
      <p>Checked {when(b.native.updated)}. Only current, locked budgets count toward projections.</p>
      {b.native.items.map(x=><p key={x.key}>{x.budgetItemName?x.budgetItemName+" · ":""}{x.label} · Cost {money(x.cost)} · Revenue {money(x.price)}</p>)}</details>:<p>No standalone budget linked. Available cost figures come from approved estimates or P5 job budgets.</p>}
    {b.notes.map(n=><p key={n}>{n}</p>)}
    {b.unmatched>0&&b.price>0&&<p>Unmatched draws reduce the job balance. Individual unbilled lines are provisional until those draws are matched.</p>}
   </div>
   {viewer.role==="administrator"&&b.review.length>0&&<ReviewMatches id={v.head.id} version={b.mapVersion} sources={b.review} targets={b.targets}/>}
   <div className="jb-block" id="line-items"><h2>Line items</h2><p>Expand a line to see billing, expenses and margin. Remaining budget is only a saving once work is complete.</p>
    <nav aria-label="Filter job lines">{[["all","All"],["open","Open balances"],["over","Over budget"],["under","Under budget"],["missing","Missing cost"]].map(([key,name])=><a key={key} href={"?tab=lines&show="+key+"#line-items"} aria-current={(filter||"all")===key?"page":undefined}>{name}</a>)}</nav>
    {!rows.length&&<p>{b.lines.length?"No matching lines.":"No approved estimate or invoice lines have been returned for this job."}</p>}
    {rows.map(x=><Line key={x.key} row={x} allow={!stale&&b.complete&&!b.loose.length&&(!b.independent||x.source.includes("QuickBooks budget"))} provisional={!!b.unmatched&&!!b.price}/>)}
   </div>
   {b.summary.length>0&&<details className="jb-block"><summary>Invoices and credits · {b.summary.length}</summary>
     {b.summary.map(s=><article key={s.type+s.id}><Source id={s.id} kind={s.type} label={s.type+" "+s.doc}/><dl>
       <Value label="Total" n={s.total}/>{s.deposit>0&&<Value label="Deposit included" n={s.deposit}/>}<Value label="Collected" n={s.received}/><Value label="Open" n={s.open}/>
     </dl></article>)}</details>}
   <Quote title="Pending project estimates" data={b.quotes}/><Quote title="Parent customer estimates" data={b.parentQuotes}/>
   {!!b.loose.length&&<details className="jb-block"><summary>Unmatched costs · {b.loose.length}</summary>
     {b.loose.map(c=><p key={c.key}><Source kind={c.txnType} id={c.qboId} label={c.vendor||c.txnType}/> · {money(Math.round(c.amount*100))} · {c.description||c.itemName||c.accountName}</p>)}<a href="?tab=costs">Review cost assignments</a>
   </details>}
 </section>
}
