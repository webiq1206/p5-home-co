import {cardReview,costReview} from "./map-review.ts";
import {jobCoverage} from "./projects.ts";
import {money,type Snapshot,type Forecast,type Move} from "./model.ts";
import type {Period} from "./map-reserves.ts";

export type DocumentRow={
 customer:string|null; name:string|null; job:boolean|null; active:boolean|null;
 id:string|null; kind:"Estimate"|"Invoice"|null; doc:string|null; status:string|null;
 project:string|null;amount:string|null;balance:string|null;currency:string|null;
};
type Link={id:number;customer?:string|null;project?:string};
type Document={kind:"Invoice"|"Estimate";id:string;number:string;unreliableNumber?:boolean;name:string;status:string;job:number|null;
 amount:number|null;balance:number|null;problem:string};
export type Register={documents:Document[];issues:string[];active:number;linked:number};
const cents=(v:string|null)=>{
 if(v==null||! /^-?\d+(?:\.\d{1,2})?$/.test(v))return null;
 const amount=Math.round(Number(v)*100);
 return Number.isSafeInteger(amount)?amount:null;
};

// Source IDs decide attribution. Names, prices and sibling customers
// are never sufficient proof. Every record has exactly one disposition.
export function registerOf(rows:DocumentRow[],links:Link[]):Register{
 const issues=new Set<string>(),seen=new Map<string,Document>(),active=new Set<string>(),linked=new Set<string>();
 const documents:Document[]=[];
 const conflicting=new Set<string>();
 for(const row of rows){
   if(!row.customer||!row.project)continue;
   const linksForCustomer=links.filter(l=>l.customer===row.customer);
   if(linksForCustomer.length===1&&linksForCustomer[0].project!==row.project)conflicting.add(row.customer);
 }
 for(const row of rows){
   const matches=links.filter(l=>row.customer&&l.customer===row.customer);
   const link=matches.length===1?matches[0]:undefined;
   const name=row.name||"Unassigned customer";
   if(row.job&&row.active&&row.customer){
     active.add(row.customer);
     if(conflicting.has(row.customer))issues.add(name+" · Check QuickBooks project IDs.");
     else if(link)linked.add(row.customer);
     else issues.add(name+" · "+(matches.length?"Multiple jobs use this QuickBooks project.":"Missing from P5 projects."));
   }
   if(!row.kind||!row.id)continue;
   const key=row.kind+":"+row.id;
   const repeated=seen.get(key);
   if(repeated){repeated.unreliableNumber=true;issues.add("Repeated QuickBooks "+row.kind+" #"+(row.doc||row.id)+".");continue}
   const number=row.doc||row.id;
   const amount=cents(row.amount),balance=cents(row.balance);
   const mismatch=row.customer&&conflicting.has(row.customer);
   const orphanProposal=row.kind==="Estimate"&&row.status==="Pending"&&!row.project;
   const job=mismatch||orphanProposal?null:link?.id??null;
   const problem=row.currency&&row.currency!=="USD"?"Check currency":
     amount===null||row.kind==="Invoice"&&balance===null?"Missing amount":
     mismatch?"Conflicting project IDs":matches.length>1?"More than one job":
     orphanProposal?"No project reference":!link?"No matching P5 job":
     row.kind==="Estimate"&&!["Accepted","Closed","Pending","Rejected","Declined","Voided","Deleted"].includes(row.status??"")?"Check status":"";
   // An unsold, unlinked quote belongs in the proposal review list.
   // Do not make it a receivable or disqualify an otherwise complete cash ledger.
   if(problem&&!(row.kind==="Estimate"&&["Pending","Rejected","Declined","Voided","Deleted"].includes(row.status??"")))
     issues.add(row.kind+" #"+number+" · "+problem+".");
   const document={kind:row.kind,id:row.id,number,name,status:row.status??"",job,amount,balance,problem,
     ...(!row.doc?{unreliableNumber:true}:{})};
   seen.set(key,document);
   documents.push(document);
 }
 return {documents,issues:[...issues],active:active.size,linked:linked.size};
}

export function cashOf(items:Move[]){
 let incoming=0,outgoing=0;
 for(const m of items)if(m.amount>0)incoming+=m.amount;else outgoing-=m.amount;
 return {incoming,outgoing,change:incoming-outgoing};
}

