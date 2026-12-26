import {ledgerLine,readMoney,type Txn} from "./statement.ts";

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
    let amount=lines.reduce((n,l)=>n+l.amount,0);
    // Deposits and checks can be transfers with only some lines external.
    // Net an included bank on the other side. Unknown splits require review.
    const split=Array.isArray(txn.raw.Line)?txn.raw.Line:[];
    for(const line of split){
      const detail=txn.txn_type==="Deposit"?line?.DepositLineDetail:
        txn.txn_type==="Purchase"?line?.AccountBasedExpenseLineDetail:null;
      if(detail&&accounts.includes(detail.AccountRef?.value)){
        const value=readMoney(String(line.Amount??""));
        if(value===null){partial=true;continue}
        amount-=Math.sign(lines[0].amount)*value;
      }else if(JSON.stringify(line??null,(key,v)=>key.endsWith("AccountRef")&&accounts.includes(v?.value)?"__bank_ref__":v).includes("__bank_ref__"))partial=true;
    }
    if(amount)items.push({date:txn.date,id,label:lines[0].label,kind:txn.txn_type,amount});
  }
  return {items,partial};
}
