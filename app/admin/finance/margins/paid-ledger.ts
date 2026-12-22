import type { CostRow, ProjectView } from "../../../lib/finance/dashboard.ts";
import { validDay } from "./model.ts";

type Ref = {value?: string};
type Line = {
  Amount?: number;
  LinkedTxn?: {TxnId?: string; TxnType?: string}[];
  DetailType?: string;
  ProjectRef?: Ref;
  ItemBasedExpenseLineDetail?: {CustomerRef?: Ref; ItemRef?: Ref};
  AccountBasedExpenseLineDetail?: {CustomerRef?: Ref; AccountRef?: Ref};
};
export type Evidence = {
  txn_type: "Purchase" | "Bill" | "BillPayment"; qbo_id: string;
  txn_date: string | null; vendor_qbo_id: string | null;
  total: string | null; balance: string | null;
  raw: {
    Line?: Line[]; Credit?: boolean; CurrencyRef?: Ref;
    PaymentType?: string; AccountRef?: Ref; PayType?: string;
    TxnStatus?: string; PaymentStatus?: string; VendorRef?: Ref;
    CheckPayment?: {BankAccountRef?: Ref};
    CreditCardPayment?: {CCAccountRef?: Ref};
  };
};
type PaidLine = {cost:CostRow; amount:number; date:string; method:string; issue:string};
type Settlement = {vendor:string; amount:number; date:string};

function cents(value:unknown) {
  if(typeof value!=="number" && (typeof value!=="string" || !/^-?\d+(?:\.\d{1,2})?$/.test(value)))return null;
  const n=Number(value)*100, rounded=Math.round(n);
  return Number.isSafeInteger(rounded)&&Math.abs(n-rounded)<0.0001?rounded:null;
}

function posted(doc:Evidence,today:string) {
  const {txn_date:date,raw}=doc;
  return !!date&&validDay(date)&&date<=today&&(!raw.CurrencyRef||raw.CurrencyRef.value==="USD")&&
    [raw.TxnStatus,raw.PaymentStatus].every(s=>!s||/^(paid|posted|applied|completed|closed|delivered)$/i.test(s));
}

// A zero balance alone can reflect a credit or a journal. Require the entire
// disbursement to tie to its individual bill links, even for a multi-bill check.
function settlements(docs:Evidence[],today:string) {
  const byBill=new Map<string,Settlement[]>();
  for(const d of docs) {
    if(d.txn_type!=="BillPayment"||!posted(d,today))continue;
    const {raw:r,vendor_qbo_id:vendor}=d;
    const account=r.PayType==="Check"?r.CheckPayment?.BankAccountRef?.value:
      r.PayType==="CreditCard"?r.CreditCardPayment?.CCAccountRef?.value:null;
    if(!account||!vendor||r.VendorRef?.value!==vendor||!r.Line?.length)continue;
    const parts:{id:string;amount:number}[]=[];
    for(const line of r.Line){
      const link=line.LinkedTxn?.length===1?line.LinkedTxn[0]:null;
      const amount=cents(line.Amount);
      if(!link?.TxnId||link.TxnType!=="Bill"||amount===null||amount<=0)break;
      parts.push({id:link.TxnId,amount});
    }
    if(parts.length!==r.Line.length||parts.reduce((n,p)=>n+p.amount,0)!==cents(d.total))continue;
    for(const {id,amount} of parts) {
      const hits=byBill.get(id)??[];
      hits.push({vendor,amount,date:d.txn_date!});
      byBill.set(id,hits);
    }
  }
  return byBill;
}

