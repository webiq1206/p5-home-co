import {ledgerLine,readMoney,type Txn} from "./statement.ts";

export type Posted = {date:string;id:string;label:string;amount:number;kind:string};
export type BankTransfer={date:string;id:string;from:string;to:string;amount:number};
export type BankActivity = {items:Posted[];transfers?:BankTransfer[];partial:boolean};

// A transfer needs two known P5 bank accounts. Card settlements, undeposited
// funds and transfers across the boundary keep their normal cash treatment.
export function bankActivity(txns:Txn[],accounts:string[]):BankActivity{
  const items:Posted[]=[],transfers:BankTransfer[]=[];
  const banks=[...new Set(accounts.filter(Boolean))];
  let partial=!banks.length;
  const seen=new Set<string>();
  for(const txn of txns){
    const id=txn.txn_type+":"+txn.qbo_id;
    if(seen.has(id))continue;
    seen.add(id);
    const raw=txn.raw;
    const lines=banks.flatMap(account=>ledgerLine(txn,account,false)??[]);
    if(!lines.length){
      if(JSON.stringify(raw,(k,v)=>k.endsWith("AccountRef")&&banks.includes(v?.value)?"__bank_ref__":v).includes("__bank_ref__"))partial=true;
      continue;
    }
    if(txn.txn_type==="Transfer"&&lines.length===2){
      const from=raw.FromAccountRef?.value,to=raw.ToAccountRef?.value;
      if(lines[0].amount+lines[1].amount!==0||from===to){partial=true;continue}
      transfers.push({id,date:txn.date,from,to,amount:Math.abs(lines[0].amount)});
      continue;
    }
    let amount=lines.reduce((n,l)=>n+l.amount,0);
    // Split deposits and purchases may include just one internal line.
    const split=Array.isArray(raw.Line)?raw.Line:[];
    const moved:BankTransfer[]=[];
    for(const [i,line] of split.entries()){
      const detail=txn.txn_type==="Deposit"?line?.DepositLineDetail:
        txn.txn_type==="Purchase"?line?.AccountBasedExpenseLineDetail:null;
      if(detail&&banks.includes(detail.AccountRef?.value)){
        const value=readMoney(String(line.Amount??""));
        const bank=txn.txn_type==="Deposit"?raw.DepositToAccountRef?.value:raw.AccountRef?.value;
        const other=detail.AccountRef.value;
        if(value===null||!banks.includes(bank)||bank===other){partial=true;continue}
        const debit=Math.sign(lines[0].amount)*value;
        amount-=debit;
        if(debit)moved.push({id:id+":"+i,date:txn.date,from:debit>0?other:bank,to:debit>0?bank:other,amount:Math.abs(debit)});
      }else if(JSON.stringify(line??null,(key,v)=>key.endsWith("AccountRef")&&banks.includes(v?.value)?"__bank_ref__":v).includes("__bank_ref__"))partial=true;
    }
    transfers.push(...moved);
    if(amount)items.push({date:txn.date,id,label:lines[0].label,kind:txn.txn_type,amount});
  }
  return {items,partial,transfers};
}
