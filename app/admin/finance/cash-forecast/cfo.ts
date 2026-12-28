import {cashDuplicates} from "./cash-duplicates.ts";
import {plan,day,month,sum,assumptions,type Forecast,type Book,type Snapshot,type Move,type Mode,type Scenario} from "./model.ts";
import {distribute,group,settings} from "./map-reserves.ts";
import {incomeFor} from "./income.ts";
import {reserveCheck} from "./reserve-check.ts";
import {reconciliations,renewals} from "./controls.ts";
import {lenderReceipt} from "./receipt-delay.ts";

// Change the working copy only. Existing bills, invoices, checks and non-optional
// costs stay on both sides of a comparison, including in unsigned phases.
// Omitted switches use the owner's expected plan. Explicit false switches
// produce the committed-only comparison even for owner-selected proposals.
export function committedView(d:Snapshot,construction?:boolean,changes?:boolean,selected?:(m:Move)=>boolean):Snapshot {
 const pending=d.moves.filter(m=>m.source==="Progress plan"&&m.optionalScope&&!m.issuedOn&&!m.committed);
 const hidden=pending.filter(m=>!(selected?selected(m):m.progress?.phase==="change"?(changes??m.ownerExpected):(construction??m.ownerExpected)));
 if(!hidden.length)return d;
 const phases=new Map<number,Set<string>>();
 for(const m of hidden){
  const key=m.progress?.phase??m.planPhase;
  if(key)phases.set(m.job,(phases.get(m.job)??new Set<string>()).add(key));
 }
 const removed=new Set(hidden);
 const moves=d.moves.filter(m=>!removed.has(m)&&!(m.source==="Progress plan"&&m.planPhase&&
   !m.issuedOn&&!m.committed&&phases.get(m.job)?.has(m.planPhase)));
 // Keep progressOriginals even for hidden phases. The split check needs
 // the original amount to recognize a second installment without its parent.
 const warnings=[...d.warnings];
 const jobs=d.jobs.map(j=>{
  const off=phases.get(j.id);
  if(!off)return j;
  const job={...j,previewHiddenPhases:[...off]};
  if(j.progressBasis!=="advance"||![...off].some(phase=>phase!=="change"))return job;
  const left=pending.filter(m=>m.job===j.id&&!removed.has(m)&&m.progress?.phase!=="change");
  job.constructionExcluded=!left.length;
  // A deposit credited to a proposed phase stays protected if that phase
  // is off. Preserve the statement schedule plus only verified credits
  // belonging to the remaining phases. Never release an advance twice.
  const entries=(j.guide?.statements??[]).map(([date,cost,fee,pay])=>({date,amount:-(cost+fee+pay)}));
  for(const m of left){
    const credit=m.progress?.credit??0;
    if(!credit)continue;
    const scheduled=-(j.plannedReserve?.entries??[]).reduce((n,x)=>x.date===m.date?n+x.amount:n,0);
    const used=-entries.reduce((n,x)=>x.date===m.date?n+x.amount:n,0);
    if(scheduled-used>=credit)entries.push({date:m.date,amount:-credit});
    else warnings.push(j.name+" · Check the deposit credit for "+m.label+". These funds remain set aside.");
  }
  job.plannedReserve={start:j.plannedReserve?.start??j.advanceBalance??j.held,entries};
  return job;
 });
 return {...d,jobs,moves,warnings};
}

// A planned receipt is never proof of cleared funds. Only report outstanding
// draws that survived the invoice and payment match. Undated and past dates
// stay outside cash. This is a checklist, never another transaction.
export function scheduledDrawChecks(f:Forecast,b:Book){
 const byJob=new Map(f.jobs.map(j=>[j.id,j]));
 const rows=[...f.pending,...f.events];
 const source={jobs:f.jobs,events:rows};
 return rows.filter(m=>m.source!=="Possible duplicate"&&!m.optionalScope&&(!m.simulation||m.splitOf)&&
   lenderReceipt(m,source,b.funds)).map(m=>({
     id:m.id,job:m.job,name:byJob.get(m.job)?.name??"Check project",label:m.label,
     date:m.date,amount:m.amount,condition:m.progress?.condition??"",
     overdue:!!m.date&&m.date<f.start,
   })).sort((a,z)=>Number(z.overdue)-Number(a.overdue)||a.date.localeCompare(z.date)||a.id.localeCompare(z.id));
}