function verify(job:ProjectView,c:CostRow,doc:Evidence|undefined,payments:Map<string,Settlement[]>,today:string,
                accounts:Map<string,string>):Pick<PaidLine,"date"|"method"|"issue"> {
  const reject=(issue:string)=>({date:"",method:"",issue});
  if(c.txnType==="JournalEntry")return reject("Confirm payment and owner funding separately.");
  if(c.txnType==="TimeActivity")return reject("Time recorded without payment evidence.");
  if(c.txnType==="VendorCredit"||c.amount<0)return reject("Review credit or reversal separately.");
  if(!doc||!posted(doc,today)||doc.txn_date!==c.date)return reject("Verify date, status and currency.");
  const r=doc.raw,total=cents(doc.total),lines=r.Line;
  if(!total||total<0||!lines?.length||r.Credit)return reject("Check transaction or refund.");
  const amounts=lines.map(l=>cents(l.Amount));
  if(amounts.some(n=>n===null||n<0)||amounts.reduce<number>((a,n)=>a+(n??0),0)!==total)
    return reject("Reconcile receipt lines, tax and discounts.");
  const line=lines[c.lineNo-1],value=cents(c.amount);
  if(!line||!value||value<=0||amounts[c.lineNo-1]!==value)return reject("Line changed. Refresh QuickBooks.");
  const item=line.ItemBasedExpenseLineDetail,expense=line.AccountBasedExpenseLineDetail;
  const customer=item?.CustomerRef?.value||expense?.CustomerRef?.value;
  const project=line.ProjectRef?.value;
  if((customer&&customer!==job.head.qboCustomerId)||(project&&project!==job.books?.project)||(!customer&&!project))
    return reject("Verify the project on this line.");
  if(item?.ItemRef?.value){
    if(item.ItemRef.value!==c.itemId)return reject("Confirm product or service.");
  }else if(!expense?.AccountRef?.value||expense.AccountRef.value!==c.accountId||
    !["Cost of Goods Sold","Expense","Other Expense"].includes(accounts.get(expense.AccountRef.value)??"")){
    return reject("Verify expense account.");
  }
  if(doc.txn_type==="Purchase"){
    if(!r.AccountRef?.value||!["Cash","Check","CreditCard"].includes(r.PaymentType??""))
      return reject("Verify purchase payment method.");
    return {issue:"",date:doc.txn_date!,method:r.PaymentType==="CreditCard"?"Card purchase":"Direct purchase"};
  }
  if(cents(doc.balance)!==0)return reject("Unpaid, partly settled or balance unavailable.");
  const parts=payments.get(doc.qbo_id)??[];
  if(!parts.length||!doc.vendor_qbo_id||r.VendorRef?.value!==doc.vendor_qbo_id||
     c.vendorId!==doc.vendor_qbo_id||parts.some(p=>p.vendor!==doc.vendor_qbo_id)||
     parts.reduce((a,p)=>a+p.amount,0)!==total)
    return reject("Verify bill payment, credits or owner funding.");
  return {issue:"",date:parts.reduce((last,p)=>p.date>last?p.date:last,""),method:"Bill paid in full"};
}

export function paidLedger(projects:ProjectView[],docs:Evidence[],accounts:Map<string,string>,today:string,
                           eligible:Set<number>) {
  const claimed=new Map<string,number>();
  for(const p of projects)for(const c of p.costs)claimed.set(c.key,(claimed.get(c.key)??0)+1);
  const data=new Map(docs.map(d=>[d.txn_type+":"+d.qbo_id,d]));
  const payments=settlements(docs,today);
  return projects.map(p=>{
    const paid:PaidLine[]=[],review:PaidLine[]=[];
    const issue=!eligible.has(p.head.id)?"Check the project link.":
      !p.books?.connected||p.books.stale?"Refresh QuickBooks to confirm payments.":"";
    if(!issue)for(const c of p.costs){
      if(c.txnType==="PurchaseOrder")continue;
      const match=claimed.get(c.key)!==1?{issue:"Duplicate assignment.",method:"",date:""}:
        verify(p,c,data.get(c.txnType+":"+c.qboId),payments,today,accounts);
      const amount=cents(c.amount);
      if(amount===null)throw Error("Invalid cost amount");
      (match.issue?review:paid).push({cost:c,amount,...match});
    }
    const sum=paid.reduce((s,l)=>s+l.amount,0);
    if(!Number.isSafeInteger(sum))throw Error("Invalid paid total");
    return {id:p.head.id,name:p.head.name,issue,paid,review,sum};
  });
}
