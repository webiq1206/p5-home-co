import {ledgerLine,type Txn} from "./statement.ts";

export type Posted = {date:string;id:string;label:string;amount:number;kind:string};
export type BankActivity = {items:Posted[];partial:boolean};

// Only bank-side entries are cash. An invoice, card purchase, linked payment
// to undeposited funds, or transfer between two included accounts is not.
export function bankActivity(txns:Txn[],accounts:string[]):BankActivity{
  const items:Posted[]=[];
  let partial=!accounts.length;
  const seen=new Set<string>();
  for(const txn of txns){
    const id=txn.txn_type+":"+txn.qbo_id;
    if(seen.has(id))continue;
    seen.add(id);
    const lines=accounts.flatMap(account=>ledgerLine(txn,account,false)??[]);
    if(!lines.length){
      if(JSON.stringify(txn.raw,(k,v)=>k.endsWith("AccountRef")&&accounts.includes(v?.value)?"__bank_ref__":v).includes("__bank_ref__"))partial=true;
      continue;
    }
    const amount=lines.reduce((n,l)=>n+l.amount,0);
    if(amount)items.push({date:txn.date,id,label:lines[0].label,kind:txn.txn_type,amount});
  }
  return {items,partial};
}
