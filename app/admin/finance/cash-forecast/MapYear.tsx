import type {ReactNode} from "react";
import {money,type Forecast} from "./model.ts";
import {bucket,titles,type Bucket} from "./monthly-money.ts";
import type {Period} from "./map-reserves.ts";
import "./map-year.css";

/** Work only from movements included in the visible period, never from contract totals. */
export function MapYear({row,f,scope}:{row:Period;f:Forecast;scope?:ReactNode}){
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
 const jobs=Array.from(byJob,([id,v])=>({id,...v,net:v.received-v.paid})).sort((a,b)=>a.net-b.net);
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
   {jobs.some(j=>j.net<0)&&<p>Earlier deposits don’t come in again. A profitable job can use cash this year if the customer paid before the work was finished.</p>}
   </section>
   {scope}
   {jobs.length>0&&<section><h3>Cash by job</h3>
    {jobs.map(j=><details key={j.id} className="md-group">
      <summary><span>{names.get(j.id)??(j.id?"Project "+j.id:"Scenario jobs")}</span><b className={j.net<0?"mp-red":""}>{money(j.net)}</b></summary>
      <div className="md-body">{amount("Scheduled receipts",j.received)}{amount("Scheduled payments",-j.paid)}</div>
    </details>)}
   </section>}
   {!!otherIn&&amount("Other receipts",otherIn)}
   {bills.length>0&&<section><h3>Company payments</h3>
     {bills.map(([key,total])=>amount(titles[key],total))}
     {bills.length>1&&<div className="md-total">{amount("Total company payments",company)}</div>}
   </section>}
   <p>Moving money between P5 accounts leaves total cash unchanged. Moving money into savings leaves less available for bills.</p>
 </section>;
}
