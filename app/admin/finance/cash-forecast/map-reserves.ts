import {restrictedCash} from "./bank-opening.ts";
import {reconcileMap} from "./map-reconciliation.ts";
import {day,goalOn,reserveSchedule,type Day,type Snapshot,type Book,type Scenario,type Forecast} from "./model.ts";
import type {PositionDay, DecisionReport} from "./cfo.ts";
import type {reservePlanSchema} from "./map-reserves-schema.ts";
import type {z} from "zod";

export type ReservePlan=z.infer<typeof reservePlanSchema>;
export type Limit=ReservePlan["caps"][number];
export type Policy=ReservePlan & {minimum:number};
export function cashMinimum(book:Book,s?:Scenario){
  return s?.reservePlan?.minimum??book.rules.minimum??book.base.reservePlan?.minimum;
}
export function settings(book:Book,s?:Scenario):Policy {
  const base=book.base.reservePlan;
  const chosen=s?.reservePlan??base;
  return {lookAhead:chosen?.lookAhead??180,priority:chosen?.priority??"Tax",
    minimum:cashMinimum(book,s)??0,caps:chosen?.caps??[]};
}

export function capsOn(plan:Policy,date:string){
  const match=(c:Limit)=>date>=c.date&&date<=c.end;
  return {
    tax:plan.caps.findLast(c=>match(c)&&c.tax!==undefined)?.tax,
    operating:plan.caps.findLast(c=>match(c)&&c.operating!==undefined)?.operating
  };
}

export type FundingLimit={
  date:string;beforeDeposits:boolean;bank:number;restricted:number;jobs:number;principal:number;
  minimum:number;operating:number;tax:number;room:number;
};
type Transfer={
  operatingRequested:number;taxRequested:number;
  operatingReason?:string;taxReason?:string;
  operatingLimit?:FundingLimit;taxLimit?:FundingLimit;
};
const dollars=new Intl.NumberFormat("en-US",{style:"currency",currency:"USD"});
const dateLabel=new Intl.DateTimeFormat("en-US",{month:"short",day:"numeric",year:"numeric",timeZone:"UTC"});
function reason(requested:number,sent:number,cap:number|undefined,limit?:FundingLimit){
  if(sent>=requested)return;
  if(cap===0)return "Paused for this date.";
  if(!limit)return "More dates are needed to check upcoming bills.";
  if(cap===sent)return "Limited to "+dollars.format(sent/100)+" for this date.";
  const when=dateLabel.format(Date.parse(limit.date));
  return (limit.room<0?dollars.format(-limit.room/100)+" short":dollars.format(limit.room/100)+" left")+
    " on "+when+" after bills and protected funds.";
}

// Check the same two moments as the CFO schedule. A new client deposit or
// loan cannot pay a morning bill or restrict money before it arrives.
function fundingLimit(d:Snapshot,coverage:PositionDay[],i:number,{lookAhead,minimum}:Policy,
  operating:number,tax:number,released:number,protectTax:boolean){
  let limit:FundingLimit|undefined;
  for(let k=i;k<i+lookAhead;k++){
    const p=coverage[k];
    const held=p.jobMoneyBefore??coverage[k-1]?.jobMoney??d.held;
    const debt=p.debtBefore??coverage[k-1]?.debt??0;
    const beforeDeposits=p.bankLow-held-debt<=p.bank-p.jobMoney-p.debt;
    const bank=beforeDeposits?p.bankLow:p.bank;
    const jobs=beforeDeposits?held:p.jobMoney,principal=beforeDeposits?debt:p.debt;
    const restricted=restrictedCash(d,p.date);
    const remainingTax=Math.max(0,tax-Math.max(0,(p.releasedTax??released)-released));
    // A linked tax payment already lowered bank cash. Only remaining funded
    // tax or, when tax comes first, the larger unpaid estimate is protected.
    const protectedTax=protectTax?Math.max(remainingTax,p.tax):remainingTax;
    const room=bank-jobs-principal-restricted-minimum-operating-protectedTax;
    if(!limit||room<limit.room)
      limit={date:p.date,beforeDeposits,bank,jobs,principal,restricted,minimum,operating,tax:protectedTax,room};
  }
  return limit;
}

