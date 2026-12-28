import type {MapView,Period} from "./map-reserves.ts";
import {endAvailable} from "./map-review.ts";
import {savedNow} from "./map-summary.ts";
import {money,type Snapshot} from "./model.ts";

type Section=Parameters<typeof import("./reports.ts").exportFinance>[1]["sections"][number];
const range=(r:Period)=>r.start+" to "+r.end;

export function mapExportData(d:Snapshot,view:MapView){
 if(view.failures.length)throw new Error("Reconcile the forecast before exporting.");
 const known=savedNow(d).tax!==null;
 const bank=!!d.accounts.length&&Number.isSafeInteger(d.bank);
 const notes=[
   "Closing bank includes savings. Internal transfers do not change money in or out.",
   "After savings and holds equals closing bank less operating savings, tax savings and holds. Upcoming bills can limit spending.",
   "Operating reserve goal "+money(view.operatingGoal)+(view.operatingDeadline?" by "+view.operatingDeadline:"")+".",
   "Each row shows how much goes into savings during the period. Balances, targets and gaps are measured at the end.",
   "The forecast checks transfers on the 1st and 15th and carries any gap forward. It does not move money."
 ];
 if(!known)notes.push("Savings and cash after savings are unavailable until the opening balances are verified.");
 // The PDF repeats the date range on the second panel. Each worksheet keeps
 // the two panels together. Use closing balances once, never summed targets.
 function table(title:string,rows:Period[]):Section{
   const headers=["Period","Opening bank","Money in","Money out","Net change","Closing bank","Holds"];
   if(known)headers.push("After savings and holds","Operating added","Operating balance","Operating target to date","Operating gap","Tax added","Tax balance","Tax gap");
   return {title,headers,rows:rows.map(r=>{
     const p=r.points.at(-1)!;
     const row=[range(r),bank?r.opening:null,r.incoming,r.outgoing,r.net,bank?r.closing:null,p.restricted];
     if(known)row.push(endAvailable(r),r.toOperating,p.operating,p.operatingTarget,p.opGap,r.toTax,p.tax,p.taxGap);
     return row;
   })};
 }
 const sections=[table("Monthly forecast",view.months),table("First and fifteenth",view.halves),table("Year totals",view.years)];
 if(known){
   sections.push({title:"Cash lows by period",headers:["Period","View","Low date","Bank that day before deposits","Holds","Operating balance","Tax balance","Low after savings and holds"],
     rows:[view.years,view.months,view.halves].flatMap((rows,i)=>rows.map(r=>{
       const p=r.low;
       return [range(r),["Year","Month","Half month"][i],p.date,p.low,p.restricted,p.operating,p.tax,p.outside];
     }))});
   sections.push({title:"Savings transfers",headers:["Date","To tax","To operating","Tax gap","Operating gap","Cash gap"],
     rows:view.days.filter(p=>p.due).map(p=>[p.date,p.toTax,p.toOperating,p.taxGap,p.opGap,p.short])});
 }
 return {notes,sections};
}
