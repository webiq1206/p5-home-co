import {restrictedCash} from "./bank-opening.ts";
import {reconcileMap} from "./map-reconciliation.ts";
import {day, type Day,type Snapshot,type Book,type Scenario,type Forecast} from "./model.ts";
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

// Only actually funded balances, not outstanding targets, come off bank cash.
// The full CFO test remains separate and protects all tax and customer obligations.
export function distribute(d:Snapshot,days:Day[],coverage:PositionDay[],policy:Policy){
  let tax=Math.max(0,d.taxBasis?.book??0),operating=Math.max(0,d.savings-tax),released=0;
  const {minimum,lookAhead}=policy;
  const points=days.map((bank,i)=>{
    const pos=coverage[i];
    const release=Math.max(0,(bank.taxUsed??0)-released);
    released=bank.taxUsed??0;
    tax=Math.max(0,tax-release);
    // The payment is already a bank outflow. Release only the matched
    // part of its funded reserve before measuring outside cash.
    const before=bank.low-tax-operating;
    let toTax=0,toOperating=0;
    const taxTarget=pos.tax,operatingTarget=bank.operatingGoal??pos.goal;
    const date=bank.date;
    const due=date.endsWith("-01")||date.endsWith("-15");
    const cap=capsOn(policy,date);
    const covered=coverage[i+lookAhead-1]?.date===day(date,lookAhead-1);
    if(due&&covered){
      let room=Infinity;
      // Hold customer money and principal out throughout the window. Recheck
      // after each allocation, using no deposits ahead of their clearing order.
      for(let k=i;k<i+lookAhead;k++){
        const p=coverage[k];
        const protectedJobs=Math.max(p.jobMoney,coverage[k-1]?.jobMoney??d.held);
        const principal=Math.max(p.debt,coverage[k-1]?.debt??0);
        const remainingTax=Math.max(0,tax-Math.max(0,(p.releasedTax??released)-released));
        room=Math.min(room,p.bankLow-restrictedCash(d,p.date)-protectedJobs-principal-minimum-operating-remainingTax);
      }
      room=Math.max(0,room);
      for(const type of policy.priority==="Tax"?["tax","operating"]:["operating","tax"]){
        if(type==="tax"){
          toTax=Math.min(room,cap.tax??Infinity,Math.max(0,taxTarget-tax));
          tax+=toTax;room-=toTax;
        }else{
          // An unfunded provision remains protected even when transfers are paused.
          toOperating=Math.min(room,
            cap.operating??Infinity,Math.max(0,operatingTarget-operating));
          operating+=toOperating;room-=toOperating;
        }
      }
    }
    const restricted=restrictedCash(d,date);
    const outside=Math.min(before-toTax-toOperating,bank.cash-tax-operating)-restricted;
    return {...bank,restricted,outside,short:Math.max(0,minimum-outside),tax,operating,toOperating,toTax,
      operatingTarget,taxTarget,due,covered,cap,jobMoney:pos.jobMoney,
      taxGap:Math.max(0,taxTarget-tax),opGap:Math.max(0,operatingTarget-operating),
      // ownRoom already protects all tax, client holds and loan proceeds.
      // Replace only the goal deduction for the outside-minimum test.
      usable:Math.min(pos.ownRoom,outside-minimum,
        pos.ownRoom+pos.goal-minimum-operating-Math.max(0,tax-taxTarget))};
  });
  return points;
}
export type CashPoint=ReturnType<typeof distribute>[number];

export function period(points:CashPoint[]){
  const first=points[0],last=points.at(-1)!;
  const low=points.reduce((a,p)=>p.outside<a.outside?p:a);
  const below=points.filter(p=>p.short>0);
  let incoming=0,outgoing=0,toOperating=0,toTax=0,balance=first.opening;
  let balanced=true;
  for(const p of points){
    let paid=0,received=0;
    for(const m of p.items)if(m.amount>0)received+=m.amount;else paid-=m.amount;
    balanced=balanced&&balance===p.opening&&p.cash===p.opening+p.incoming-p.outgoing&&
      p.incoming===received&&p.outgoing===paid;
    balance=p.cash;
    incoming+=p.incoming;outgoing+=p.outgoing;toOperating+=p.toOperating;toTax+=p.toTax;
  }
  return {start:first.date,end:last.date,points,opening:first.opening,closing:last.cash,incoming,outgoing,
    net:incoming-outgoing,low,below,toOperating,toTax,balanced,first:below[0]?.date,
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
  return {...ledger,failures,problems,available,minimumSet};
}
export type MapView=ReturnType<typeof mapFor>;