// Keep the mandatory plan independent of the transfer capacity test. A
// missed transfer cannot return the same dollars to the spending budget.
export function distribute(d:Snapshot,days:Day[],coverage:PositionDay[],policy:Policy){
  let tax=Math.max(0,d.taxBasis?.book??0),operating=Math.max(0,d.savings-tax),released=0;
  let priorTax=tax,priorOperating=operating;
  const {minimum,lookAhead}=policy;
  const points=days.map((bank,i)=>{
    const pos=coverage[i];
    const release=Math.max(0,(bank.taxUsed??0)-released);
    released=bank.taxUsed??0;
    tax=Math.max(0,tax-release);
    // The payment is already a bank outflow. Release only the matched
    // part of its funded reserve before measuring outside cash.
    const usedPlanTax=Math.min(release,priorTax);
    let toTax=0,toOperating=0;
    const taxTarget=pos.tax,operatingTarget=bank.operatingGoal??pos.goal;
    const date=bank.date;
    const due=date.endsWith("-01")||date.endsWith("-15");
    const cap=capsOn(policy,date);
    const covered=coverage[i+lookAhead-1]?.date===day(date,lookAhead-1);
    const transfer:Transfer|undefined=due?{
      taxRequested:Math.max(0,taxTarget-tax),operatingRequested:Math.max(0,operatingTarget-operating)
    }:undefined;
    if(transfer){
      for(const type of policy.priority==="Tax"?["tax","operating"]:["operating","tax"]){
        const requested=type==="tax"?transfer.taxRequested:transfer.operatingRequested;
        if(!requested)continue;
        const limit=covered?fundingLimit(d,coverage,i,policy,operating,tax,released,
          type==="operating"&&policy.priority==="Tax"):undefined;
        const capAmount=type==="tax"?cap.tax:cap.operating;
        const sent=Math.min(Math.max(0,limit?.room??0),capAmount??Infinity,requested);
        if(type==="tax"){
          toTax=sent;tax+=sent;
          transfer.taxLimit=limit;
          transfer.taxReason=reason(requested,sent,capAmount,limit);
        }else{
          toOperating=sent;operating+=sent;
          transfer.operatingLimit=limit;
          transfer.operatingReason=reason(requested,sent,capAmount,limit);
        }
      }
    }
    const restricted=restrictedCash(d,date);
    const plannedOperating=Math.max(operating,operatingTarget);
    const plannedTax=Math.max(tax,taxTarget);
    // Opening balances already count. A later catch-up transfer covers an
    // existing commitment, so only the change in the requirement is new.
    const budgetOperating=plannedOperating-priorOperating;
    const budgetTax=plannedTax-priorTax+usedPlanTax;
    priorOperating=plannedOperating;
    priorTax=plannedTax;
    const outside=bank.low-plannedTax-plannedOperating-restricted;
    return {...bank,plannedTax,plannedOperating,budgetTax,budgetOperating,usedPlanTax,restricted,outside,short:Math.max(0,minimum-outside),tax,operating,toOperating,toTax,
      operatingTarget,taxTarget,due,covered,cap,transfer,jobMoney:pos.jobMoney,
      taxGap:Math.max(0,taxTarget-tax),opGap:Math.max(0,operatingTarget-operating),
      // ownRoom already protects all tax, client holds and loan proceeds.
      // Replace only the goal deduction for the outside-minimum test.
      usable:Math.min(pos.ownRoom-restricted,outside-minimum,
        pos.ownRoom+pos.goal-restricted-minimum-plannedOperating-(plannedTax-taxTarget))};
  });
  return points;
}
export type CashPoint=ReturnType<typeof distribute>[number];

