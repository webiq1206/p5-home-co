/** All calculations here are in integer cents. Never infer a cost from a client price. */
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
    UnappliedAmt?:number; CurrencyRef?:Ref; BudgetRef?:Ref; ProjectBudgetRef?:Ref;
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
export function projectBooks(docs:SalesDoc[],costs:CostRow[],local:BudgetLineView[],native:NativeBudget|null=null,finished=false){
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
 const locked=native?.state==="LOCKED"&&!native.archived;
 if(native&&locked){
   const mapped=new Set<Item>();
   for(const b of native.items){
     const hit=match(lines.filter(x=>!x.key.startsWith("budget:")),b.item,b.label,b.account);
     if(!hit||mapped.has(hit)){
       lines.push(empty(b,"QuickBooks budget "+native.id));continue;
     }
     mapped.add(hit);hit.account=b.account;
     if(b.price!=null&&hit.price==null)hit.price=b.price;
     if(b.cost!=null){
       if(localRows.size&&[...localRows.values()].includes(hit)&&hit.cost!=null&&hit.cost!==b.cost){
         notes.add("A P5 cost differs from the QuickBooks budget. P5 overrides are preserved.");continue;
       }
       hit.cost=b.cost;hit.source+=" · QuickBooks budget";
     }
   }
 }
 if(native&&!locked)notes.add("The linked budget is a draft or archived. Excluded from committed figures.");
 const priced=lines.slice();
 if(docs.some(d=>d.txn_type==="Estimate"&&unpack(d.raw.Line??[]).some(l=>l.CostAmount===0)))notes.add("QuickBooks returned zero cost fields. These are treated as unverified.");
 const invoices=docs.filter(d=>d.txn_type==="Invoice"||d.txn_type==="CreditMemo");
 let billed=0,received=0,outstanding=0,credits=0;
 const receipts=docs.filter(d=>d.txn_type==="Payment");
 let unapplied=0;
 for(const p of receipts)unapplied+=cash(p.raw.UnappliedAmt);
 const summary:{id:string;doc:string;total:number;open:number;received:number;type:string}[]=[];
 for(const d of invoices){
   const credit=d.txn_type==="CreditMemo",total=cash(d.total),open=credit?0:cash(d.balance);
   const rows=sales(d);
   if(!rows.length&&total===0)continue;
   const linked=receipts.flatMap(p=>p.raw.Line??[]).filter(l=>l.LinkedTxn?.some(t=>t.TxnType==="Invoice"&&t.TxnId===d.qbo_id));
   const settlement=Math.max(0,total-open);
   const paid=credit?0:linked.length?Math.min(settlement,linked.reduce((n,l)=>n+cash(l.Amount),0)):invoices.some(x=>x.txn_type==="CreditMemo")?0:settlement;
   if(!credit&&settlement!==paid)notes.add("Invoice adjustments or credits require review. Only identifiable receipts are included.");
   if(credit)credits+=total;
   else {billed+=total;received+=paid;outstanding+=open}
   summary.push({id:d.qbo_id,doc:d.doc_number||d.qbo_id,type:d.txn_type,total:credit?-total:total,received:paid,open});
   const amounts=rows.map(({v})=>v.price??0);
   const applied=allocate(amounts,total,paid),due=allocate(amounts,total,open);
   for(const [{l,v},i] of rows.map((x,i)=>[x,i] as const)){
     const ref=l.LinkedTxn?.find(t=>t.TxnType==="Estimate"&&t.TxnLineId);
     const hit=ref?one(priced.filter(x=>x.docId===ref.TxnId&&x.lineId===String(ref.TxnLineId))):match(priced,v.item,v.detail);
     const row=hit??{...v,price:null,cost:null};
     if(!hit)lines.push(row);
     row.billed+=amounts[i]*(credit?-1:1);
     row.collected+=applied[i];row.open+=due[i];
     row.allocated ||= rows.length>1&&paid>0&&paid<total;
     row.bills.push({type:d.txn_type,id:d.qbo_id,doc:d.doc_number??d.qbo_id,amount:amounts[i]*(credit?-1:1),label:v.detail});
   }
 }
 const loose:CostRow[]=[];
 for(const c of costs){
   const row=(c.match.lineId?localRows.get(c.match.lineId):null)??match(priced,c.itemId??"",c.description??c.itemName??"",c.accountId??"");
   if(!row){loose.push(c);continue}
   row.costs.push(c);row.paid+=cash(c.paid);row.actual+=cash(c.paid)+cash(c.unpaid);row.committed+=cash(c.committed);
 }
 for(const r of lines){
   r.complete ||= finished;
   const floor=r.actual+r.committed;
   r.projection=r.complete?floor:r.cost!=null||r.target!=null?Math.max(floor,r.target??r.cost??0):null;
 }
 const known=priced.filter(r=>r.cost!=null),budget=known.reduce((n,r)=>n+r.cost!,0);
 const complete=known.length>0&&known.length===priced.length&&budget>0&&
  !docs.some(d=>d.raw.CurrencyRef?.value&&d.raw.CurrencyRef.value!=="USD")&&
  (!native||native.archived||native.state!=="LOCKED"||Date.now()-Date.parse(native.updated)<36*3600000);
 const unmatched=lines.length-priced.length;
 if(unmatched&&priced.length)notes.add("Separate invoice lines have no unique estimate match. They are included in billing only.");
 if(loose.length)notes.add("Some costs have no unique line match. Job totals include them. Individual margins may change.");
 if(known.length!==priced.length||!known.length||!budget)notes.add("Project cost data is incomplete. Client prices cannot establish a cost budget.");
 if(lines.some(x=>x.allocated))notes.add("Partial receipts and balances are split proportionally across invoice lines. These are allocations.");
 if(docs.some(d=>d.raw.CurrencyRef?.value&&d.raw.CurrencyRef.value!=="USD"))notes.add("Check currency before relying on this job.");
 const totalPrice=accepted.reduce((n,d)=>n+cash(d.total),0);
 const projected=complete?priced.reduce((n,r)=>n+(r.projection??0),0)+loose.reduce((n,c)=>n+cash(c.paid)+cash(c.unpaid)+cash(c.committed),0):null;
 return {lines,quotes,notes:[...notes],budget,complete,known:known.length,unmatched,loose,unapplied,price:totalPrice,billed,credits,received,outstanding,summary,projected,native};
}

