import type {ProjectView} from "../../../lib/finance/dashboard.ts";
import type {Job} from "./model.ts";

type Link = {unique_job:boolean;leaf:boolean;cap:boolean};
const cents=(v:number)=>Math.round(v*100);
const normalized=(value:string)=>value.toLowerCase().trim().replace(/\s+/g," ");
const costCode=(text:string)=>text.match(/\b\d{2}[-. ]\d{2}[-. ]\d{2}\b/)?.[0].replace(/[. ]/g,"-")??"";

// Compare the accepted estimate itself. A local override, a locked budget
// or a guess in the cash plan may change the working budget, but none
// establishes the original estimate cost. Do not add these sources together.
export function checkJobBudget(p:ProjectView,job:Job,link?:Link){
 const b=p.books;
 const cap=!!link?.cap||job.progressBasis==="advance"||/cost[ -]?plus/i.test(p.head.contractType??"");
 const active=!["Closed","Warranty","Cancelled"].includes(p.head.status);
 const linked=!!(p.head.qboCustomerId&&link?.unique_job&&link.leaf&&b?.project);
 const estimates=b?.estimates??[];
 const lines=b?.lines.filter(l=>l.key.startsWith("Estimate:"))??[];
 const priced=lines.filter(l=>l.price!==null&&l.price>0);
 const issues:string[]=[];
 const items:{estimate:string;line:string;label:string;reason:string}[]=[];
 const price=estimates.length?b!.price:null;
 const plan=cents(p.result.revisedContract);
 const budget=cents(p.result.revisedBudget);
 const original=estimates.reduce((n,e)=>n+e.sum,0);
 const native=b?.native;
 let costs=0,codes=0,lineIssue=false;
 const seen=new Set<string>(),used=new Set<number>();
 if(!linked||estimates.some(e=>e.project!==b?.project))issues.push("Check the customer and project on each estimate. Each job needs its own link.");
 if(!b?.connected||b.stale)issues.push("Refresh QuickBooks to check these amounts.");
 if(!estimates.length)issues.push(b?.quotes.length?"Only a pending quote is linked. Check which work was accepted.":"Find the accepted estimate in QuickBooks and check its project.");
 if(price!==null&&price!==plan)issues.push("Compare the accepted price and approved changes with the P5 contract.");
 if(estimates.some(e=>!e.prices))issues.push("The price lines do not add up. Check missing prices, tax or adjustments.");
 if(estimates.some(e=>e.conflict||e.header!==null&&e.header!==e.sum))issues.push("Check the estimate cost total against its lines.");
 if(b?.notes.some(s=>/currency|Repeated QuickBooks document/.test(s)))issues.push("Check duplicate records and the currency in QuickBooks.");
 if(native){
   const age=Date.now()-Date.parse(native.updated);
   if(!Number.isFinite(age)||age< -60000||age>36*3600000||native.archived||native.state!=="LOCKED"||native.project!==b.project)
     issues.push("The separate QuickBooks budget is out of date, unlocked or inactive. Check it on the job.");
   else if(!native.items.length||native.items.some(i=>i.cost===null&&i.price===null)||
      native.items.reduce((s,i)=>s+(i.cost??0),0)!==budget||
      native.items.some(i=>i.cost!==null&&!b.lines.some(l=>l.nativeKey===i.key&&l.cost===i.cost&&l.estimateCost===i.cost&&l.key.startsWith("Estimate:"))))
     issues.push("Check the locked budget against the P5 total and each estimate line.");
 }else if(b?.budgetId)issues.push("Refresh the linked QuickBooks budget in the job.");
 if(!cap){
   if(estimates.length&&!priced.length)issues.push("No priced work returned. Check the estimate lines.");
   for(const l of priced){
     const problems:string[]=[];
     const key=l.docId+":"+l.lineId;
     const code=costCode(l.itemName)||l.code;
     const goodCost=l.estimateCost!==null&&l.estimateCost>0&&!l.costCheck&&Number.isSafeInteger(l.estimateCost);
     if(goodCost)costs++;
     else problems.push(l.costCheck?"conflicting costs":"missing original cost");
     if(!l.lineId||seen.has(key))problems.push("check line ID");
     seen.add(key);
     if(!l.item||!l.division)problems.push("check item and division");
     if(p.lines.length){
       // A division can contain multiple lines. Require a unique line,
       // never a matching amount or a division on its own.
       const candidates=p.lines.filter(v=>v.division===l.division&&
          (code&&v.costCode?costCode(v.costCode)===code:
            !!l.detail&&[v.scope,v.title].some(s=>s&&normalized(s)===normalized(l.detail))));
       const v=candidates[0];
       if(candidates.length!==1||used.has(v.id))problems.push("check which P5 line matches");
       else {
         used.add(v.id);
         if(cents(v.price)!==l.price)problems.push("P5 price differs");
         if(v.budget===null||cents(v.budget)!==l.estimateCost)problems.push("check P5 cost");
       }
     }
     if(code&&l.division&&code.slice(0,2)===l.division&&(!l.code||l.code===code))codes++;
     else if(code)problems.push("cost code and division disagree");
     if(problems.length)lineIssue=true;
     if(!code)problems.push("no detailed cost code");
     if(problems.length)items.push({estimate:l.source.split(" · ")[0],line:l.lineId,label:l.label,reason:problems.join(", ")});
   }
   if(p.lines.some(v=>!used.has(v.id)&&(v.price>0||!!v.budget)))issues.push("Some P5 lines have no unique QuickBooks match.");
   if(costs<priced.length)issues.push("Open the estimate and check its internal costs. A client price alone cannot confirm a cost.");
   if(budget<=0||p.linesWithoutBudget)issues.push("Finish the internal budget in P5.");
   else if(estimates.length&&costs===priced.length&&original!==budget)issues.push("Check changes and overrides. Original costs differ from the P5 budget.");
   if(b&&!b.complete&&!issues.length)issues.push("Check the remaining cost lines and credits before relying on this total.");
 }
 const complete=!!priced.length&&!cap&&costs===priced.length&&!estimates.some(e=>e.conflict||e.header!==null&&e.header!==e.sum);
 const amountIssue=!!issues.length||lineIssue;
 if(!cap&&codes<priced.length)issues.push("Check the detailed cost codes. A division alone covers several kinds of work.");
 return {id:job.id,name:job.name,active,cap,price,plan,budget:budget>0?budget:null,
   original:complete?original:null,priced:priced.length,costs,codes,issues,items,amountIssue,
   hasLocalLines:p.lines.length>0,source:native?"Estimate and separate budget":"Estimate",
   matched:!issues.length&&!items.length&&complete};
}