export function period(points:CashPoint[]){
  const first=points[0],last=points.at(-1)!;
  const low=points.reduce((a,p)=>p.outside<a.outside?p:a);
  const below=points.filter(p=>p.short>0);
  let budgetOperating=0,budgetTax=0,usedPlanTax=0;
  let incoming=0,outgoing=0,toOperating=0,toTax=0,balance=first.opening;
  let balanced=true;
  for(const p of points){
    let paid=0,received=0;
    for(const m of p.items)if(m.amount>0)received+=m.amount;else paid-=m.amount;
    balanced=balanced&&balance===p.opening&&p.cash===p.opening+p.incoming-p.outgoing&&
      p.incoming===received&&p.outgoing===paid;
    budgetOperating+=p.budgetOperating;budgetTax+=p.budgetTax;usedPlanTax+=p.usedPlanTax;
    balance=p.cash;
    incoming+=p.incoming;outgoing+=p.outgoing;toOperating+=p.toOperating;toTax+=p.toTax;
  }
  return {start:first.date,end:last.date,points,opening:first.opening,closing:last.cash,incoming,outgoing,
    net:incoming-outgoing,budgetOperating,budgetTax,usedPlanTax,low,below,toOperating,toTax,balanced,first:below[0]?.date,
    recovered:points.find(p=>p.date>low.date&&!p.short)?.date};
}
export type Period=ReturnType<typeof period>;
export function group(points:CashPoint[],part:"year"|"month"|"half"|"week"){
  const buckets=new Map<string,CashPoint[]>();
  for(const p of points){
    const key=part==="week"?day(p.date,-((new Date(p.date+"T00:00:00Z").getUTCDay()+6)%7)):
      p.date.slice(0,part==="year"?4:7)+(part==="half"?(p.date.slice(-2)<"15"?"a":"b"):"");
    const bucket=buckets.get(key)??[];
    bucket.push(p);buckets.set(key,bucket);
  }
  return Array.from(buckets.values(),period);
}
export function mapFor(d:Snapshot,f:Forecast,b:Book,s:Scenario|undefined,report:DecisionReport){
  const policy=settings(b,s);
  const days=distribute(d,f.days,report.expected.coverage,policy);
  const months=group(days,"month"),years=group(days,"year");
  const all=period(days),near=period(days.slice(0,90));
  const ledger={days,months,years,halves:group(days,"half"),all,near,policy};
  const failures=reconcileMap(d,f,ledger);
  const problems=[...failures,...report.issues];
  if(d.bankRecord)problems.unshift("Confirm bank activity and card balances before spending.");
  if(d.bankPreview)problems.unshift("Check bank activity before using this preview for spending.");
  if(d.reserveAccountsVerified===false||!Number.isSafeInteger(d.savings)||d.savings<0||!Number.isSafeInteger(d.taxBasis?.book)||(d.taxBasis?.book??0)<0||(d.taxBasis?.book??0)>d.savings)problems.unshift("Reconcile funded tax savings with the bank accounts.");
  if(!all.balanced)problems.unshift("The bank schedule does not reconcile. Review the source lines.");
  const minimumSet=cashMinimum(b,s)!==undefined;
  if(!minimumSet)
    problems.unshift("Confirm your minimum cash balance in Reserve plan.");
  if(days.some(p=>p.due&&!p.covered))problems.push("Extend coverage before setting money aside.");
  const available=problems.length?null:Math.max(0,Math.min(report.safe,...days.map(p=>p.usable)));
  const schedule=reserveSchedule(d,b.rules),build=schedule.reserveBuild;
  const operatingGoal=Math.max(b.rules.reserve??d.reserve,build?.protected??0,build?.required??0);
  const operatingDeadline=build?.finish;
  const openingOperatingTarget=goalOn(schedule,operatingGoal,day(days[0].date,-1))-d.tax;
  return {...ledger,taxReview:report.taxReview,failures,problems,available,minimumSet,operatingGoal,operatingDeadline,
    operatingStart:build?.start,openingOperatingTarget};
}
export type MapView=ReturnType<typeof mapFor>;
