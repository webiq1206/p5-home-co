import type {FinancialDetails} from "./sources.ts";
import type {Register} from "./job-register.ts";
import type {Forecast} from "./model.ts";

// A credit is the applied part of an invoice at the time of the snapshot.
// Its issue date is never evidence of when money reached a bank. Do not add
// Payments, Deposits or draws to this invoice view, or feed it back to plan().
type Invoice = Pick<FinancialDetails["documents"][number],
 "id"|"number"|"kind"|"status"|"job"|"date"|"amount"|"open"|"customer">;
type Calendar = {start:string; end:string};
type Projection = {jobs:Pick<Forecast["jobs"][number],"id"|"name">[];
 events:Pick<Forecast["events"][number],"job"|"date"|"amount">[]};
export function priorInvoices(documents:Invoice[]|undefined,register:Register|undefined,
 today:string,range:Calendar,forecast:Projection){
 const year=String(Number(range.start.slice(0,4))-1);
 const rows=forecast.jobs.map(j=>({job:j.id,name:j.name,applied:0,incoming:0,outgoing:0}));
 const jobs=new Map(rows.map(r=>[r.job,r]));
 for(const m of forecast.events){
   const r=jobs.get(m.job);
   if(!r||m.date<range.start||m.date>range.end)continue;
   if(m.amount>0)r.incoming+=m.amount;
   else r.outgoing-=m.amount;
 }
 const planned=rows.filter(r=>r.incoming||r.outgoing);
 const inPlan=new Set(planned.map(j=>j.job));
 const invoices:{id:string;number:string;date:string;name:string;applied:number;open:number;included:boolean}[]=[];
 const seen=new Set<string>();
 const known=new Map(register?.documents.filter(d=>d.kind==="Invoice").map(d=>["Invoice:"+d.id,d]));
 let review=!documents||!register;
 const unsettled=register?.documents.filter(d=>d.kind==="Invoice"&&d.amount!==0)??[];
 if(unsettled.length!==new Set(unsettled.map(d=>d.id)).size)review=true;
 for(const d of documents??[]){
   if(d.kind!=="Invoice")continue;
   if(seen.has(d.id)){review=true;continue}
   seen.add(d.id);
   if(d.status==="Void"||d.amount===0&&d.open===0)continue;
   if(!/^\d{4}-\d{2}-\d{2}$/.test(d.date)){review=true;continue}
   if(!d.date.startsWith(year+"-")||d.date>today)continue;
   const doc=known.get(d.id);
   if(!doc||doc.problem||doc.job!==d.job||doc.amount!==d.amount||doc.balance!==d.open||
     !d.job||!Number.isSafeInteger(d.amount)||d.open===null||!Number.isSafeInteger(d.open)||
     d.open<0||d.open>d.amount){review=true;continue}
   const applied=d.amount-d.open;
   const job=jobs.get(d.job);
   if(job)job.applied+=applied;
   invoices.push({id:d.id,number:d.number,date:d.date,name:job?.name||d.customer,applied,open:d.open,included:inPlan.has(d.job)});
 }
 if(unsettled.some(d=>!seen.has("Invoice:"+d.id)))review=true;
 const sum=(list:typeof invoices)=>list.reduce((n,v)=>n+v.applied,0);
 const byJob=planned.reduce((n,j)=>n+j.applied,0);
 const total=sum(invoices);
 const other=sum(invoices.filter(d=>!d.included));
 if(total!==byJob+other||!Number.isSafeInteger(total))review=true;
 return {year,planned:planned.sort((a,b)=>b.applied-a.applied||b.incoming-a.incoming),
   invoices:invoices.sort((a,b)=>a.date.localeCompare(b.date)),review,byJob,total,other};
}
