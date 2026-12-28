import type {Job, Move, Snapshot} from "./model.ts";
import {priorInvoices} from "./map-prior.ts";

type Range={start:string;end:string};
type PriorInput=Parameters<typeof priorInvoices>;

/** History is display-only. Never present future or incomplete records as zero. */
export function invoiceContext(documents:PriorInput[0],raw:Pick<Snapshot,"register"|"today"|"connected"|"fresh">,
 range:Range,forecast:PriorInput[4]){
 const year=Number(range.start.slice(0,4))-1;
 if(year>Number(raw.today.slice(0,4))||range.start.slice(0,4)!==range.end.slice(0,4))return;
 const h=priorInvoices(documents,raw.register,raw.today,range,forecast);
 const valid=raw.connected&&raw.fresh&&!h.review;
 return {year:h.year,applied:valid?new Map(h.planned.map(r=>[r.job,r.applied])):null};
}
export type InvoiceContext=ReturnType<typeof invoiceContext>;

export function jobTitle(name:string){
 const short=name.split(": ").at(-1)?.replace(/\s+-\s+\d+\s+.*$/,"").trim();
 return short||name;
}

type BuildJob=Pick<Job,"id"|"name"|"constructionPlan"|"constructionReview"|"constructionExcluded"|"previewHiddenPhases">;
type Entry=Pick<Move,"job"|"date"|"amount"|"progress"|"planPhase">;
type Plan={jobs:BuildJob[];selected:Set<number>;events:Entry[]};

/** Read the actual phase cash, never just the quote or the selection. */
export function buildSummary(f:Plan,range:Range){
 return f.jobs.filter(j=>j.constructionPlan||j.constructionReview).map(j=>{
   const entries=f.events.filter(m=>m.job===j.id&&m.amount&&m.date>=range.start&&m.date<=range.end);
   const phases=["garage","house"].map(key=>{
     const off=!f.selected.has(j.id)||j.constructionExcluded||j.previewHiddenPhases?.includes(key);
     const moves=entries.filter(m=>(m.progress?.phase??m.planPhase)===key);
     const incoming=moves.reduce((n,m)=>n+Math.max(0,m.amount),0);
     const outgoing=moves.reduce((n,m)=>n+Math.max(0,-m.amount),0);
     const state=off?"Off":j.constructionReview?"Check estimate":incoming&&outgoing?"Included":
       incoming?"Receipts only":outgoing?"Costs only":"No payments";
     return {title:key==="garage"?"Garage":"House",state,incoming,outgoing};
   });
   const other=entries.filter(m=>!["garage","house"].includes(m.progress?.phase??m.planPhase??""));
   const rest=other.length?[{
     title:other.every(m=>(m.progress?.phase??m.planPhase)==="planning")?"Preconstruction":"Other job activity",
     state:"",incoming:other.reduce((n,m)=>n+Math.max(0,m.amount),0),
     outgoing:other.reduce((n,m)=>n+Math.max(0,-m.amount),0)
   }]:[];
   return {id:j.id,name:jobTitle(j.name),phases,parts:[...rest,...phases],asOf:j.constructionPlan?.provisionalAsOf};
 });
}
