import {rgb} from 'pdf-lib';
import {buildEstimateDocument,SERVICE_TITLE,estimateReference,type EstimateBrand,type EstimateDocument,type EstimateIssue} from './estimateDocument.ts';
import {clean,openSheet,wrap} from './estimatePdf.ts';
import {suppressSyntheticEstimateNotifications} from './estimatorNotifications.ts';
import {cabinetSourceNote} from './cabinetSource.ts';
/**
 * The internal estimate record, in the template the owner approved on 4 December 2026 (the Scopes
 * internal pricing PDF): every priced line with our cost and the client price, a total per trade and
 * for the job, the margin, the price build-up and what is still open. Internal numbers only live
 * here, never in a customer channel.
 *
 * What it drops: the full calculation trace, policy snapshots, evidence prose and repeated warnings.
 * The saved record keeps all of it for the admin screen.
 */
export interface AdminSummary {
  doc:EstimateDocument;status:string;released:boolean;
  build:[string,string][];contractPrice:string;customerPrice:string;
  trades:{trade:string;lines:number;cost:string;share:string}[];
  /** price, unitPrice and margin are '' when the saved line carries no client price. */
  lines:{item:string;qty:string;unitCost:string;cost:string;basis:string;trade:string;unitPrice:string;price:string;margin:string;costValue:number;priceValue:number|null}[];
  checks:string[];notPriced:string[];reviewNotes:string[];
}
const money=(n:unknown,cents=false)=>typeof n==='number'&&Number.isFinite(n)?new Intl.NumberFormat('en-US',{style:'currency',currency:'USD',minimumFractionDigits:cents?2:0,maximumFractionDigits:cents?2:0}).format(n):'Not available';
const pct=(n:unknown)=>typeof n==='number'&&Number.isFinite(n)?`${(n*100).toFixed(1)}%`:'';
const TRADE_LABEL=(s:string)=>s.replace(/([a-z])([A-Z])/g,'$1 $2').replace(/-/g,' ').replace(/^./,c=>c.toUpperCase());
/** The book code or source kind of a priced line, in a few characters. */
function basisOf(line:any):string{
  const ref=String(line?.evidence?.reference||'');
  const code=ref.match(/PB-L-[0-9a-f]{6,}|PB-\d\d-\d\d(?:-\d\d)?(?:-[A-Z0-9]+)?/)?.[0];
  if(code)return code.startsWith('PB-L-')?`${code} (learned)`:code;
  const basis=String(line?.estimatingBasis||line?.evidence?.basis||'');
  return ({'sourced-market-average':'Market allowance','regional-planning-average':'Regional allowance','owner-average-cost':'Owner average','owner-estimating-schedule':'Owner schedule','historical-cost-budget':'Historical','written-quote':'Written quote'} as Record<string,string>)[basis]||basis||'Unstated';
}
/** Per-line warnings repeat one message for many lines; group them by kind with a count. */
export function groupedChecks(warnings:unknown):string[]{
  const groups=new Map<string,{severity:string;text:string;count:number}>();
  for(const w of Array.isArray(warnings)?warnings as {code?:string;severity?:string;message?:string}[]:[]){
    const text=clean(String(w?.message||w?.code||'Review')).replace(/^[\w.:-]+:\s+(?=[a-z])/i,'').replace(/\s+/g,' ').trim();
    const key=`${w?.code||text}|${w?.severity||'review'}`;
    const g=groups.get(key);if(g)g.count++;else groups.set(key,{severity:String(w?.severity||'review'),text,count:1});
  }
  return [...groups.values()].sort((a,b)=>(a.severity==='block'?0:1)-(b.severity==='block'?0:1)||b.count-a.count)
    .map(g=>`${g.severity==='block'?'Blocking':'Review'}${g.count>1?` (${g.count} lines)`:''}: ${g.text.length>150?g.text.slice(0,147).replace(/\s+\S*$/,'')+'...':g.text}`);
}
/** The finish basis in the team's words; the customer copy says "selected by you". */
export const adminBasis=(doc:EstimateDocument)=>doc.finish.basis.replace(/^Basis:\s*/,'').replace(/\..*$/,'').replace(/\bby you\b/,'by the customer').replace(/\byou uploaded\b/,'the customer uploaded');
export function buildAdminSummary(input:{id:string;record:any;brand:EstimateBrand;submittedAt?:string|null;legalLine?:string}):AdminSummary{
  const r=input.record||{};
  const issue:Partial<EstimateIssue>=r.customer?.issue||{service:String(r.service||r.scope?.answers?.service||''),contact:r.contact,location:String(r.scope?.answers?.location||''),address:String(r.scope?.answers?.address||'')};
  const doc=buildEstimateDocument({id:input.id,result:r.customer||{range:null},brand:input.brand,issue:{...issue,contact:issue.contact||r.contact},submittedAt:input.submittedAt||null,legalLine:input.legalLine});
  if(!doc.title||doc.title==='Project estimate')doc.title=SERVICE_TITLE[String(r.service||'')]||doc.title;
  const released=r.publishable===true&&Boolean(doc.total);
  const blocking=(Array.isArray(r.warnings)?r.warnings:[]).filter((w:any)=>w?.severity==='block').length;
  const contingencyRate=typeof r.contingencyRate==='number'&&r.contingency>0?` (${pct(r.contingencyRate)})`:'';
  const overhead=r.allocationDollars?.overhead;
  const ohp=typeof r.contractPrice==='number'&&typeof r.riskAdjustedDirectCost==='number'&&r.contractPrice>0?(r.contractPrice-r.riskAdjustedDirectCost)/r.contractPrice:undefined;
  // Our own hours at their cost (owner, 8 December 2026). Overhead then leaves owner salaries out, so they count once.
  const own=r.ownerLabor&&typeof r.ownerLabor.cost==='number'&&r.ownerLabor.cost>0?r.ownerLabor:null;
  const target=typeof r.targetOperatingProfit==='number'?` (${pct(r.targetOperatingProfit)} target)`:'';
  const build:[string,string][]=((own?[
    ['Direct project cost, outside our own hours',money(r.directCost)],
    [`Our own hours (${Number(own.hours).toLocaleString('en-US',{maximumFractionDigits:2})} at ${money(own.hourCost,true)}, billed ${money(own.billed)})`,money(own.cost,true)],
    ['Contingency'+contingencyRate,money(r.contingency)],
    [`Overhead without owner salaries (${pct(own.overheadRate)} of the price)`,money(own.overhead)],
    [`Profit after overhead${target}`,`${money(own.netProfit)} (${pct(own.netMargin)})`],
    ...(typeof own.netAfterAllOwnerPay==='number'?[["Owner pay these hours do not carry (rest of this job's share)",money(own.ownerPayNotOnJob,true)],['Left after all owner pay',`${money(own.netAfterAllOwnerPay)} (${pct(own.marginAfterAllOwnerPay)})`]]:[]),
  ]:[
    ['Direct project cost',money(r.directCost)],
    ['Contingency'+contingencyRate,money(r.contingency)],
    ['Overhead recovery',money(overhead)],
    [`Operating profit${target}`,money(r.operatingProfit)],
    ['Overhead and profit share of price',ohp===undefined?'':pct(ohp)],
  ]) as [string,string][]).filter(([,v])=>v&&v!=='Not available');
  const lines:any[]=Array.isArray(r.lines)?r.lines:[];
  const byTrade=new Map<string,{lines:number;cost:number}>();
  for(const l of lines){const t=String(l.trade||TRADE_LABEL(String(l.category||'Other')));const g=byTrade.get(t)||{lines:0,cost:0};g.lines++;g.cost+=Number(l.cost)||0;byTrade.set(t,g);}
  const direct=Number(r.directCost)||[...byTrade.values()].reduce((t,g)=>t+g.cost,0);
  const confirmRows=doc.assumptionRows.find(([k])=>k==='To confirm')?.[1]||[];
  const carriedOut=confirmRows.filter(c=>/: not priced yet; we will quote it after a site visit.$/.test(c)).map(c=>c.replace(/: not priced yet; we will quote it after a site visit.$/,''));
  const holding=released?[]:((Array.isArray(r.missingInformation)?r.missingInformation:[]) as unknown[]).map(i=>clean(String(i))).filter(i=>i.length>40);
  const notPriced=[...new Set([...carriedOut,...holding])].filter(Boolean).slice(0,12);
  const reviewNotes:string[]=[...new Set<string>(((Array.isArray(r.scopePricing?.issues)?r.scopePricing.issues:[]) as unknown[]).map(i=>clean(String(i))))].filter(i=>i&&!notPriced.includes(i)).slice(0,6);
  return {
    // Publishable means the saved range can be shown. It does not prove a
    // customer email, staff email or CRM delivery occurred. Historical sends
    // remain represented by their outbox receipts, including synthetic tests.
    doc,released,status:released?`${suppressSyntheticEstimateNotifications(r)?'Synthetic test range':'Preliminary range'} saved; delivery tracked separately`:doc.total?`Customer price saved; ${blocking} blocking check${blocking===1?'':'s'} to clear before a firm proposal`:`Withheld from the customer${blocking?`: ${blocking} blocking check${blocking===1?'':'s'}`:''}`,
    build,contractPrice:money(r.contractPrice),customerPrice:doc.total?.amount||'Not released',
    trades:[...byTrade.entries()].sort((a,b)=>b[1].cost-a[1].cost).map(([trade,g])=>({trade,lines:g.lines,cost:money(g.cost),share:direct>0?`${Math.round(g.cost/direct*100)}%`:''})),
    lines:lines.map(l=>{const cost=Number(l.cost)||0,price=typeof l.sellingAmount==='number'&&Number.isFinite(l.sellingAmount)?l.sellingAmount as number:null;
      const words=clean(String(l.description||'')).replace(/\s+/g,' ');
      return {item:words.length>160?`${words.slice(0,157).replace(/\s+\S*$/,'')}...`:words,qty:`${Number(l.quantity).toLocaleString('en-US')} ${l.unit||''}`.trim(),unitCost:money(l.unitCost,true),cost:money(l.cost,true),basis:basisOf(l),
        trade:String(l.trade||TRADE_LABEL(String(l.category||'Other'))),unitPrice:price===null?'':money(typeof l.sellingUnitPrice==='number'?l.sellingUnitPrice:price/(Number(l.quantity)||1),true),price:price===null?'':money(price,true),
        margin:price===null||price<=0?'':pct((price-cost)/price),costValue:cost,priceValue:price};}),
    // Internal only (owner, 5 December 2026): cabinetry not yet on a ProCraft quote.
    checks:[...groupedChecks(r.warnings),...[cabinetSourceNote(lines.map(l=>({code:String(l.code||l.rateCode||l.sourceCode||''),text:`${l.trade||l.category||''} ${l.description||''}`,supplier:String(l.supplier||'')})))].filter((n):n is string=>Boolean(n)).map(n=>`Review: ${n}`)],
    // Owner report 2026-09-22: 'Not priced' listed every remark the pricing check made, so fully priced
    // estimates looked full of unpriced work. It now lists only work that is truly outside the total (carried
    // out, or holding a withheld estimate); the check's remarks are review notes.
    notPriced,reviewNotes,
  };
}
/** Our cost, the client price and the margin of a group of lines; the price is '' unless every line has one. */
function groupTotals(lines:AdminSummary['lines']):{cost:string;price:string;margin:string}{
  const cost=lines.reduce((t,l)=>t+l.costValue,0);
  if(lines.some(l=>l.priceValue===null))return {cost:money(cost,true),price:'',margin:''};
  const price=lines.reduce((t,l)=>t+(l.priceValue as number),0);
  return {cost:money(cost,true),price:money(price,true),margin:price>0?pct((price-cost)/price):''};
}
export async function renderAdminPdf(s:AdminSummary):Promise<Buffer>{
  const doc=s.doc;const sh=await openSheet(doc.brand);
  const {left:L,right:R}=sh;
  const alert=rgb(.62,.2,.14),alertTint=rgb(.98,.93,.91);
  sh.header('Internal pricing',
    [['Prepared for',[doc.customer.name,doc.customer.email,doc.customer.phone]],['Job site',doc.location.length?doc.location:['Not stated']]],
    [['Project',[doc.title,doc.projectName]],['Date',[doc.issuedLabel]],['Estimate',[doc.reference]],['Finish',[`${doc.finish.name} (${adminBasis(doc)})`]]],alert);
  sh.shade(22);sh.text('INTERNAL ESTIMATE RECORD. For the team only: this file shows our costs and margin. Do not send it to the customer.',L+8,{size:8.5,bold:true,color:alert});sh.y-=26;
  // Status: green-free on purpose; withheld reads in a soft red tint.
  sh.shade(22,s.released?sh.band:alertTint);sh.text(s.status,L+8,{size:9.5,bold:true,color:s.released?sh.ink:alert});sh.y-=28;

  // Columns: line | qty | our unit cost | our cost | client unit price | client price | margin
  if(s.lines.length){
    const X={qty:312,ucost:366,cost:424,uprice:478,price:534,margin:R},DESC=216;
    const cell=(t:string,right:number,bold=false)=>sh.text(t||'-',0,{size:8.5,bold,right});
    const head=()=>{const o={size:7,bold:true,color:sh.muted};
      sh.text('LINE',L,o);sh.text('QTY',0,{...o,right:X.qty});sh.text('OUR UNIT',0,{...o,right:X.ucost});sh.text('OUR COST',0,{...o,right:X.cost});
      sh.text('CLIENT UNIT',0,{...o,right:X.uprice});sh.text('CLIENT PRICE',0,{...o,right:X.price});sh.text('MARGIN',0,{...o,right:X.margin});
      sh.y-=5;sh.rule();sh.y-=12;};
    const figures=(t:{cost:string;price:string;margin:string})=>{cell(t.cost,X.cost,true);cell(t.price,X.price,true);cell(t.margin,X.margin,true);};
    sh.heading(`Line items (${s.lines.length})`);head();sh.repeat=head;
    const trades=[...new Set(s.lines.map(l=>l.trade))];
    for(const trade of trades){
      const group=s.lines.filter(l=>l.trade===trade);
      sh.need(40);sh.text(trade,L,{size:9,bold:true});sh.y-=14;
      for(const l of group){
        const title=wrap(l.item,sh.regular,8.5,DESC),notes=wrap(l.basis,sh.regular,7,DESC);
        sh.need(11*title.length+9*notes.length+6);
        title.forEach((line,i)=>{sh.text(line,L,{size:8.5});
          if(i===0){cell(l.qty,X.qty);cell(l.unitCost,X.ucost);cell(l.cost,X.cost);cell(l.unitPrice,X.uprice);cell(l.price,X.price);cell(l.margin,X.margin);}
          sh.y-=11;});
        for(const line of notes){sh.text(line,L,{size:7,color:sh.muted});sh.y-=9;}
        sh.y-=4;
      }
      sh.need(18);sh.rule();sh.y-=12;sh.text(`${trade} total`,L,{size:8.5,bold:true});figures(groupTotals(group));sh.y-=18;
    }
    sh.need(24);sh.rule(sh.ink);sh.y-=14;sh.text('All lines total',L,{bold:true});figures(groupTotals(s.lines));sh.y-=22;sh.repeat=null;
  }

  sh.heading('Totals and margin');
  const row=(k:string,v:string,bold=false)=>{sh.need(15);sh.text(k,L,{size:10,bold});sh.text(v,0,{size:10,bold,right:R});sh.y-=15;};
  for(const [k,v] of s.build)row(k,v);
  row('Contract price',s.contractPrice,true);
  row(`Customer ${doc.priceKind==='range'?'range':'price'}${doc.status==='partial'?' (partial)':''}`,s.customerPrice,true);
  sh.y-=6;

  const bullets=(title:string,items:string[],color?:(item:string)=>typeof alert|undefined,size=9)=>{if(!items.length)return;sh.heading(title);
    for(const item of items)sh.list([item],{size,color:color?.(item)});sh.y-=6;};
  bullets('Checks before a firm proposal',[...s.checks.slice(0,14),...(s.checks.length>14?[`${s.checks.length-14} more in the admin record.`]:[])],c=>/^Blocking/.test(c)?alert:undefined);
  const confirm=doc.assumptionRows.find(([k])=>k==='To confirm')?.[1]||[];
  const toConfirm=confirm.filter(c=>!/: not priced yet; we will quote it after a site visit.$/.test(c));
  bullets(`Not priced (${s.notPriced.length})`,s.notPriced,()=>alert);
  bullets('Customer to confirm',toConfirm.slice(0,10));
  bullets('Review notes from the pricing check',s.reviewNotes,()=>sh.muted,8.5);
  bullets('Not included, as shown to the customer',doc.exclusions.slice(0,10));

  sh.pdf.setTitle(`${doc.brand.name} internal estimate record ${doc.reference}`);sh.pdf.setAuthor(doc.brand.name);sh.pdf.setSubject('Confidential internal estimate record');
  return sh.bytes(`INTERNAL  |  Do not send to the customer  |  ${doc.reference}`);
}
export {estimateReference};