export type BudgetCoverage = ReturnType<typeof budgetCoverage>;
export function budgetCoverage(projects:ProjectView[],jobs:Job[],links:Map<number,Link>,current:boolean){
 const jobsById=new Map(jobs.map(j=>[j.id,j]));
 const rows=projects.flatMap(p=>{
   const j=jobsById.get(p.head.id);
   // Proposal-only records stay out of the workload. Keep old contracts,
   // posted costs, open invoices and accepted work even on completed jobs.
   if(!j||!(j.contract||j.approved||j.accepted||j.actual||j.committed||j.collected||j.open||j.paid||
       j.signed||j.progressBasis||p.books?.estimates.length||p.books?.billed||p.costs.length))return [];
   return [checkJobBudget(p,j,links.get(j.id))];
 }).sort((a,b)=>Number(b.active)-Number(a.active)||Number(a.matched)-Number(b.matched)||b.plan-a.plan);
 const matched=current?rows.filter(r=>r.matched).length:0;
 const activeReview=rows.filter(r=>r.active&&(!current||r.amountIssue)).length;
 const caps=current?rows.filter(r=>r.cap&&!r.amountIssue).length:0;
 return {current,total:rows.length,matched,caps,review:rows.length-matched-caps,activeReview,other:projects.length-rows.length,rows};
}
