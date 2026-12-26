/** Amounts are cents. Bank balances increase on a deposit, card debt on a charge. */
export type StatementLine={date:string;label:string;amount:number};
export type PostedLine=StatementLine&{key:string};
export type CheckLog={report?:string;stale?:boolean;revision:string;at:string;account:string;from:string;to:string;opening:number;closing:number;count:number;unresolved:number;delta:number;reference:string;digest:string};
export type BankCheck={feed?:{at:string;count:number};issues:string[];checks:CheckLog[]};
export type Ledger={revision:string;lines:PostedLine[];limited:boolean;unsupported:number};
export function readMoney(raw:string){
 const text=raw.trim().replace(/^\(([^()]+)\)$/,"-$1").replace(/^(-?)\$/,"$1");
 if(!/^-?(?:\d{1,10}|\d{1,3}(?:,\d{3}){1,3})(?:\.\d{1,2})?$/.test(text))return null;
 const [whole,part=""]=text.replaceAll(",","").replace("-","").split(".");
 const amount=Number(whole)*100+Number(part.padEnd(2,"0"));
 return Number.isSafeInteger(amount)?amount*(text.startsWith("-")?-1:1):null;
}
function iso(value:string){
 const m=/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(value);
 const d=m?m[3]+"-"+m[1].padStart(2,"0")+"-"+m[2].padStart(2,"0"):value;
 if(!/^\d{4}-\d\d-\d\d$/.test(d)||!Number.isFinite(Date.parse(d))||new Date(d).toISOString().slice(0,10)!==d)throw Error("Choose posted dates in MM/DD/YYYY or YYYY-MM-DD format.");
 return d;
}
export function readStatement(input:string,flip=false){
 if(!input||input.length>1500000)throw Error("Choose a CSV file up to 1.5 MB.");
 const rows:string[][]=[];
 let line:string[]=[],cell="",quoted=false,closed=false;
 const csv=input.replace(/^\uFEFF/,"").replace(/\r\n?/g,"\n")+"\n";
 for(let i=0;i<csv.length;i++){
  const c=csv[i];
  if(quoted){
   if(c==='"'){if(csv[i+1]==='"'){cell+='"';i++}else{quoted=false;closed=true}}
   else cell+=c;
  }else if(c===","||c==="\n"){
   line.push(cell.trim());cell="";closed=false;
   if(c==="\n"){if(line.some(Boolean))rows.push(line);line=[]}
  }else if(c==='"'&&!cell&&!closed)quoted=true;
  else if(c==='"'||closed)throw Error("Check CSV quotes or export again.");
  else cell+=c;
 }
 if(quoted||rows.length<2||rows.length>5001)throw Error("Use one header row and 1 to 5,000 complete transactions.");
 const names=rows.shift()!.map(s=>s.toLowerCase().replace(/[^a-z]/g,""));
 const find=(...keys:string[])=>keys.map(k=>names.indexOf(k)).find(n=>n>=0)??-1;
 const date=find("postingdate","postdate","posteddate","date","transactiondate");
 const label=find("description","payee","merchant","name","memo","transactiondescription");
 const value=find("amount","transactionamount"),debit=find("debit","withdrawal","withdrawals"),credit=find("credit","deposit","deposits");
 if(date<0||label<0||(value<0&&(credit<0||debit<0))||(value>=0&&(credit>=0||debit>=0))||
    [date,label,value,debit,credit].some(i=>i>=0&&names.lastIndexOf(names[i])!==i))
   throw Error("Use Date, Description and either Amount or separate Debit and Credit columns.");
 return rows.map((row,i)=>{
  let amount=readMoney(row[value]??"");
  if(value<0){
   const out=readMoney(row[debit]||"0"),add=readMoney(row[credit]||"0");
   if(out!==null&&add!==null&&out>=0&&add>=0&&(!out||!add))amount=add-out;
  }
  if(!amount||row.length!==names.length||!row[label])throw Error("Check row "+(i+2)+". Provide one nonzero amount in dollars and a description.");
  return {date:iso(row[date]),label:row[label].slice(0,180),amount:flip?-amount:amount};
 });
}

