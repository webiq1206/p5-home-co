/** All calculations here are in integer cents. Never infer a cost from a client price. */
import {createHash} from "node:crypto";
import type { CostRow, BudgetLineView } from "./dashboard.ts";

type Ref = {value?:string; name?:string};
type Detail = { ItemRef?:Ref; Qty?:number; UnitPrice?:number; UnitCostPrice?:number; Line?:RawLine[] };
type RawLine = {
  Id?:string; DetailType?:string; Description?:string; Amount?:number; CostAmount?:number;
  SalesItemLineDetail?:Detail; GroupLineDetail?:Detail;
  LinkedTxn?:{TxnId?:string; TxnType?:string; TxnLineId?:string}[];
};
export type SalesDoc = {
  txn_type:string; qbo_id:string; doc_number:string|null; total:string|null; balance:string|null;
  raw:{Line?:RawLine[]; ProjectRef?:Ref; TxnStatus?:string; TotalCostAmount?:number;
    Deposit?:number; UnappliedAmt?:number; CurrencyRef?:Ref; BudgetRef?:Ref; ProjectBudgetRef?:Ref;
    LinkedTxn?:{TxnId?:string;TxnType?:string}[]};
};
export type BudgetItem = {key:string; label:string; item:string; account:string; cost:number|null; price:number|null};
export type NativeBudget = {id:string; project:string; state:string; items:BudgetItem[]; updated:string; archived?:boolean};
type Source = {type:string; id:string; doc:string; amount:number; label:string};
export type Item = BudgetItem & {
  source:string; docId:string; lineId:string; code:string; quantity:number|null; rate:number|null; detail:string;
  billed:number; collected:number; open:number; allocated:boolean; costs:CostRow[]; bills:Source[]; complete:boolean;
  actual:number; committed:number; paid:number; projection:number|null; target:number|null;
};
const cents=(v:unknown)=>v===null||v===undefined||v===""||!Number.isFinite(Number(v))?null:Math.round(Number(v)*100);
const cash=(v:unknown)=>cents(v)??0;
const normalize=(s:string)=>s.toLowerCase().replace(/\s+/g," ").trim();
const codeOf=(s:string)=>s.match(/\b\d{2}[-. ]\d{2}[-. ]\d{2}\b/)?.[0]?.replace(/[. ]/g,"-")??"";
function empty(b:BudgetItem,source:string):Item {
  return {...b,source,docId:"",lineId:"",code:codeOf(b.label),quantity:null,rate:null,detail:"",
    billed:0,collected:0,open:0,allocated:false,costs:[],bills:[],complete:false,actual:0,paid:0,
    committed:0,projection:null,target:null};
}
function unpack(lines:RawLine[]):RawLine[]{
  return lines.flatMap(l=>l.DetailType==="GroupLineDetail"&&l.GroupLineDetail?.Line?.length?
    unpack(l.GroupLineDetail.Line):["SubTotalLineDetail","DescriptionOnly"].includes(l.DetailType??"")?[]:[l]);
}
const amount=(line:RawLine)=>cash(line.Amount)*(line.DetailType==="DiscountLineDetail"?-1:1);
function sales(doc:SalesDoc){
 const name=doc.txn_type+" "+(doc.doc_number||doc.qbo_id);
 const rows=unpack(doc.raw.Line??[]).map((l,i)=>{
  const d=l.SalesItemLineDetail;
  const label=l.Description?.trim()||d?.ItemRef?.name||(l.DetailType==="DiscountLineDetail"?"Discount":"Line "+(i+1));
  const qty=d?.Qty??null;
  const explicit=cents(l.CostAmount);
  const cost=explicit??(qty!==null&&d?.UnitCostPrice!=null?cash(qty*d.UnitCostPrice):null);
  const v=empty({key:doc.txn_type+":"+doc.qbo_id+":"+i,label:label.split("\n")[0].slice(0,165),item:d?.ItemRef?.value??"",account:"",
   cost:cost===0?null:cost,price:l.Amount==null?null:amount(l)},name);
  v.detail=label;v.code=codeOf(label);v.lineId=String(l.Id??"");v.docId=doc.qbo_id;v.quantity=qty;v.rate=cents(d?.UnitPrice);
  return {v,l};
 });
 const diff=cash(doc.total)-rows.reduce((a,b)=>a+(b.v.price??0),0);
 if(diff)rows.push({v:{...empty({key:name+":other",item:"",account:"",label:"Tax, discounts or other adjustments",price:diff,cost:null},name),docId:doc.qbo_id},l:{}});
 return rows;
}
const one=<T>(a:T[])=>a.length===1?a[0]:undefined;
function match(list:Item[],item:string,description:string,account="",code=codeOf(description)){
 const byCode=code?list.filter(v=>v.code===code):[];
 if(byCode.length===1)return byCode[0];
 const byId=item?list.filter(v=>v.item===item):[];
 if(byId.length===1)return byId[0];
 const word=normalize(description);
 // QuickBooks may prepend the cost-book division or append draw notes to an
 // otherwise identical line. Only a unique, substantial description can break a tie.
 if(byId.length>1&&word.length>18){
   const candidate=one(byId.filter(x=>{
     const title=normalize(x.label).replace(/^div(?:ision)?\.?\s*\d+\s*\|\s*/,"");
     return title.length>18&&(word===title||word.startsWith(title+" "));
   }));
   if(candidate)return candidate;
 }
 if(word){
  const exact=one((byId.length?byId:list).filter(v=>(!item||!v.item||v.item===item)&&(normalize(v.detail)===word||normalize(v.label)===word)));
  if(exact)return exact;
 }
 return account?one(list.filter(v=>v.account===account)):undefined;
}
/** Allocate a partial payment proportionally, rounding cumulative shares so every invoice balances. */
export function allocate(lines:number[],total:number,received:number){
 let current=0,prior=0;
 return lines.map(value=>{
   current+=value;
   const next=total?Math.round(current*received/total):0;
   const share=next-prior;prior=next;return share;
 });
}
// Invalidate manual matches when the corresponding source changes.
const fingerprint=(...fields:unknown[])=>createHash("sha256").update(JSON.stringify(fields)).digest("hex");
export function projectBooks(docs:SalesDoc[],costs:CostRow[],local:BudgetLineView[],native:NativeBudget|null=null,finished=false,choices:Record<string,string>={}){
 const accepted=docs.filter(d=>d.txn_type==="Estimate"&&["Accepted","Closed"].includes(d.raw.TxnStatus??""));
 const quotes=docs.filter(d=>d.txn_type==="Estimate"&&d.raw.TxnStatus==="Pending").map(d=>({id:d.qbo_id,doc:d.doc_number??d.qbo_id,total:cash(d.total),lines:sales(d).map(l=>l.v)}));
 const notes=new Set<string>();
 const lines:Item[]=accepted.flatMap(d=>sales(d).map(({v})=>v));
 const localRows=new Map<number,Item>();
 for(const l of local){
   const label=l.scope||l.title;
   const hit=match(lines,"",label,"",l.costCode??"");
   const row=hit??empty({key:"local:"+l.id,label:l.title,item:"",account:"",price:cash(l.price),cost:null},"P5 budget");
   if(!hit){row.detail=label;row.code=l.costCode??"";if(accepted.length)row.price=null;lines.push(row)}
   if(l.budget!=null){row.cost=cash(l.budget);row.source+=" · P5 cost"}
   row.target=cents(l.projectedEntry);row.complete=l.progress==="complete";
   localRows.set(l.id,row);
 }
 const fresh=native&&Date.now()-Date.parse(native.updated)<36*3600000;
 const locked=native?.state==="LOCKED"&&!native.archived&&fresh;
 const nativeCost=new Set<Item>();
 if(native&&locked){
   const mapped=new Set<Item>();
   for(const b of native.items){
     const hit=match(lines.filter(x=>!x.key.startsWith("budget:")),b.item,b.label,b.account);
     if(!hit||mapped.has(hit)){
       const entry=empty(b,"QuickBooks budget "+native.id);
       lines.push(entry);if(b.cost!==null)nativeCost.add(entry);continue;
     }
     mapped.add(hit);hit.account=b.account;
     if(b.price!=null&&hit.price==null)hit.price=b.price;
     if(b.cost!=null){
       if(localRows.size&&[...localRows.values()].includes(hit)&&hit.cost!=null&&hit.cost!==b.cost){
         notes.add("A P5 cost differs from the QuickBooks budget. P5 overrides are preserved.");continue;
       }
       nativeCost.add(hit);hit.cost=b.cost;hit.source+=" · QuickBooks budget";
     }
   }
 }
 if(native&&!fresh)notes.add("The project budget check is overdue. Its amounts are excluded.");
 else if(native&&!locked)notes.add("The linked budget is a draft or archived. Excluded from committed figures.");
 const priced=lines.slice();
 const targets=priced.map((v,i)=>({key:fingerprint(v.key,v.lineId,v.label,v.item,v.price,v.source),
  title:(i+1)+". "+v.label}));
 const review:{key:string;title:string;amount:number;target:string}[]=[];
 function picked(key:string,title:string,amount:number){
   const index=targets.findIndex(t=>choices[key]===t.key);
   if(targets.length)review.push({key,title,amount,target:index<0?"":targets[index].key});
   return index<0?undefined:priced[index];
 }
 if(docs.some(d=>d.txn_type==="Estimate"&&unpack(d.raw.Line??[]).some(l=>l.CostAmount===0)))notes.add("QuickBooks returned zero cost fields. These are treated as unverified.");
 const invoices=docs.filter(d=>d.txn_type==="Invoice"||d.txn_type==="CreditMemo");
 let billed=0,received=0,outstanding=0,credits=0;
 const receipts=docs.filter(d=>d.txn_type==="Payment");
 let unapplied=0;
 for(const p of receipts)unapplied+=cash(p.raw.UnappliedAmt);
 // Invoice settlements include deposits and non-cash credits. Bound every
 // allocation by cash received on the payment, even for multi-invoice payments.
 const payments=new Map<string,number>();
 const mixed=new Set<string>();
 for(const p of receipts){
   const applied=(p.raw.Line??[]).flatMap(l=>{
      const target=l.LinkedTxn?.filter(t=>t.TxnType==="Invoice"&&t.TxnId);
      return target?.length===1&&cash(l.Amount)>0?[{id:target[0].TxnId!,n:cash(l.Amount)}]:[];
   });
   const sum=applied.reduce((n,x)=>n+x.n,0);
   const funds=Math.max(0,Math.min(sum,cash(p.total)-cash(p.raw.UnappliedAmt)));
   const shares=allocate(applied.map(x=>x.n),sum,funds);
   for(const [i,x] of applied.entries()){
     payments.set(x.id,(payments.get(x.id)??0)+shares[i]);
     if(sum>funds&&applied.length>1)mixed.add(x.id);
   }
 }
 let deposits=0;
 const summary:{id:string;doc:string;total:number;open:number;received:number;deposit:number;type:string}[]=[];
 for(const d of invoices){
   const credit=d.txn_type==="CreditMemo",total=cash(d.total),open=credit?0:cash(d.balance);
   const rows=sales(d);
   if(!rows.length&&total===0)continue;
   const settlement=Math.max(0,total-open);
   const deposit=credit?0:Math.min(settlement,Math.max(0,cash(d.raw.Deposit)));
   deposits+=deposit;
   const paid=credit?0:Math.min(settlement,deposit+(payments.get(d.qbo_id)??0));
   if(mixed.has(d.qbo_id))notes.add("A receipt with a credit covers several invoices. Its cash share is allocated proportionally.");
   if(!credit&&settlement!==paid)notes.add("Invoice adjustments or credits require review. Only identifiable receipts are included.");
   if(credit)credits+=total;
   else {billed+=total;received+=paid;outstanding+=open}
   summary.push({id:d.qbo_id,doc:d.doc_number||d.qbo_id,type:d.txn_type,total:credit?-total:total,received:paid,deposit,open});
   const amounts=rows.map(({v})=>v.price??0);
   const applied=allocate(amounts,total,paid),due=allocate(amounts,total,open);
   for(const [{l,v},i] of rows.map((x,i)=>[x,i] as const)){
     const ref=l.LinkedTxn?.find(t=>t.TxnType==="Estimate"&&t.TxnLineId);
     const auto=ref?one(priced.filter(x=>x.docId===ref.TxnId&&x.lineId===String(ref.TxnLineId))):match(priced,v.item,v.detail);
     const hit=auto??picked(fingerprint(d.txn_type,d.qbo_id,v.key,v.lineId,v.item,v.detail,amounts[i]),v.source+" · "+v.label,credit?-amounts[i]:amounts[i]);
     const row=hit??{...v,price:null,cost:null};
     if(!hit)lines.push(row);
     row.billed+=amounts[i]*(credit?-1:1);
     row.collected+=applied[i];row.open+=due[i];
     row.allocated ||= mixed.has(d.qbo_id)||rows.length>1&&((paid>0&&paid<total)||(open>0&&open<total));
     row.bills.push({type:d.txn_type,id:d.qbo_id,doc:d.doc_number??d.qbo_id,amount:amounts[i]*(credit?-1:1),label:v.detail});
   }
 }
 const loose:CostRow[]=[];
 for(const c of costs){
   const row=(c.match.lineId?localRows.get(c.match.lineId):null)??match(priced,c.itemId??"",c.description??c.itemName??"",c.accountId??"")??
     picked(fingerprint(c.key,c.itemId,c.accountId,c.vendorId,c.description,c.amount),[c.txnType,c.docNumber,c.vendor,c.description||c.itemName||c.accountName].filter(Boolean).join(" · "),cash(c.amount));
   if(!row){loose.push(c);continue}
   row.costs.push(c);row.paid+=cash(c.paid);row.actual+=cash(c.paid)+cash(c.unpaid);row.committed+=cash(c.committed);
 }
 for(const r of lines){
   r.complete ||= finished;
   const floor=r.actual+r.committed;
   r.projection=r.complete?floor:r.cost!=null||r.target!=null?Math.max(floor,r.target??r.cost??0):null;
 }
 // A locked project budget can contain expense accounts and revenue lines
 // with no one-to-one relationship. Use its complete cost total at job level.
 const independent=!!(locked&&!local.length&&nativeCost.size&&native!.items.every(b=>b.cost!==null||b.price!==null));
 const known=independent?[...nativeCost]:priced.filter(r=>r.cost!=null);
 const budget=known.reduce((n,r)=>n+r.cost!,0);
 const complete=known.length>0&&(independent||known.length===priced.length)&&budget>0&&
  !docs.some(d=>d.raw.CurrencyRef?.value&&d.raw.CurrencyRef.value!=="USD")&&
  (!native||native.archived||native.state!=="LOCKED"||Date.now()-Date.parse(native.updated)<36*3600000);
 const unmatched=lines.length-priced.length;
 if(unmatched&&priced.length)notes.add("Separate invoice lines have no unique estimate match. They are included in billing only.");
 if(loose.length)notes.add("Some costs have no unique line match. Job totals include them. Individual margins may change.");
 if(independent&&priced.some(x=>!nativeCost.has(x)))notes.add("The job uses the locked QuickBooks cost total. Unmatched lines do not establish individual margins.");
 if(!complete)notes.add("Project cost data is incomplete. Client prices cannot establish a cost budget.");
 if(lines.some(x=>x.allocated))notes.add("Partial receipts and balances are split proportionally across invoice lines. These are allocations.");
 if(docs.some(d=>d.raw.CurrencyRef?.value&&d.raw.CurrencyRef.value!=="USD"))notes.add("Check currency before relying on this job.");
 const totalPrice=accepted.reduce((n,d)=>n+cash(d.total),0);
 const minimum=costs.reduce((n,c)=>n+cash(c.paid)+cash(c.unpaid)+cash(c.committed),0);
 const projected=complete?Math.max(minimum,known.reduce((n,r)=>n+(r.projection??0),0)):null;
 return {lines,quotes,targets,review,notes:[...notes],budget,complete,known:known.length,unmatched,loose,unapplied,deposits,price:totalPrice,billed,credits,received,outstanding,summary,projected,native};
}