// Dated cash, posted costs and sales documents are different measures.
// Reconcile cash by job AND direction without adding document values.
export function reviewLedger(d:Snapshot,f:Forecast,row:Pick<Period,"start"|"end"|"opening"|"closing"|"incoming"|"outgoing">){
 const docs=d.register?.documents??[];
 const issues=new Set(d.register?.issues??["QuickBooks job list unavailable."]);
 const entries=f.events.filter(m=>m.date>=row.start&&m.date<=row.end&&m.amount);
 const accounted=new Set<number>();
 const jobs=f.jobs.map(j=>{
   accounted.add(j.id);
   const active=f.selected.has(j.id);
   const source=docs.filter(v=>v.job===j.id);
   const moves=entries.filter(m=>m.job===j.id);
   const cash=cashOf(moves);
   const flags=new Set<string>();
   const totals=jobCoverage(j,f.events);
   const review=costReview(j,f.events);
   if(active)for(const message of review.notes)flags.add(message);
   const audit=d.budgetCoverage?.rows.find(v=>v.id===j.id);
   const cap=j.progressBasis==="advance"||!!audit?.cap;
   if(audit?.active&&audit.amountIssue)for(const issue of audit.issues)flags.add(issue);
   if(audit?.active&&audit.amountIssue&&audit.items.length)flags.add("Review "+audit.items.length+" budget lines against QuickBooks.");
   for(const issue of f.issues)if(issue.job===j.id)flags.add(issue.title+" · "+issue.detail);
   const applicable=source.filter(v=>v.kind==="Estimate"&&["Accepted","Closed"].includes(v.status));
   const accepted=applicable.reduce((s,a)=>s+(a.amount??0),0);
   if(applicable.length&&!cap&&accepted!==totals.price)flags.add("Check accepted prices and changes against the contract.");
   if(applicable.length&&!active&&(j.stage==="Potential"||j.open>0||j.unbilled>0||j.remaining>0))
     flags.add("Accepted work is outside this plan. Check any remaining payments.");
   if(d.register){
     const outstanding=source.reduce((n,v)=>n+(v.kind==="Invoice"?v.balance??0:0),0);
     if(outstanding!==j.open)flags.add("Open invoices differ from the job by "+money(Math.abs(outstanding-j.open))+".");
   }
   if(active&&!cap&&totals.gross>totals.unbilled)flags.add("Draws exceed the unbilled price.");
   if(active&&totals.reservedToday)flags.add(money(totals.reservedToday)+" in costs has a placeholder date.");
   if(active&&!cap&&totals.discrepancy)flags.add("Contract balance differs by "+money(Math.abs(totals.discrepancy))+".");
   if(active&&!cap&&totals.missingDraws)flags.add(money(totals.missingDraws)+" has no draw date.");
   if(active&&totals.uncoveredCosts)flags.add(money(totals.uncoveredCosts)+" in remaining costs needs dates.");
   if(active&&j.contract>0&&!cap&&(!j.budget||j.gross===null))flags.add("Incomplete cost budget.");
   if(j.constructionPlan&&j.constructionPlan.price>j.constructionPlan.scheduled)
     flags.add(money(j.constructionPlan.price-j.constructionPlan.scheduled)+" in construction pricing has no deposit date.");
   for(const v of source.filter(x=>x.kind==="Invoice"&&x.balance!==null&&x.balance>0)){
     const scheduled=f.events.filter(m=>m.job===j.id&&m.source==="QuickBooks"&&m.kind==="Invoice"&&m.id==="Invoice:"+v.id);
     if(scheduled.length!==1||(scheduled[0].documentBalance??scheduled[0].amount)!==v.balance)flags.add("Check invoice #"+v.number+" against scheduled collections.");
   }
   for(const m of f.pending.filter(m=>m.job===j.id&&m.amount))flags.add(m.label+" · "+money(m.amount)+" outside scheduled cash.");
   for(const flag of flags)issues.add(j.name+" · "+flag);
   return {j,active,cap,source,moves,cash,audit,base:review.base,flags:[...flags],totals};
 });
 for(const v of docs)if(v.job!==null&&!accounted.has(v.job))issues.add(v.name+" · No forecast row.");
 const company=entries.filter(m=>!m.job&&m.source!=="Scenario job");
 const trial=entries.filter(m=>!m.job&&m.source==="Scenario job");
 const other=entries.filter(m=>m.job&&!accounted.has(m.job));
 for(const m of [...f.events,...f.pending,...f.removed]){
   if(m.job&&!accounted.has(m.job))issues.add("Unknown job "+m.job+" · "+m.label+" · "+m.date+".");
 }
 if(d.jobs.some(j=>!accounted.has(j.id)))issues.add("Some project records are missing from the forecast.");
 if(new Set(f.events.map(m=>m.id)).size!==f.events.length)issues.add("Repeated scheduled payment ID. Check for duplicate payments.");
 const combined=cashOf([...company,...trial,...other,...jobs.flatMap(r=>r.moves)]);
 const matched=combined.incoming===row.incoming&&combined.outgoing===row.outgoing&&
   row.opening+combined.change===row.closing&&new Set(entries.map(m=>m.id)).size===entries.length&&
   new Set(f.jobs.map(j=>j.id)).size===f.jobs.length;
 if(!matched)issues.add("The project and company totals do not match the cash ledger.");
 return {jobs,company,trial,other,matched,issues:[...issues],unlinked:docs.filter(v=>v.job===null||!accounted.has(v.job))};
}

// The Advisor and Money Map must both stop spending guidance when any
// payment or project in the full forecast still needs review.
export function scheduleChecks(d:Snapshot,f:Forecast){
 const issues=new Set(cardReview(d,f).issues);
 const last=f.days.at(-1);
 if(!last)issues.add("No scheduled days to check.");
 else {
   const row={start:f.start,end:f.end,opening:d.bank,closing:last.cash,
     incoming:f.days.reduce((n,p)=>n+p.incoming,0),outgoing:f.days.reduce((n,p)=>n+p.outgoing,0)};
   for(const issue of reviewLedger(d,f,row).issues)issues.add(issue);
 }
 return [...issues];
}
