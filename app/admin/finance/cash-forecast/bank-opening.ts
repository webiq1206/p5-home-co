import type {Snapshot} from "./model.ts";
import {readMoney} from "./statement.ts";

// Private, same-day observations. A comparison with a statement still cannot
// identify every pending withdrawal or guarantee an available balance.
export type Opening={date:string;current:number;available:number;tax:number;operating:number};
export function parseOpening(data:unknown,today:string):Opening|null{
 if(!data||typeof data!=="object")return null;
 const {date,current,available,tax,operating}=data as Opening;
 if(date!==today||![current,available,tax,operating].every(v=>Number.isSafeInteger(v)&&Math.abs(v)<=1e11)||
    tax<0||operating<0||tax+operating>Math.max(0,available))return null;
 return {date,current,available,tax,operating};
}
export function inputOpening(form:FormData,today:string){
 const [current,available,tax,operating]=["current","available","tax","operating"].map(k=>readMoney(String(form.get(k))));
 return parseOpening({date:today,current,available,tax,operating},today);
}
export function restrictedCash(d:Snapshot,date:string){
 const bank=d.bankRecord;
 if(!bank||d.bankPreview)return 0;
 return bank.share-bank.shareAvailable+(!d.holdRelease||date<d.holdRelease?bank.hold:0);
}
export function statementMatches(d:Snapshot){
 const bank=d.bankCheck;
 const accounts=d.reconciliation?.filter(a=>!a.card);
 if(!bank?.feed||bank.feed.count!==0||bank.issues.length||!d.fresh||!d.connected||!accounts?.length||
    accounts.length!==d.accounts.length||d.bankRecord||d.bankPreview||!Number.isSafeInteger(d.bank)||
    accounts.reduce((n,a)=>n+(a.balance??NaN),0)!==d.bank)return false;
 return accounts.every(a=>{
   const log=bank.checks.find(c=>c.account===a.id&&c.to===d.today);
   return !!log?.report&&!log.stale&&log.closing===a.balance&&!log.delta&&!log.unresolved;
 });
}
export function previewOpening(data:Snapshot,entry?:Opening|null):Snapshot{
 const point=parseOpening(entry,data.today);
 if(!point||data.accounts.reduce((n,a)=>n+a.balance,0)!==data.bank||!data.accounts.length)return data;
 const {available:bank,tax,operating}=point,savings=tax+operating;
 return {...data,bankPreview:true,bankObservation:point,bank,operating:bank-savings,savings,
   accounts:[{name:"Available across included accounts",balance:bank}],
   taxBasis:{...data.taxBasis??{confirmed:false,rate:0,calculated:0,source:"Check tax settings"},book:tax},
   integrityChecks:[...(data.integrityChecks??[]),"Bank preview only. Review pending items against scheduled payments."]};
}
