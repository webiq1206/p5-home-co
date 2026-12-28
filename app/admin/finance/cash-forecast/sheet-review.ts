import {allocationSource,phaseBudget,phaseOf,type Allocation} from "./job-planning.ts";
import type {MoneyMapSource} from "./map-source.ts";
import type {Book,Forecast,Snapshot} from "./model.ts";

export function reviewSource(source:MoneyMapSource,d:Snapshot,f:Forecast,b:Book){
 const jobs=source.jobs.map(row=>{
   const ref=row.key.match(/\b(P5-\d{4}-\d+)\b(?:\s*\/\s*(\w+))?/i);
   const linked=ref?d.jobs.filter(j=>j.registryKey?.toUpperCase()===ref[1].toUpperCase()):[];
   const job=linked.length===1?linked[0]:undefined;
   const name=ref?.[2]?.toLowerCase()??"base";
   const phase=(["base","house","garage","change","planning"] as const).find(k=>k===name);
   const plan=job&&phase?phaseBudget(job,phase):undefined;
   const prior=b.base.allocations?.find(a=>a.job===job?.id&&a.phase===phase);
   const start=prior?.start??(phase==="base"?b.base.dates?.find(a=>a.job===job?.id)?.start:undefined)??plan?.start;
   let input:Allocation|undefined;
   const issue=!job?"Check project ID":!phase||!plan?"Phase missing":row.price!==plan.price?"Price differs":
     row.start&&row.start!==start?"Start differs":prior?"Saved allocation retained":
     !row.start||row.margin===null||!row.price?"Incomplete allocation":"";
   if(!issue&&job&&phase&&plan&&row.margin!==null&&row.price>0&&row.price<=1e11&&row.labor>=0&&row.labor<=1e11&&
     row.margin>=-1000&&row.margin<=100&&(row.fixed==null?Math.round(row.price*row.margin/100)+row.labor<=row.price:row.fixed>=0&&row.fixed<=1e11))
     input={job:job.id,phase,price:row.price,margin:row.margin,labor:row.labor,fixed:row.fixed??undefined,
       sourceBudget:allocationSource(job,phase)};
   return {row,job,phase,plan,prior,start,issue,input};
 });
 const unmatched=new Set(f.events);
 const entries=source.entries.filter(e=>e.date>=f.start&&e.date<=f.end).map(row=>{
   const ids=jobs.filter(j=>j.row.name===row.job);
   const target=ids.length===1?ids[0]:null;
   const exact=Array.from(unmatched).filter(m=>m.date===row.date&&m.amount===row.incoming-row.outgoing&&
     ((!!row.key&&m.id===row.key)||(!!target?.job&&target.job.id===m.job&&target.phase===phaseOf(m)&&m.label.trim()===row.label.trim())));
   if(exact.length===1)unmatched.delete(exact[0]);
   return {row,matched:exact.length===1};
 });
 return {jobs,entries,other:Array.from(unmatched)};
}
