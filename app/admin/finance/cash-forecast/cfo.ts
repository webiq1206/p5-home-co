import {plan,day,month,sum,assumptions,type Forecast,type Book,type Snapshot,type Move,type Mode,type Scenario} from "./model.ts";
import {incomeFor} from "./income.ts";
import {reserveCheck} from "./reserve-check.ts";
import {reconciliations,renewals} from "./controls.ts";
import {receiptDelay} from "./receipt-delay.ts";

// Change the working copy only. Existing bills, invoices, checks and non-optional
// costs stay on both sides of a comparison, including in unsigned phases.
export function committedView(d:Snapshot,construction=false,changes=false):Snapshot {
 const excludeScope=(m:Move)=>!!m.optionalScope&&!(m.progress?.phase==="change"?changes:construction);
 const optional=new Set(d.moves.filter(m=>m.source==="Progress plan" && m.amount>0 && excludeScope(m))
  .map(m=>m.job+":"+m.progress?.phase));
 const exclude=(m:Move)=>m.source==="Progress plan"&&!m.issuedOn&&!m.committed&&
  (excludeScope(m)||optional.has(m.job+":"+m.planPhase));
 const removed=d.moves.filter(exclude);
 if(!removed.length)return d;
 const ids=new Set(removed.map(m=>m.id));
 const jobs=d.jobs.map(j=>{
  if(!removed.some(m=>m.job===j.id))return j;
  const entry={...j,progressOriginals:j.progressOriginals?.filter(r=>!ids.has(r.id))};
  if(j.progressBasis!=="advance")return entry;
  // A provisional construction credit cannot leave an advance until work
  // starts. Only the preconstruction statement can use these funds here.
  const statements=j.guide?.statements??[];
  return {...entry,constructionExcluded:true,plannedReserve:{
    start:j.plannedReserve?.start??j.advanceBalance??j.held,
    entries:statements.map(([date,cost,fee,pay])=>({date,amount:-(cost+fee+pay)}))
  }};
 });
 return {...d,jobs,moves:d.moves.filter(m=>!ids.has(m.id))};
}

function retime(f:Forecast,events:Move[]):Forecast {
 const cashByDate=new Map<string,Move[]>();
 for(const m of events){
  const items=cashByDate.get(m.date)??[];
  items.push(m);cashByDate.set(m.date,items);
 }
 let bank=f.days[0].opening;
 const days=f.days.map(pt=>{
  const items=cashByDate.get(pt.date)??[];
  const incoming=sum(items.filter(m=>m.amount>0)),outgoing=-sum(items.filter(m=>m.amount<0))||0;
  const opening=bank,low=opening-outgoing;
  bank=low+incoming;
  return {...pt,items,incoming,outgoing,opening,low,cash:bank};
 });
 return {...f,days,events,cash:bank};
}