// Recompute the extra tax provision on projected operating results, never
// gross deposits. Keep each calendar year's high-water amount protected until
// a refreshed book balance or tax review supersedes the estimate.
function provisions(f:Forecast,d:Snapshot,b:Book,mode:Mode,s:Scenario|undefined,end:string,visibleEnd:string){
 const rate=d.taxBasis?.rate;
 const known=rate!=null&&Number.isFinite(rate)&&rate>=0&&rate<=1;
 let previous="",earned=0,carried=0,protectedTax=0;
 const byMonth=new Map<string,number>();
 const missing=new Set<string>();
 let provisional=false;
 for(let from=f.start;from<=end;){
  const key=from.slice(0,7),next=month(key+"-01",1),year=key.slice(0,4);
  const through=next>end?end:day(next,-1);
  if(previous!==year){carried=protectedTax;earned=0;previous=year}
  const income=incomeFor(f,s,from,through,mode,b.rules);
  if(from<=visibleEnd){
    for(const job of income.missingEarnings)missing.add(job);
    provisional||=income.estimatedOnly;
  }
  earned+=income.net;
  if(known)protectedTax=Math.max(protectedTax,carried+Math.round(Math.max(0,earned)*rate));
  byMonth.set(key,protectedTax);
  from=next;
 }
 const taxReview=!known?"Tax plan incomplete. Check the tax rate.":
   missing.size?"Tax plan incomplete. Projected earnings excluded for "+[...missing].join(", ")+".":undefined;
 return {byMonth,known,taxReview,provisional};
}
export type PositionDay={
 releasedTax?:number;
 jobMoneyBefore?:number;debtBefore?:number;
 date:string;inflow:number;outflow:number;pay:number;bank:number;bankLow:number;
 jobMoney:number;tax:number;debt:number;goal:number;left:number;low:number;room:number;ownRoom:number;
};
function evaluate(f:Forecast,d:Snapshot,extra:Map<string,number>,visibleEnd:string){
 const check=reserveCheck(f,undefined,f.end);
 const {jobHolds,mapped,unmatched}=f.customerFunds;
 let debt=0;
 const coverage:PositionDay[]=check.daily.map(({date,held,closingHeld},i)=>{
  const pt=f.days[i],unpaidTax=d.tax-(pt.taxUsed??0),tax=unpaidTax+(extra.get(date.slice(0,7))??0);
  const goal=Math.max(0,(pt.goal??f.floor)-unpaidTax);
  const priorDebt=Math.max(0,debt+sum(pt.items.filter(m=>m.kind==="Debt service"&&m.principalOnly&&!m.job&&m.amount<0)));
  // Unlinked debt service may include unrelated payments or interest.
  // Only explicitly identified financing returns can release principal.
  debt=priorDebt+sum(pt.items.filter(m=>m.kind==="Financing"&&m.amount>0));
  const jobMoney=closingHeld;
  const low=pt.low-held-tax;
  const close=pt.cash-jobMoney-tax;
  const pay=-sum(pt.items.filter(m=>m.kind==="Owner pay"&&m.amount<0&&!m.job))||0;
  return {date,...(pt.taxUsed?{releasedTax:pt.taxUsed}:{}),inflow:pt.incoming,outflow:pt.outgoing,pay,bank:pt.cash,bankLow:pt.low,
   jobMoneyBefore:held,debtBefore:priorDebt,jobMoney,tax,debt,goal,left:close-debt,low:Math.min(low,close),
   room:Math.min(low,close)-goal,ownRoom:Math.min(low-priorDebt,close-debt)-goal};
 });
 const daily=coverage.filter(p=>p.date<=visibleEnd);
 const year=daily.filter(r=>r.date<month(f.start,12));
 const worst=(rows:PositionDay[],k:"room"|"low"|"bankLow"|"ownRoom")=>rows.reduce((a,z)=>a[k]<=z[k]?a:z);
 const monthly:PositionDay[]=[];
 for(const r of daily){
  const m=monthly.at(-1);
  if(!m||m.date.slice(0,7)!==r.date.slice(0,7))monthly.push({...r});
  else monthly[monthly.length-1]={...r,inflow:m.inflow+r.inflow,outflow:m.outflow+r.outflow,pay:m.pay+r.pay,
   low:Math.min(m.low,r.low),room:Math.min(m.room,r.room),ownRoom:Math.min(m.ownRoom,r.ownRoom),bankLow:Math.min(m.bankLow,r.bankLow)};
 }
 return {coverage,daily,monthly,unmatched,jobHolds,mapped,check,yearEnd:year.at(-1)!,end:daily.at(-1)!,
   first:year.find(t=>t.low<0),firstBank:year.find(t=>t.bankLow<0),firstGoal:year.find(t=>t.ownRoom<0),
   least:worst(year,"low"),bankLow:worst(year,"bankLow"),gap:worst(year,"ownRoom"),throughPlan:worst(daily,"ownRoom")};
}

