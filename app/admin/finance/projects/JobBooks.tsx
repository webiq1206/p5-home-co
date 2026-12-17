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
function Quote({data,title}:{data:NonNullable<ProjectView["books"]>["quotes"];title:string}){
 if(!data.length)return null;
 return <details className="jb-block"><summary>{title} · {data.length}</summary>
   <p>Excluded from the contract and margin. Confirm the project and approval in QuickBooks.</p>
   {data.map(q=><article key={q.id}><h3><Source id={q.id} kind="Estimate" label={"Estimate "+q.doc}/> · {money(q.total)}</h3>
   {q.lines.map(x=><details className="jb-quote" key={x.key}><summary>{x.label} · {money(x.price)}</summary><p>{x.detail}</p><dl>
    <Value label="Quoted price" n={x.price}/><Value label="Estimated cost" n={x.cost}/><Value label="Quoted margin" n={pct(x.price!==null&&x.cost!==null?x.price-x.cost:null,x.price)}/>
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
function Line({row:x,provisional}:{row:Item;provisional:boolean}){
 const price=x.price,budget=x.cost,used=x.actual+x.committed;
 const gp=price!==null&&x.projection!==null&&x.cost!==null?price-x.projection:null;
 return <details className="jb-line"><summary>
  <span>{x.label}<small>{x.source}</small></span>
  <span><small>{price===null?"Billed":"Client price"}</small>{money(price??x.billed)}</span>
  <span><small>Collected{x.allocated?" *":""}</small>{money(x.collected)}</span>
  <span className={budget!==null&&used>budget?"jb-neg":""}><small>Cost status</small>{status(x)}</span>
 </summary>
 {x.detail&&x.detail!==x.label&&<p>{x.detail}</p>}
 <dl>
   <Value label="Quantity" n={x.quantity===null?"Unknown":String(x.quantity)}/><Value label="Unit price" n={x.rate}/>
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
 const stale=!b.connected||!b.last||Date.now()-Date.parse(b.last)>36*3600000;
 const cost=Math.round(r.actualCost*100),orders=Math.round(r.committed*100),contract=Math.round(r.revisedContract*100);
 const budget=r.revisedBudget>0&&!v.linesWithoutBudget?Math.round(r.revisedBudget*100):null;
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
      <Value label="Projected gross margin" n={budget!==null&&contract&&!stale?pct(Math.round(r.projectedGrossProfit*100),contract):"Unknown"}/>
      <Value label="Projected net margin" n={budget!==null&&contract&&!stale&&v.companyOverheadRateUsed>0?pct(Math.round(r.projectedNetProfit*100),contract):"Unknown"}/>
    </dl>
    {b.deposits>0&&<p>Collections include {money(b.deposits)} in deposits recorded on invoices.</p>}
    {b.unapplied!==0&&<p>Unapplied receipts · {money(b.unapplied)}</p>}
    {b.credits!==0&&<p>Customer credits · {money(b.credits)}</p>}
    {b.native?<details className="jb-native"><summary>Project budget {b.native.id} · {b.native.archived?"Archived":b.native.state}</summary>
      <p>Checked {when(b.native.updated)}. Only current, locked budgets count toward projections.</p>
      {b.native.items.map(x=><p key={x.key}>{x.label} · Cost {money(x.cost)} · Revenue {money(x.price)}</p>)}</details>:<p>No standalone budget linked. Available cost figures come from approved estimates or P5 job budgets.</p>}
    {b.notes.map(n=><p key={n}>{n}</p>)}
    {b.unmatched>0&&b.price>0&&<p>Unmatched draws reduce the job balance. Individual unbilled lines are provisional until those draws are matched.</p>}
   </div>
   {viewer.role==="administrator"&&b.review.length>0&&<ReviewMatches id={v.head.id} version={b.mapVersion} sources={b.review} targets={b.targets}/>}
   <div className="jb-block" id="line-items"><h2>Line items</h2><p>Expand a line to see billing, expenses and margin. Remaining budget is only a saving once work is complete.</p>
    <nav aria-label="Filter job lines">{[["all","All"],["open","Open balances"],["over","Over budget"],["under","Under budget"],["missing","Missing cost"]].map(([key,name])=><a key={key} href={"?tab=lines&show="+key+"#line-items"} aria-current={(filter||"all")===key?"page":undefined}>{name}</a>)}</nav>
    {!rows.length&&<p>{b.lines.length?"No matching lines.":"No approved estimate or invoice lines have been returned for this job."}</p>}
    {rows.map(x=><Line key={x.key} row={x} provisional={!!b.unmatched&&!!b.price}/>)}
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