// Recompute the extra tax provision on projected operating results, never
// gross deposits. Keep each calendar year's high-water amount protected until
// a refreshed book balance or tax review supersedes the estimate.
function provisions(f:Forecast,d:Snapshot,b:Book,mode:Mode,s:Scenario|undefined,end:string){
 const rate=d.taxBasis?.rate;
 const known=rate!=null&&Number.isFinite(rate)&&rate>=0&&rate<=1;
 let previous="",earned=0,carried=0,protectedTax=0;
 const byMonth=new Map<string,number>();
 for(let from=f.start;from<=end;){
  const key=from.slice(0,7),next=month(key+"-01",1),year=key.slice(0,4);
  const through=next>end?end:day(next,-1);
  if(previous!==year){carried=protectedTax;earned=0;previous=year}
  earned+=incomeFor(f,s,from,through,mode,b.rules).net;
  if(known)protectedTax=Math.max(protectedTax,carried+Math.round(Math.max(0,earned)*rate));
  byMonth.set(key,protectedTax);
  from=next;
 }
 return {byMonth,known};
}
export type PositionDay={
 date:string;inflow:number;outflow:number;pay:number;bank:number;bankLow:number;
 jobMoney:number;tax:number;debt:number;goal:number;left:number;low:number;room:number;ownRoom:number;
};
function evaluate(f:Forecast,d:Snapshot,extra:Map<string,number>,end:string){
 const check=reserveCheck(f,undefined,end);
 // If company-level deposit liabilities exceed the customer ledger, protect
 // the difference continuously. Never release it to the first matching job.
 const jobHolds=f.jobs.map(j=>{
  const included=f.selected.has(j.id);
  const ledger=j.plannedReserve;
  const opening=ledger?ledger.entries.filter(t=>t.date<f.start).reduce((v,t)=>v+t.amount,ledger.start):0;
  const accounted=ledger&&(ledger.start||ledger.entries.length)
   ?Math.max(0,opening,j.advanceBalance??0)
   :(!ledger||j.progressBasis==="advance")?Math.max(j.held,j.advanceBalance??0):0;
  return {id:j.id,name:j.name,held:j.held,collected:j.collected,earned:j.earned,mapped:included?accounted:0};
 }).filter(j=>j.held||j.mapped);
 const mapped=jobHolds.reduce((n,j)=>n+j.mapped,0);
 const unmatched=Math.max(0,d.held-mapped);
 let debt=0;
 const daily:PositionDay[]=check.daily.map(({date,held,closingHeld},i)=>{
  const pt=f.days[i],unpaidTax=d.tax-(pt.taxUsed??0),tax=unpaidTax+(extra.get(date.slice(0,7))??0);
  const goal=Math.max(0,(pt.goal??f.floor)-unpaidTax);
  const priorDebt=Math.max(0,debt+sum(pt.items.filter(m=>m.kind==="Debt service"&&m.principalOnly&&!m.job&&m.amount<0)));
  // Unlinked debt service may include unrelated payments or interest.
  // Only explicitly identified financing returns can release principal.
  debt=priorDebt+sum(pt.items.filter(m=>m.kind==="Financing"&&m.amount>0));
  const jobMoney=unmatched+closingHeld;
  const low=pt.low-held-unmatched-tax;
  const close=pt.cash-jobMoney-tax;
  const pay=-sum(pt.items.filter(m=>m.kind==="Owner pay"&&m.amount<0&&!m.job))||0;
  return {date,inflow:pt.incoming,outflow:pt.outgoing,pay,bank:pt.cash,bankLow:pt.low,
   jobMoney,tax,debt,goal,left:close-debt,low:Math.min(low,close),
   room:Math.min(low,close)-goal,ownRoom:Math.min(low-priorDebt,close-debt)-goal};
 });
 const year=daily.filter(r=>r.date<month(f.start,12));
 const worst=(rows:PositionDay[],k:"room"|"low"|"bankLow"|"ownRoom")=>rows.reduce((a,z)=>a[k]<=z[k]?a:z);
 const monthly:PositionDay[]=[];
 for(const r of daily){
  const m=monthly.at(-1);
  if(!m||m.date.slice(0,7)!==r.date.slice(0,7))monthly.push({...r});
  else monthly[monthly.length-1]={...r,inflow:m.inflow+r.inflow,outflow:m.outflow+r.outflow,pay:m.pay+r.pay,
   low:Math.min(m.low,r.low),room:Math.min(m.room,r.room),ownRoom:Math.min(m.ownRoom,r.ownRoom),bankLow:Math.min(m.bankLow,r.bankLow)};
 }
 return {daily,monthly,unmatched,jobHolds,mapped,check,yearEnd:year.at(-1)!,end:daily.at(-1)!,
   first:year.find(t=>t.low<0),firstBank:year.find(t=>t.bankLow<0),firstGoal:year.find(t=>t.ownRoom<0),
   least:worst(year,"low"),bankLow:worst(year,"bankLow"),gap:worst(year,"ownRoom"),throughQuarter:worst(daily,"ownRoom")};
}

