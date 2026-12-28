import {day,type Snapshot} from "./model.ts";
import {capsOn,type CashPoint,type Limit,type MapView,type Policy} from "./map-reserves.ts";
import {savedNow} from "./map-summary.ts";
import {readMoney} from "./statement.ts";

type ReserveKey="tax"|"operating";
type Edited=Partial<Record<ReserveKey,string>>;

// The scheduled amount can be lower than the full goal. A missed transfer
// stays in the gap until a later transfer covers that day's cumulative goal.
export function reserveProgress(view:MapView,point:CashPoint){
 const {days,operatingGoal,operatingDeadline}=view;
 const last=days.findLast(p=>p.due&&p.date<=point.date);
 const deadline=days.find(p=>p.date===operatingDeadline);
 const reached=days.find(p=>p.operating>=operatingGoal);
 return {
   remaining:Math.max(0,operatingGoal-point.operating),
   deadlineGap:deadline?Math.max(0,operatingGoal-deadline.operating):undefined,
   reached:reached?.date,
   operatingMiss:point.opGap&&last?.transfer?.operatingReason?last:undefined,
   taxMiss:point.taxGap&&last?.transfer?.taxReason?last:undefined,
   operatingCatchUp:point.opGap?days.find(p=>p.due&&p.date>point.date&&!p.opGap)?.date:undefined,
   next:days.find(p=>p.due&&p.date>point.date)?.date
 };
}

// Only a bank balance belongs in "saved now". A goal or a tax estimate
// never supplies an opening amount, even if it covers the same expense.
export function reserveBalance(d:Snapshot,days:CashPoint[],through:string){
 const {tax:opening,operating:initial}=savedNow(d),point=days.find(p=>p.date===through);
 if(!point||opening===null||initial===null)return null;
 let tax=0,operating=0;
 for(const p of days){
   if(p.date>through)break;
   tax+=p.toTax;
   operating+=p.toOperating;
 }
 const paid=opening+tax-point.tax;
 if(paid<0||paid>(point.taxUsed??0)||initial+operating!==point.operating)return null;
 return {point,openingTax:opening,openingOperating:initial,addedTax:tax,addedOperating:operating,
   paid,total:point.tax+point.operating,after:point.cash-point.plannedTax-point.plannedOperating-point.restricted};
}

export function reserveLimitInput(due:CashPoint[],field:ReserveKey){
 const value=due[0].cap[field];
 if(due.some(p=>p.cap[field]!==value))return {value:"",placeholder:"Varies"};
 return {value:value===undefined?"":(value/100).toFixed(2),placeholder:"Automatic"};
}

export function reserveDraft(policy:Policy,dates:string[],edited:Edited):{plan:Policy}|{error:string}{
 if(!dates.length)return {error:"Select dates in the current forecast."};
 const start=dates[0],end=dates.at(-1)!;
 const fields=Object.keys(edited) as ReserveKey[];
 if(!fields.length)return {plan:policy};
 const values:Partial<Record<ReserveKey,number>>={};
 for(const field of fields){
   const text=edited[field]?.trim();
   if(!text)continue;
   const amount=readMoney(text);
   if(amount===null||amount<0||amount>100_000_000_000)
     return {error:"Enter a limit from $0 to $1 billion, with up to two decimal places."};
   values[field]=amount;
 }
 // Keep historical and future rules in order. Slice only the selected range.
 // An untouched column keeps its prior value on every date, even if it varies.
 const caps:Limit[]=[];
 for(const cap of policy.caps){
   if(cap.end<start||cap.date>end){caps.push(cap);continue}
   if(cap.date<start)caps.push({...cap,end:day(start,-1)});
   if(cap.end>end)caps.push({...cap,date:day(end,1)});
 }
 let prior:Limit|undefined;
 for(const date of dates){
   const cap=capsOn(policy,date);
   for(const field of fields)cap[field]=values[field];
   if(cap.tax===undefined&&cap.operating===undefined){prior=undefined;continue}
   if(prior&&prior.tax===cap.tax&&prior.operating===cap.operating)prior.end=date;
   else {prior={date,end:date,...cap};caps.push(prior)}
 }
 if(caps.length>300)return {error:"There are too many separate limits. Combine dates with the same amount."};
 return {plan:{...policy,caps}};
}