export function decisions(d:Snapshot,f:Forecast,b:Book,mode:Mode,s:Scenario|undefined,review:boolean){
 const through=day(month(f.start,12),-1);
 // Calculate hidden coverage with exactly the same schedule rules. This keeps
 // the final 91-day payroll test and up to a year of reserve look-ahead intact,
 // without adding a 37th full month to the map, cash totals or exports.
 s=f.scenario??s;
 const extended=plan(d,b,mode,s,365);
 const earnings=incomeFor(f,s,f.start,through,mode,b.rules);
 const {known,byMonth,taxReview,provisional}=provisions(extended,d,b,mode,s,extended.end,f.end);
 const expected=evaluate(extended,d,byMonth,f.end);
 const drawChecks=scheduledDrawChecks(f,b);
 const issues=new Set<string>(cashDuplicates(f));
 if(expected.daily.length!==f.days.length||expected.coverage.length!==f.days.length+365||
    f.days.some((p,i)=>{const x=expected.daily[i];return !x||p.date!==x.date||p.cash!==x.bank||p.low!==x.bankLow||
        p.incoming!==x.inflow||p.outgoing!==x.outflow||p.cash!==p.opening+p.incoming-p.outgoing||
        p.opening!==(i?f.days[i-1].cash:d.bank)||sum(p.items)!==p.incoming-p.outgoing}))
    issues.add("The daily plan and extended cash check do not reconcile. Review the payment schedule.");
 const accounts=reconciliations(d,b);
 if(accounts.some(a=>a.reason)||!accounts.length)issues.add("Compare bank and card balances with today’s records. Explain any difference.");
 if(renewals(d,b).length)issues.add("Review possible recurring costs in What if.");
 const parameters=assumptions(d,b.rules,b.budget,b.decisions);
 if(!parameters.burn||parameters.reserve<=0)issues.add("Confirm recurring overhead and your savings target.");
 if(!expected.daily.some(p=>p.pay>0&&p.date<=day(f.start,90)))issues.add("Enter upcoming owner pay before evaluating new spending.");
 if(!f.events.some(m=>m.kind==="Payroll tax"&&m.amount<0&&m.source!=="Reserve hold"))issues.add("Confirm the employer tax allowance.");
 if(!d.balanceSync)issues.add("Verify the bank balance date.");
 if(!d.connected||!d.fresh||!d.sync||!d.accounts.length||d.integrityChecks?.length)issues.add("Check the latest QuickBooks update.");
 if(d.accounts.reduce((n,r)=>n+r.balance,0)!==d.bank)issues.add("Bank accounts do not add up to the opening balance.");
 if(!known||!d.taxBasis?.confirmed)issues.add("Confirm the tax estimate with your accountant.");
 if(expected.unmatched)issues.add("Match the remaining customer money to jobs before using it.");
 if(f.conditionalReceipts||f.pending.length||f.incompleteReceipts||f.errors.length||f.issues.length)
  issues.add("Verify payment dates, funding conditions and missing job costs.");
 if(taxReview)issues.add(taxReview);
 if(provisional||!earnings.earningsComplete||earnings.issues.length)issues.add("Some earnings or job budgets still need review.");
 if(f.events.some(m=>m.kind==="Financing"&&m.amount>0))issues.add("Verify loan principal, repayment dates and interest. Borrowing is excluded from savings.");
 if(-sum(f.events.filter(m=>m.kind==="Tax"&&m.amount<0))>(f.days.at(-1)?.taxUsed??0))
    issues.add("Some tax payments are separate from the opening tax hold. Review them in Check the numbers.");
 if(expected.check.caveat)issues.add("Verify the job money set aside and when it may be used.");
 if(s||mode!=="Expected")issues.add("Switch back to the operating plan before making spending decisions.");
 if(d.jobs.some(j=>f.selected.has(j.id)&&j.progressBasis==="advance"&&!j.constructionExcluded&&
   d.moves.some(m=>m.job===j.id&&m.optionalScope&&!m.issuedOn&&!m.committed)))
   issues.add("The forecast includes proposed construction. Check cash with those phases turned off before spending extra.");
 if(d.ownerDraw?.remaining)issues.add("Match the owner draws already issued. Do not pay them again.");
 if(review||d.warnings.length)issues.add("Review the open checks before spending extra.");
 const risk=expected.throughPlan;
 // Check both funded savings and the operating-account minimum on each
 // day, including every paycheck's full look-ahead. Do not count an unfunded
 // goal as a cash transfer. Retain the separate full commitment test.
 const policy=settings(b,s);
 const points=distribute(d,extended.days,expected.coverage,policy);
 // Show the same funded balances in the monthly review and Money Map.
 // The CFO goal alone can also contain the minimum checking balance.
 const savings=group(points.slice(0,f.days.length),"month").map(m=>{
  const p=m.points.at(-1)!;
  return {date:p.date,plannedTax:p.plannedTax,plannedOperating:p.plannedOperating,
    budgetOperating:m.budgetOperating,budgetTax:m.budgetTax,toTax:m.toTax,toOperating:m.toOperating,operating:p.operating,tax:p.tax,
    restricted:p.restricted,goal:p.operatingTarget,minimum:policy.minimum};
 });
 const safe=issues.size?0:Math.max(0,Math.min(f.free,f.safe,risk.ownRoom,...points.slice(0,f.days.length).map(p=>p.usable)));
 const gross=parameters.gross;
 const netRate=gross>0&&gross<=100&&known?gross/100*(1-d.taxBasis!.rate):0;
 const gap=Math.max(0,-risk.ownRoom);
 const sales=netRate>0?Math.ceil(gap/netRate-1e-7):null;
 const paydays=expected.daily.flatMap((r,i)=>{
  if(!r.pay)return [];
  const window=expected.coverage.slice(i,i+91);
  const lowIndex=window.reduce((index,_p,k)=>points[i+k].usable<points[index].usable?i+k:index,i);
  const tight=expected.coverage[lowIndex];
  const room=points[lowIndex].usable;
  // Reducing pay can increase projected taxable earnings. Gross up the
  // shortfall so an apparent saving does not consume the extra tax hold.
  const rate=known?d.taxBasis!.rate:1;
  const cut=room>=0?0:rate===1?r.pay:Math.min(r.pay,Math.ceil(-room/(1-rate)));
  const before=points.slice(0,i).filter(m=>m.date.slice(0,7)===r.date.slice(0,7));
  const capacity=before.some(m=>m.usable<Math.ceil(cut*rate))?null:r.pay-cut;
  return [{date:r.date,pay:r.pay,tight,room,capacity:issues.size||window.length<91?null:capacity}];
 });
 const dated=f.events.filter(m=>m.date>=f.start&&m.date<=day(f.start,29)).sort((a,z)=>a.date.localeCompare(z.date)||a.amount-z.amount);
 return {expected,drawChecks,earnings,taxReview,issues:[...issues],safe,risk,sales,gross,through,paydays,dated,savings};
}
export type DecisionReport=ReturnType<typeof decisions>;
