import {day} from "./model.ts";
import type {CashPoint,MapView,Period} from "./map-reserves.ts";
import {endAvailable} from "./map-review.ts";

// Keep transfer capacity separate from the required forecast. The remaining
// full-goal comparison may extend beyond the selected closing date.
export function closingFunds(row:Period,goal:number){
 const last=row.points.at(-1)!;
 const available=row.closing-last.restricted-last.operating-last.tax;
 const operatingLeft=Math.max(0,goal-last.operating);
 const taxLeft=Math.max(0,last.taxTarget-last.tax);
 return {bank:row.closing,afterPlan:endAvailable(row),plannedOperating:last.plannedOperating,plannedTax:last.plannedTax,
   operating:last.operating,tax:last.tax,held:last.restricted,
   available,operatingLeft,taxLeft,afterBoth:available-operatingLeft-taxLeft};
}

// The engine tries to fill the cumulative gap on each eligible date. Break
// the request into missed and newly due dollars without rescheduling it.
export function fundingSteps(view:MapView){
 const steps=new Map<string,ReturnType<typeof fundingStep>>();
 let prior=view.openingOperatingTarget;
 for(const point of view.days){
   if(point.due){
     // A protected opening amount is not a missed installment. Only carry a
     // target if a previous transfer date belongs to this funding schedule.
     const previous=point.date.endsWith("-15")?point.date.slice(0,8)+"01":day(point.date,-1).slice(0,8)+"15";
     const carry=view.operatingStart&&previous<view.operatingStart?0:prior;
     steps.set(point.date,fundingStep(point,carry));
   }
   prior=point.operatingTarget;
 }
 return steps;
}
function fundingStep(p:CashPoint,prior:number){
 const requested=p.transfer?.operatingRequested??0;
 const carried=Math.min(requested,Math.max(0,prior-(p.operating-p.toOperating)));
 return {date:p.date,carried,newDue:requested-carried,requested,added:p.toOperating,
   behind:p.opGap,balance:p.operating};
}

// Pace is a planning benchmark only. A skipped date increases the average
// needed on remaining dates. Never move a deadline or create new cash.
export function fundingPace(view:MapView,after?:CashPoint){
 const {operatingDeadline:deadline,operatingGoal:goal,days}=view;
 const opening=after?.operating??(days[0].operating-days[0].toOperating);
 const remaining=Math.max(0,goal-opening);
 const dates=days.filter(p=>p.due&&(!after||p.date>after.date));
 const eligible=deadline&&deadline<=view.all.end?dates.filter(p=>p.date<=deadline&&
   (!view.operatingStart||p.date>=view.operatingStart)):[];
 const count=eligible.length;
 const first=dates.find(p=>p.toOperating>0);
 return {count,remaining,average:remaining&&count?Math.round(remaining/count):null,
   next:dates[0],first};
}