const words=(s:string)=>s.toLowerCase().split(/[^a-z0-9]+/).filter(w=>w.length>=3&&!/^\d+$|^(the|bank|payment|debit|credit|purchase|visa|card|check|inc|llc|transfer|deposit|withdrawal)$/.test(w));
/** Suggest only. One book entry may be proposed to several rows and is never consumed twice. */
export function compareStatement(rows:StatementLine[],lines:PostedLine[]){
 const same=new Map<string,number>(),byAmount=new Map<number,PostedLine[]>(),seen=new Map<string,number>();
 const identity=(r:StatementLine)=>[r.date,r.amount,r.label.trim().toLowerCase()].join("|");
 for(const r of rows)same.set(identity(r),(same.get(identity(r))??0)+1);
 for(const b of lines){if(!byAmount.has(b.amount))byAmount.set(b.amount,[]);byAmount.get(b.amount)!.push(b)}
 const possible=rows.map(r=>{
   const wordsHere=words(r.label);
   const list=(byAmount.get(r.amount)??[]).filter(b=>Math.abs(Date.parse(r.date)-Date.parse(b.date))<=7*86400000);
   const named=list.filter(b=>words(b.label).some(k=>wordsHere.includes(k)));
   const key=named.length===1&&list.length===1?named[0].key:null;
   if(key)seen.set(key,(seen.get(key)??0)+1);
   return {row:r,key,list:list.slice(0,5),many:list.length>5};
 });
 const selected=new Set<string>();
 const items=possible.map(item=>{
   const repeat=same.get(identity(item.row))!>1;
   const key=item.key;
   const candidate=!!key&&!repeat&&seen.get(key)===1;
   if(candidate)selected.add(key);
   return {...item,reason:repeat?"Repeated row":!item.list.length?"No nearby entry":candidate?"Possible match":"Check the details",candidate};
 });
 const extra=lines.filter(b=>!selected.has(b.key));
 return {items,extra,net:rows.reduce((s,r)=>s+r.amount,0),
   change:lines.reduce((s,r)=>s+r.amount,0),unresolved:items.filter(i=>!i.candidate).length+extra.length};
}

export type Txn={txn_type:string;qbo_id:string;date:string;amount:string|null;raw:Record<string,any>};
export function ledgerLine(t:Txn,account:string,card:boolean):PostedLine|null{
 const v=t.raw;
 const type=t.txn_type;
 const id=(ref?:{value?:string})=>ref?.value===account;
 let sign=0;
 switch(type){
  case "Purchase":if(id(v.AccountRef))sign=String(v.Credit)==="true"?1:-1;break;
  case "BillPayment":if(id(v.CheckPayment?.BankAccountRef)||id(v.CreditCardPayment?.CCAccountRef))sign=-1;break;
  case "Payment":case "SalesReceipt":case "Deposit":if(id(v.DepositToAccountRef))sign=1;break;
  case "RefundReceipt":if(id(v.DepositToAccountRef))sign=-1;break;
  case "Transfer":sign=Number(id(v.ToAccountRef))-Number(id(v.FromAccountRef));break;
  case "CreditCardPayment":case "CreditCardPaymentTxn":sign=Number(id(v.CreditCardAccountRef))-Number(id(v.BankAccountRef));break;
 }
 if(!sign)return null;
 const amount=readMoney(t.amount??String(v.TotalAmt??v.Amount??""));
 if(amount===null||amount<=0||v.CurrencyRef?.value&&v.CurrencyRef.value!=="USD")return null;
 const label=[v.EntityRef?.name,v.VendorRef?.name,v.CustomerRef?.name,v.DocNumber].filter(Boolean).join(" ").slice(0,150)||type;
 return {key:type+" "+t.qbo_id,date:t.date,amount:sign*(card?-1:1)*amount,label};
}
