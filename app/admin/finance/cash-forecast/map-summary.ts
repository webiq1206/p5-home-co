import {planningCash} from "./bank-opening.ts";
import type {Snapshot,Forecast} from "./model.ts";
import type {Period,MapView} from "./map-reserves.ts";

// Today's savings come from the bank snapshot, never from the first planned transfer.
export function savedNow(d:Snapshot){
 const tax=d.taxBasis?.book;
 const total=d.reserveAccountsVerified!==false&&Number.isSafeInteger(d.bank)&&d.accounts.length&&Number.isSafeInteger(d.savings)&&d.savings>=0?d.savings:null;
 const split=total!==null&&tax!==undefined&&Number.isSafeInteger(tax)&&tax>=0&&tax<=total;
 return {total,tax:split?tax:null,operating:split?total-tax:null,remaining:total===null?null:planningCash(d)-total};
}

export function displayYear(view:MapView,year:string){
 const years=view.years;
 // Keep a short December opening period in the table, but compare the coming full year.
 return years.find(v=>v.start.slice(0,4)===year)??
    (years[0].start.slice(5,7)==="12"&&years[1]?years[1]:years[0]);
}

// Reconcile both directions independently. A receipt and an equal payment
// must remain visible even if their net impact on the balance is zero.
export function comparePayments(before:Forecast,after:Forecast,a:Period,b:Period){
 if(a.start!==b.start||a.end!==b.end||before.start!==after.start||before.end!==after.end)return null;
 const jobs=new Map<number,{id:number;incoming:number;outgoing:number}>();
 for(const [plan,sign] of [[before,-1],[after,1]] as const){
   for(const m of plan.events){
     if(!m.date||!m.amount||m.date<b.start||m.date>b.end)continue;
     const v=jobs.get(m.job)??{id:m.job,incoming:0,outgoing:0};
     if(m.amount>0)v.incoming+=m.amount*sign;
     else v.outgoing-=m.amount*sign;
     jobs.set(m.job,v);
   }
 }
 const rows=[...jobs.values()].filter(p=>p.incoming||p.outgoing);
 const incoming=b.incoming-a.incoming,outgoing=b.outgoing-a.outgoing,opening=b.opening-a.opening;
 if(rows.reduce((n,p)=>n+p.incoming,0)!==incoming||
    rows.reduce((n,p)=>n+p.outgoing,0)!==outgoing||opening+incoming-outgoing!==b.closing-a.closing)return null;
 return {rows,incoming,outgoing,opening,net:b.closing-a.closing};
}