export function decisions(d:Snapshot,f:Forecast,b:Book,mode:Mode,s:Scenario|undefined,review:boolean){
 const through=day(month(f.start,12),-1);
 // A three-month span can be shorter than 90 days. Include the entire
 // 13-week test even if the last payday is the final day of year one.
 const quarter=day(month(f.start,15),-1);
 const end=quarter<day(through,90)?day(through,90):quarter;
 const original=d.selectedDelay?plan({...d,selectedDelay:0},b,mode,s):f;
 const earnings=incomeFor(f,s,f.start,through,mode,b.rules);
 const {known,byMonth}=provisions(original,d,b,mode,s,end);
 const expected=evaluate(original,d,byMonth,end);
 const delay=receiptDelay(original,"iccu",d.selectedDelay||30,s?.name,b.funds);
 const later=d.selectedDelay?f:retime(original,delay.events);
 const late=delay.changed.length?evaluate(later,d,provisions(later,d,b,mode,s,end).byMonth,end):expected;
 const issues=new Set<string>();
 const accounts=reconciliations(d,b);
 if(accounts.some(a=>a.reason)||!accounts.length)issues.add("Compare bank and card balances with today’s records. Explain any difference.");
 if(renewals(d,b).length)issues.add("Review possible recurring costs in What if.");
 if(d.selectedDelay)issues.add("This is a delay test. Return to planned dates before approving changes.");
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
 if(!earnings.earningsComplete||earnings.issues.length)issues.add("Some earnings or job budgets still need review.");
 if(f.events.some(m=>m.kind==="Financing"&&m.amount>0))issues.add("Verify loan principal, repayment dates and interest. Borrowing is excluded from savings.");
 if(-sum(f.events.filter(m=>m.kind==="Tax"&&m.amount<0))>(f.days.at(-1)?.taxUsed??0))
    issues.add("Some tax payments are separate from the opening tax hold. Review them in Check the numbers.");
 if((delay.moves.length||f.jobs.some(j=>j.progressBasis==="bank"&&f.selected.has(j.id)))&&delay.warnings.length)
  for(const w of delay.warnings)issues.add(w);
 if(expected.check.caveat||late.check.caveat)issues.add("Verify the job money set aside and when it may be used.");
 if(s||mode!=="Expected"||d.jobs.some(j=>j.progressBasis==="advance"&&!j.constructionExcluded&&d.moves.some(m=>m.job===j.id&&m.optionalScope)))
   issues.add("Switch back to the operating plan before making spending decisions.");
 if(d.ownerDraw?.remaining)issues.add("Match the owner draws already issued. Do not pay them again.");
 if(review||d.warnings.length)issues.add("Review the open checks before spending extra.");
 const risk=expected.throughQuarter.ownRoom<=late.throughQuarter.ownRoom?expected.throughQuarter:late.throughQuarter;
 const safe=issues.size?0:Math.max(0,Math.min(f.free,f.safe,risk.ownRoom));
 const gross=parameters.gross;
 const netRate=gross>0&&gross<=100&&known?gross/100*(1-d.taxBasis!.rate):0;
 const gap=Math.max(0,-risk.ownRoom);
 const sales=netRate>0?Math.ceil(gap/netRate-1e-7):null;
 const paydays=expected.daily.flatMap((r,i)=>{
  if(!r.pay||r.date>through)return [];
  const a=expected.daily.slice(i,i+91),z=late.daily.slice(i,i+91);
  const tight=[...a,...z].reduce((u,v)=>u.ownRoom<=v.ownRoom?u:v);
  // Reducing pay can increase projected taxable earnings. Gross up the
  // shortfall so an apparent saving does not consume the extra tax hold.
  const rate=known?d.taxBasis!.rate:1;
  const cut=tight.ownRoom>=0?0:rate===1?r.pay:Math.min(r.pay,Math.ceil(-tight.ownRoom/(1-rate)));
  const before=expected.daily.slice(0,i).filter(m=>m.date.slice(0,7)===r.date.slice(0,7));
  const lateBefore=late.daily.slice(0,i).filter(m=>m.date.slice(0,7)===r.date.slice(0,7));
  const capacity=[...before,...lateBefore].some(m=>m.ownRoom<Math.ceil(cut*rate))?null:r.pay-cut;
  return [{date:r.date,pay:r.pay,tight,capacity:issues.size||a.length<91||z.length<91?null:capacity}];
 });
 const dated=f.events.filter(m=>m.date>=f.start&&m.date<=day(f.start,29)).sort((a,z)=>a.date.localeCompare(z.date)||a.amount-z.amount);
 return {expected,late,delay,earnings,issues:[...issues],safe,risk,sales,gross,through,paydays,dated};
}
export type DecisionReport=ReturnType<typeof decisions>;
