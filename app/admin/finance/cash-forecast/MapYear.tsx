import type {ReactNode} from "react";
import {money,type Forecast} from "./model.ts";
import {bucket,titles,type Bucket} from "./monthly-money.ts";
import type {Period} from "./map-reserves.ts";
import {buildSummary,jobTitle,type InvoiceContext} from "./map-job-cash.ts";
import "./map-year.css";

/** Work only from movements included in the visible period, never from contract totals. */
export function MapYear({row,f,scope,credits}:{row:Period;f:Forecast;scope?:ReactNode;credits?:InvoiceContext}){
 const byJob=new Map<number,{received:number;paid:number}>();
 const expenses=new Map<Bucket,number>();
 let costs=0,otherIn=0;
 for(const point of row.points)for(const move of point.items){
   if(!move.amount)continue;
   const group=bucket(move);
   if(move.amount<0&&group!=="jobs"){
     expenses.set(group,(expenses.get(group)??0)-move.amount);
     continue;
   }
   if(move.amount>0&&!move.job&&move.source!=="Scenario job"){
     otherIn+=move.amount;
     continue;
   }
   const job=byJob.get(move.job)??{received:0,paid:0};
   if(move.amount>0)job.received+=move.amount;
   else{job.paid-=move.amount;costs-=move.amount}
   byJob.set(move.job,job);
 }
 const after=row.incoming-costs,company=row.outgoing-costs;
 const names=new Map(f.jobs.map(j=>[j.id,j.name]));
 const jobs=Array.from(byJob,([id,v])=>{
   const name=names.get(id)??(id?"Project "+id:"Scenario jobs");
   return {id,name,title:jobTitle(name),...v,net:v.received-v.paid,prior:credits?.applied?.get(id)};
 }).sort((a,b)=>a.title.localeCompare(b.title)||a.id-b.id);
 const year=row.start.slice(0,4);
 const builds=buildSummary(f,row);
 const bills=Array.from(expenses).sort((a,b)=>b[1]-a[1]);
 const amount=(label:string,value:number)=> <div className="mp-metric" key={label}><span>{label}</span><b>{money(value)}</b></div>;
 return <section className="my-year">
   <section>
   <h3>{row.net<0?"Why cash falls":row.net>0?"Why cash rises":"Why cash stays level"}</h3>
   <p aria-live="polite">{after<0?
     "Project payments alone exceed receipts by "+money(-after)+". Company payments add "+money(company)+".":
     "After project payments, "+money(after)+" remains from receipts. Company payments total "+money(company)+"."}</p>
   {amount("Money in",row.incoming)}
   {amount("Project payments",-costs)}
   {amount("Company payments",-company)}
   <div className={"md-total"+(row.net<0?" md-out":"")}>{amount("Cash change",row.net)}</div>
   {amount("Opening cash",row.opening)}
   {amount("Closing cash",row.closing)}
   </section>
   {scope}
   {jobs.length>0&&<section><h3>Payments and costs by job</h3>
    <p>Customers may pay before work is finished. “Cash used” means this year’s job payments exceed new receipts. Profit depends on the whole job.</p>
    {credits&&(credits.applied?
     <p className="my-key">Earlier payments and adjustments credited to {credits.year} invoices are shown separately. They never count as new cash in {year}.</p>:
     <p className="my-key my-unverified" role="status">Check QuickBooks. Earlier credits are hidden until the invoice records agree and are up to date.</p>)}
    {jobs.map(j=>{
      const build=builds.find(b=>b.id===j.id);
      return <article key={j.id} className="my-job" aria-label={j.name}>
       <h4 title={j.name}>{jobs.some(other=>other.id!==j.id&&other.title===j.title)?j.name:j.title}</h4>
       {credits&&!!j.prior&&<div className="my-earlier"><span>Already credited on {credits.year} invoices</span><b>{money(j.prior)}</b></div>}
       <dl>
        <div><dt>{year} money in</dt><dd>{money(j.received)}</dd></div>
        <div><dt>{year} money out</dt><dd>{money(j.paid)}</dd></div>
        <div className="my-change"><dt>{year} cash {j.net<0?"used":j.net>0?"added":"change"}</dt><dd>{money(Math.abs(j.net))}</dd></div>
       </dl>
       {build&&<div className="my-phases">
         <strong>How the {year} totals break down</strong>
         {build.parts.map(p=><div key={p.title}>
           <b>{p.title}{p.state&&" · "+p.state}</b>
           {(!!p.incoming||!!p.outgoing)&&<span>{money(p.incoming)} in · {money(p.outgoing)} out</span>}
         </div>)}
         {build.asOf&&<span>Using the saved estimate until QuickBooks updates.</span>}
       </div>}
      </article>;
    })}
   </section>}
   {!!otherIn&&amount("Other receipts",otherIn)}
   {bills.length>0&&<section><h3>Company payments</h3>
     {bills.map(([key,total])=>amount(titles[key],total))}
     {bills.length>1&&<div className="md-total">{amount("Total company payments",company)}</div>}
   </section>}
   <p>Moving money between P5 accounts leaves total cash unchanged. Moving money into savings leaves less available for bills.</p>
 </section>;
}
