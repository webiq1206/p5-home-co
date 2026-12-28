import type {CashPoint, MapView} from "./map-reserves.ts";
import type {Move} from "./model.ts";

// A calendar day selected from any graph or alert has the same history.
// Keep same-day receipts after the low and internal transfers out of bank flows.
export function traceCashLow(view:Pick<MapView,"days"|"policy"|"failures">,low:CashPoint){
 if(view.failures.length)return null;
 if(!view.days.includes(low))return null;
 const month=low.date.slice(0,7);
 const prior=view.days.filter(p=>p.date.startsWith(month)&&p.date<low.date);
 const opening=prior[0]?.opening??low.opening;
 let running=opening,received=0,paid=0;
 const ids=new Set<string>();
 for(const point of [...prior,low]){
   if(point.opening!==running)return null;
   let incoming=0,outgoing=0;
   for(const m of point.items){
     if(m.amount===0)continue;
     if(m.date!==point.date||ids.has(m.id)||!Number.isSafeInteger(m.amount))return null;
     ids.add(m.id);
     if(m.amount>0)incoming+=m.amount;
     else outgoing-=m.amount;
   }
   running-=outgoing;
   if(point.incoming!==incoming||point.outgoing!==outgoing||point.low!==running||
     running-point.plannedTax-point.plannedOperating-point.restricted!==point.outside||
     point.short!==Math.max(0,view.policy.minimum-point.outside))return null;
   running+=incoming;
   if(point.cash!==running)return null;
   if(point!==low){received+=incoming;paid+=outgoing}
 }
 const dates=prior.filter(p=>p.incoming||p.outgoing||p.budgetTax||p.budgetOperating||p.usedPlanTax);
 return {opening,start:prior[0]?.date??low.date,end:prior.at(-1)?.date,received,paid,dates,
   payments:low.items.filter(m=>m.amount<0),deposits:low.items.filter(m=>m.amount>0),
   after:low.cash-low.plannedTax-low.plannedOperating-low.restricted,
   recovered:low.short?view.days.find(p=>p.date>low.date&&!p.short)?.date:undefined};
}

export function paymentOrigin(m:Move){
 const source=m.source==="Registry"?"Payment schedule":m.source==="Progress plan"?"Project schedule":
   m.source==="Allowance"?"Budget allowance":m.source;
 return [source,m.document,m.optionalScope?"Proposal":"",m.simulation?"Preview":"",
   m.committed?"Committed":"",m.retimed?"Date changed":""].filter(Boolean).join(" · ");
}
