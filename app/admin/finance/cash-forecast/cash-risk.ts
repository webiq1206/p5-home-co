import type {MapView,Period,CashPoint} from "./map-reserves.ts";
import {displayYear} from "./map-summary.ts";

// A planning example when no minimum has been confirmed. It never alters
// available cash, transfers, approvals, the forecast or the stored minimum.
export const exampleMinimum=25_000*100;
export function cashRisks(view:MapView,year:string) {
 const annual=displayYear(view,year);
 const minimum=view.minimumSet?view.policy.minimum:exampleMinimum;
 const describe=(span:Period)=>{
   const low=span.low;
   return {span,low,shortfall:Math.max(0,-low.outside),gap:Math.max(0,minimum-low.outside),
     firstBelow:span.points.find(p=>p.outside<minimum),firstNegative:span.points.find(p=>p.outside<0)};
 };
 const all=describe(view.all);
 const negative=view.days.filter(p=>p.outside<0);
 const watch=view.days.filter(p=>p.outside>=0&&p.outside<minimum);
 const status=negative.length?"negative":watch.length||!view.minimumSet||all.low.outside===0?"watch":"clear";
 return {minimum,all,year:describe(annual),near:describe(view.near),negative,watch,status};
}

export function riskByMonth(days:CashPoint[]){
 const groups=new Map<string,CashPoint[]>();
 for(const p of days){
   const key=p.date.slice(0,7);
   const rows=groups.get(key)??[];
   rows.push(p);groups.set(key,rows);
 }
 return Array.from(groups.values());
}
