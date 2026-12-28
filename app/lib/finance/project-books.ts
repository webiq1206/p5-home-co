/** All calculations here are in integer cents. Never infer a cost from a client price. */
import {costCents} from "./qbo/cost-amount.ts";
import {createHash} from "node:crypto";
import type { CostRow, BudgetLineView } from "./dashboard.ts";

type Ref = {value?:string; name?:string};
type Numeric=number|string|null;
type Markup={Percent?:Numeric};
type Detail = { ItemRef?:Ref; Qty?:Numeric; UnitPrice?:Numeric; UnitCostPrice?:Numeric; CostAmount?:Numeric; MarkupInfo?:Markup; Line?:RawLine[] };
type RawLine = {
  Id?:string; DetailType?:string; Description?:string; Amount?:number; CostAmount?:Numeric; MarkupInfo?:Markup;
  SalesItemLineDetail?:Detail; GroupLineDetail?:Detail;
  LinkedTxn?:{TxnId?:string; TxnType?:string; TxnLineId?:string}[];
};
export type SalesDoc = {
  txn_type:string; qbo_id:string; doc_number:string|null; total:string|null; balance:string|null;
  raw:{PrivateNote?:string; CustomerMemo?:{value?:string}; Line?:RawLine[]; ProjectRef?:Ref; TxnStatus?:string; TotalCostAmount?:Numeric;
    Deposit?:number; UnappliedAmt?:number; CurrencyRef?:Ref; BudgetRef?:Ref; ProjectBudgetRef?:Ref;
    LinkedTxn?:{TxnId?:string;TxnType?:string}[]};
};
export type BudgetItem = {key:string; label:string; item:string; account:string; cost:number|null; price:number|null; budgetItemName?:string; budgetUnit?:number|null; budgetQty?:number|null};
export type NativeBudget = {id:string; project:string; state:string; items:BudgetItem[]; updated:string; archived?:boolean};
type Source = {type:string; id:string; doc:string; amount:number; label:string};
export type Item = BudgetItem & {
  nativeKey?:string;
  itemName:string; estimateUnit:number|null; estimateCost:number|null; reportedMarkup:number|null;
  costCheck:string; division:string;
  source:string; docId:string; lineId:string; code:string; quantity:number|null; rate:number|null; detail:string;
  billed:number; collected:number; open:number; allocated:boolean; costs:CostRow[]; bills:Source[]; complete:boolean;
  actual:number; committed:number; paid:number; projection:number|null; target:number|null;
};
const decimal=(v:unknown):number|null=>{
 if(typeof v!=="number"&&(typeof v!=="string"||!/^[-+]?(?:\d+\.?\d*|\.\d+)$/.test(v.trim())))return null;
 const n=Number(v);
 return Number.isFinite(n)&&Math.abs(n)<Number.MAX_SAFE_INTEGER/100?n:null;
};
const divOf=(s:string)=>s.match(/(?:^|:)\s*Div(?:ision)?\.?\s*(0\d|1\d|2[0-3])\b/i)?.[1]??"";
const cents=(v:unknown)=>v===null||v===undefined||v===""||!Number.isFinite(Number(v))?null:Math.round(Number(v)*100);
const cash=(v:unknown)=>cents(v)??0;
const normalize=(s:string)=>s.toLowerCase().replace(/\s+/g," ").trim();
const codeOf=(s:string)=>s.match(/\b\d{2}[-. ]\d{2}[-. ]\d{2}\b/)?.[0]?.replace(/[. ]/g,"-")??"";
function empty(b:BudgetItem,source:string):Item {
  return {...b,source,itemName:"",estimateUnit:null,estimateCost:null,reportedMarkup:null,costCheck:"",division:divOf(b.budgetItemName??"")||divOf(b.label),docId:"",lineId:"",code:codeOf(b.label),quantity:null,rate:null,detail:"",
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
  const qty=decimal(d?.Qty);
  const estimate=doc.txn_type==="Estimate";
  const unit=estimate?decimal(d?.UnitCostPrice):null;
  const outer=estimate?cents(decimal(l.CostAmount)):null;
  const nested=estimate?cents(decimal(d?.CostAmount)):null;
  const total=outer||nested||null;
  // Multiply the original unit amount before rounding. Never backsolve costs from sales or markup.
  const product=qty!==null&&unit!==null?costCents(d?.UnitCostPrice,d?.Qty):null;
  const differentTotals=!!outer&&!!nested&&outer!==nested;
  const conflict=differentTotals||total!==null&&product!==null&&product!==0&&Math.abs(total-product)>1;
  const cost=conflict?null:total||product||null;
  const v=empty({key:doc.txn_type+":"+doc.qbo_id+":"+i,label:label.split("\n")[0].slice(0,165),item:d?.ItemRef?.value??"",account:"",
   cost:cost===0?null:cost,price:l.Amount==null?null:amount(l)},name);
  v.detail=label;v.code=codeOf(label);v.lineId=String(l.Id??"");v.docId=doc.qbo_id;v.quantity=qty;v.rate=cents(d?.UnitPrice);
  v.itemName=d?.ItemRef?.name??"";
  v.division=divOf(v.itemName)||v.division||v.code.slice(0,2);
  v.estimateUnit=unit;v.estimateCost=total||product||null;
  v.reportedMarkup=estimate?decimal(d?.MarkupInfo?.Percent??l.MarkupInfo?.Percent):null;
  if(conflict)v.costCheck=differentTotals?"The two QuickBooks line cost fields differ. Check the estimate.":"Unit cost times quantity differs from the line cost. Check the estimate.";
  return {v,l};
 });
 const diff=cash(doc.total)-rows.reduce((a,b)=>a+(b.v.price??0),0);
 if(diff)rows.push({v:{...empty({key:name+":other",item:"",account:"",label:"Tax, discounts or other adjustments",price:diff,cost:null},name),docId:doc.qbo_id},l:{}});
 return rows;
}
// A pending estimate can carry one combined construction allowance. Keep
// that total separate from accepted contracts and never add it to its lines.
function pendingQuote(doc:SalesDoc,repeated:boolean){
 const rows=sales(doc);
 const lines=rows.map(r=>r.v);
 const project=doc.raw.ProjectRef?.value??"";
 const total=cash(doc.total);
 const header=cents(decimal(doc.raw.TotalCostAmount));
 const sum=lines.reduce((n,v)=>n+(v.cost??0),0);
 const ids=lines.map(v=>v.lineId).filter(Boolean);
 const invalid=(v:unknown)=>v!=null&&(decimal(v)??-1)<0;
 const invalidAmount=(v:unknown)=>invalid(v)||v!=null&&decimal(v)!==cash(v)/100;
 const malformed=rows.some(({l,v})=>{
   const d=l.SalesItemLineDetail;
   const unit=decimal(d?.UnitCostPrice);
   const qty=decimal(d?.Qty);
   return !!v.costCheck||[l.CostAmount,d?.CostAmount].some(invalidAmount)||invalid(d?.UnitCostPrice)||
     unit!==null&&unit>0&&(qty===null||qty<=0||costCents(d?.UnitCostPrice,d?.Qty)!==v.cost);
 });
 // QuickBooks can omit all line costs while supplying a valid total. Once
 // line amounts are present, don't use a partial set or disagreeing totals.
 const complete=lines.every(v=>v.price!==null&&v.key.startsWith("Estimate:")&&(v.price<=0||v.cost!==null));
 const budgetConflict=repeated||!doc.qbo_id||invalidAmount(doc.total)||total<=0||
   !!doc.raw.CurrencyRef?.value&&doc.raw.CurrencyRef.value!=="USD"||
   ids.length!==new Set(ids).size||invalidAmount(doc.raw.TotalCostAmount)||malformed||
   !Number.isSafeInteger(sum)||sum>0&&(!complete||header!==null&&header!==sum);
 const budget=budgetConflict?null:header||sum||null;
 return {id:doc.qbo_id,doc:doc.doc_number||doc.qbo_id,total,lines,project,budget,budgetConflict};
}
const one=<T>(a:T[])=>a.length===1?a[0]:undefined;
function match(list:Item[],item:string,description:string,account="",code=codeOf(description)){
 const byCode=code?list.filter(v=>v.code===code):[];
 const byId=item?list.filter(v=>v.item===item):[];
 if(byCode.length===1){
   const hit=byCode[0];
   if(item&&hit.item&&item!==hit.item)return;
   return hit;
 }
 if(byId.length===1){
   const hit=byId[0];
   if(code&&hit.code&&code!==hit.code)return;
   return hit;
 }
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
 return account?one(list.filter(v=>v.account===account&&(!item||!v.item||v.item===item)&&(!code||!v.code||v.code===code))):undefined;
}
/** Allocate a partial payment proportionally, rounding cumulative shares so every invoice balances. */
export function allocate(lines:number[],total:number,received:number){
 let current=0,prior=0;
 return lines.map(value=>{
   current+=value;
   // Construction invoices can exceed the exact range for a cents product.
   // Round the cumulative fraction once. Ties round toward positive infinity.
   let next=0;
   if(total&&[current,received,total].every(Number.isSafeInteger)){
     const divisor=BigInt(Math.abs(total));
     const product=BigInt(current)*BigInt(received)*BigInt(Math.sign(total));
     const numerator=product*BigInt(2)+divisor;
     const denominator=divisor*BigInt(2);
     next=Number(numerator/denominator-(numerator%denominator<BigInt(0)?BigInt(1):BigInt(0)));
   }else if(total)next=Math.round(current*received/total);
   const share=next-prior;prior=next;return share;
 });
}
// Invalidate manual matches when the corresponding source changes.
const fingerprint=(...fields:unknown[])=>createHash("sha256").update(JSON.stringify(fields)).digest("hex");
export function projectBooks(docs:SalesDoc[],costs:CostRow[],local:BudgetLineView[],native:NativeBudget|null=null,finished=false,choices:Record<string,string>={},providerCosts=false){
 const notes=new Set<string>();
 const unique=new Map<string,SalesDoc>();
 const repeatedEstimates=new Set<string>();
 const estimatesSeen=new Set<string>();
 let duplicateConflict=false;
 for(const doc of docs){
   if(doc.txn_type==="Estimate"){
     if(estimatesSeen.has(doc.qbo_id))repeatedEstimates.add(doc.qbo_id);
     estimatesSeen.add(doc.qbo_id);
   }
   const key=doc.txn_type+":"+doc.qbo_id+(doc.txn_type==="Estimate"&&doc.raw.TxnStatus==="Pending"?":quote":"");
   const prior=unique.get(key);
   if(!prior){unique.set(key,doc);continue}
   if(JSON.stringify(prior)!==JSON.stringify(doc))duplicateConflict=true;
   notes.add("Repeated QuickBooks document. Counted once. Check the source and sync again.");
 }
 docs=[...unique.values()];
 const accepted=docs.filter(d=>d.txn_type==="Estimate"&&["Accepted","Closed"].includes(d.raw.TxnStatus??""));
 const quotes=docs.filter(d=>d.txn_type==="Estimate"&&d.raw.TxnStatus==="Pending").map(d=>pendingQuote(d,repeatedEstimates.has(d.qbo_id)));
 const estimates=accepted.map(doc=>{
   const rows=sales(doc).map(({v})=>v);
   const header=cents(decimal(doc.raw.TotalCostAmount));
   const sum=rows.reduce((n,v)=>n+(v.cost??0),0);
   const priced=rows.filter(v=>v.price!==null&&v.price>0);
   const covered=priced.filter(v=>v.cost!==null).length;
   const conflict=rows.some(v=>!!v.costCheck)||(header!==null&&header>0&&header!==sum);
   if(conflict)notes.add("QuickBooks estimate costs do not reconcile. Review the unit, line and estimate totals.");
   // Capture the original evidence before any P5 overrides or locked budget
   // amounts are applied. A balancing row is not a verified price line.
   const project=doc.raw.ProjectRef?.value??"";
   const prices=decimal(doc.total)!==null&&rows.length>0&&rows.every(v=>v.price!==null&&v.key.startsWith("Estimate:"));
   return {rows,header,sum,conflict,covered,count:priced.length,id:doc.qbo_id,doc:doc.doc_number||doc.qbo_id,project,prices};
 });
 const lines:Item[]=estimates.flatMap(d=>d.rows);
 const localRows=new Map<number,Item>();
 for(const l of local){
   const label=l.scope||l.title;
   const hit=match(lines,"",label,"",l.costCode??"");
   if(providerCosts&&!hit)continue;
   const row=hit??empty({key:"local:"+l.id,label:l.title,item:"",account:"",price:cash(l.price),cost:null},"P5 budget");
   if(!hit){row.detail=label;row.code=l.costCode??"";if(accepted.length)row.price=null;lines.push(row)}
   if(!providerCosts&&l.budget!=null){row.cost=cash(l.budget);row.source+=" · P5 cost"}
   row.target=cents(l.projectedEntry);row.complete=l.progress==="complete";
   localRows.set(l.id,row);
 }
 const fresh=!!native&&Date.now()-Date.parse(native.updated)<36*3600000;
 const locked=native?.state==="LOCKED"&&!native.archived&&fresh;
 const nativeCost=new Set<Item>();
 // Do not splice an incomplete external budget into an otherwise reconciled estimate.
 const usable=locked&&native.items.length>0&&native.items.every(b=>b.cost!==null||b.price!==null);
 if(locked&&!usable)notes.add("The locked project budget has incomplete items. Check the budget connection and cost lines.");
 if(native&&usable){
   const mapped=new Set<Item>();
   for(const b of native.items){
     const candidates=lines.filter(x=>!x.key.startsWith("budget:"));
     const candidate=match(candidates,b.item,b.label,b.account);
     const hit=candidate&&(!b.item||!candidate.item||candidate.item===b.item)?candidate:undefined;
     if(!hit||mapped.has(hit)){
       const entry=empty(b,"QuickBooks budget "+native.id);entry.itemName=b.budgetItemName??"";
       lines.push(entry);if(b.cost!==null)nativeCost.add(entry);continue;
     }
     mapped.add(hit);hit.account=b.account;
     hit.division ||= divOf(b.budgetItemName??"");hit.budgetUnit=b.budgetUnit;hit.budgetQty=b.budgetQty;
     if(b.price!=null&&hit.price==null)hit.price=b.price;
     if(b.cost!=null){
       if(!providerCosts&&localRows.size&&[...localRows.values()].includes(hit)&&hit.cost!=null&&hit.cost!==b.cost){
         notes.add("A P5 cost differs from the QuickBooks budget. P5 overrides are preserved.");continue;
       }
       nativeCost.add(hit);hit.cost=b.cost;hit.nativeKey=b.key;hit.source+=" · QuickBooks budget";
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
     const refs=l.LinkedTxn?.filter(t=>t.TxnType==="Estimate")??[];
     const ref=one(refs);
     // A combined invoice can cover multiple estimates. Never pick its first
     // link, or fall back to a matching label on an unrelated estimate.
     const auto=!refs.length?match(priced,v.item,v.detail):ref?.TxnId&&ref.TxnLineId?
       one(priced.filter(x=>x.docId===ref.TxnId&&x.lineId===String(ref.TxnLineId))):undefined;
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
 const independent=!!(locked&&(providerCosts||!local.length)&&nativeCost.size&&native!.items.every(b=>b.cost!==null||b.price!==null));
 const known=independent?[...nativeCost]:priced.filter(r=>r.cost!=null);
 // A local projection or completion flag may only follow a unique cost row.
 // Leave the worksheet projection intact if a rename, split or changed budget
 // broke that relationship. Never attach two overrides to one allowance.
 const assigned=[...localRows.values()];
 const reviewOverrides=providerCosts&&local.some(l=>{
   if(l.projectedEntry==null&&l.progress!=="complete"&&!l.costs?.length)return false;
   const row=localRows.get(l.id);
   return !row||!known.includes(row)||assigned.filter(r=>r===row).length!==1;
 });
 if(reviewOverrides)notes.add("Match the saved cost adjustments and completed work to the updated QuickBooks lines.");
 const budget=known.reduce((n,r)=>n+r.cost!,0);
 const balanced=estimates.every(d=>!d.conflict);
 const complete=!duplicateConflict&&(!locked||usable)&&known.length>0&&(independent||(balanced&&priced.every(x=>x.cost!==null||
    (x.key.startsWith("Estimate:")&&x.price!==null&&x.price<=0&&estimates.some(e=>e.id===x.docId&&e.header===e.sum&&e.sum>0)))))&&budget>0&&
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
 // On jobs with a P5 worksheet, unmatched charges have always been in
 // addition to the outstanding line forecasts. Count each such charge once.
 const coveredCosts=new Set(known.flatMap(r=>r.costs));
 const extra=providerCosts&&local.length?costs.reduce((n,c)=>coveredCosts.has(c)?n:n+cash(c.paid)+cash(c.unpaid)+cash(c.committed),0):0;
 const projected=complete?Math.max(minimum,known.reduce((n,r)=>n+(r.projection??0),extra)):null;
 const divisions=[...new Set(priced.map(v=>v.division).filter(Boolean))].sort().map(division=>{
   const list=priced.filter(v=>v.division===division);
   const source=independent?list.filter(v=>nativeCost.has(v)):list;
   const price=list.reduce((n,v)=>n+(accepted.length&&!v.key.startsWith("Estimate:")?0:v.price??0),0);
   const cost=(!locked||usable)&&(!native||native.state!=="LOCKED"||native.archived||fresh)&&source.length&&source.every(v=>v.cost!==null)&&(!independent||list.every(v=>nativeCost.has(v)))&&
     (balanced||independent)?source.reduce((n,v)=>n+v.cost!,0):null;
   return {division,price,cost,actual:list.reduce((n,v)=>n+v.actual,0),committed:list.reduce((n,v)=>n+v.committed,0)};
 });
 return {divisions,independent,reviewOverrides,estimates:estimates.map(({id,doc,project,header,sum,conflict,covered,count,prices})=>({id,doc,project,header,sum,conflict,covered,count,prices})),lines,quotes,targets,review,notes:[...notes],budget,complete,known:known.length,unmatched,loose,unapplied,deposits,price:totalPrice,billed,credits,received,outstanding,summary,projected,native};
}

