import type {Move} from "./model.ts";
import type {ProgressPlan} from "./progress-plan.ts";

type Schedule=ProgressPlan["jobs"][number];
export type StageInvoice={
  id:string; number:string; link?:string; on?:string; face:number; open:number;
};
export type ClosedStageInvoice=StageInvoice & {job:number; milestone:string};
export type DrawLedger={
  asOf:string; original:number; unlinked:number; registry?:boolean;
  stages:{ref:string;label:string;date:string;condition:string;phase:string;gross:number;
    cash:number;holdback:boolean;invoices:StageInvoice[]}[];
};

function norm(s?:string){return s?.trim().toLowerCase().replace(/\s+/g," ")||""}
export function isHoldback(label:string){
  return /\b(?:retainage|retention|hold[ -]?back)\b/i.test(label);
}

// Only a unique registry link for this exact customer can account for a
// closed invoice. The snapshot already includes the starting collections.
type Document={txn_type:string;qbo_id:string;customer:string|null;split:boolean;posted:string|null;
  doc_number:string|null;total:string|null;balance:string|null};
type Project={head:{id:number;qboCustomerId?:string|null};milestones:{qboInvoiceId?:string|null;name:string}[]};
export function closedStageInvoices(docs:Document[],projects:Project[],asOf:string,today:string,link:(id:string)=>string|undefined){
  const result:ClosedStageInvoice[]=[];
  for(const doc of docs){
    if(doc.txn_type!=="Invoice"||!doc.customer||doc.split||!doc.posted||doc.posted<=asOf||doc.posted>today||
      !String(doc.balance??"").trim()||Number(doc.balance)!==0)continue;
    const face=Math.round(Number(doc.total)*100);
    if(!Number.isSafeInteger(face)||face<=0)continue;
    const matches=projects.filter(p=>p.head.qboCustomerId===doc.customer);
    const links=projects.flatMap(p=>p.milestones.filter(m=>m.qboInvoiceId===doc.qbo_id).map(m=>({job:p.head.id,name:m.name})));
    if(matches.length!==1||links.length!==1||links[0].job!==matches[0].head.id||!norm(links[0].name))continue;
    result.push({job:links[0].job,milestone:links[0].name,id:"Invoice:"+doc.qbo_id,number:doc.doc_number||doc.qbo_id,
      face,open:0,on:doc.posted,link:link(doc.qbo_id)});
  }
  return result;
}

// Never use a dollar match or the order in which payments arrived to decide
// which draw was billed. A zero invoice balance may reflect a credit.
export function linkStages(p:Schedule,asOf:string,used:number,open:Move[],closed:ClosedStageInvoice[],flag:(s:string)=>void){
  const ledger:DrawLedger={asOf,original:p.contract,unlinked:used,stages:p.draws.map(([date,label,cash,gross,phase,ref,condition])=>
    ({date,label,cash,gross,phase,ref,condition,holdback:isHoldback(label),invoices:[]}))};
  const candidates=[...closed.map(c=>({doc:c,match:c.milestone,item:undefined as Move|undefined})),
    ...open.map(m=>({doc:{id:m.id,number:m.document||m.id,link:m.link,on:m.invoiceOn,face:m.faceAmount??0,open:m.amount},
      match:m.milestoneName,item:m}))];
  const groups=new Map<string,typeof candidates>();
  for(const x of candidates){
    const ref=x.item?.progress?.ref;
    const stages=ledger.stages.filter(stage=>ref?stage.ref===ref:!!norm(x.match)&&norm(x.match)===norm(stage.label));
    if(stages.length!==1||!x.doc.face||x.doc.face<x.doc.open||candidates.filter(c=>c.doc.id===x.doc.id).length!==1){
      flag("Match invoice "+x.doc.number+" to a draw. Check the open amount in QuickBooks.");
      continue;
    }
    const key=stages[0].ref;
    groups.set(key,[...(groups.get(key)??[]),x]);
  }
  const billed=new Map<string,number>();
  const conflict=[...groups.values()].flat().reduce((a,x)=>a+x.doc.face,0)>used;
  for(const stage of ledger.stages){
    const values=groups.get(stage.ref);
    if(!values)continue;
    const face=values.reduce((s,x)=>s+x.doc.face,0);
    if(conflict||face>(p.mode==="advance"?stage.cash:stage.gross)){
      flag("The invoice totals for "+stage.label+" disagree with the draw or job total. Review the invoice links.");
      continue;
    }
    stage.invoices=values.map(x=>x.doc);
    billed.set(stage.ref,face);
    ledger.unlinked-=face;
    // Reserve all amounts already applied against P5's share first, across
    // every invoice in this stage. Never assume a trade payment reached P5.
    let cash=Math.max(0,stage.cash-values.reduce((s,x)=>s+x.doc.face-x.doc.open,0));
    for(const {item} of values.sort((a,b)=>(b.item?.date||"9999").localeCompare(a.item?.date||"9999"))){
      if(!item)continue;
      if(!item.date&&!stage.holdback){item.date=stage.date;item.needsDate=false}
      item.projection="Expected invoice date";
      if(item.amount>cash){
        flag("Check "+stage.label+" against the lender or advance split. Only the remaining P5 share is included.");
        item.documentBalance=item.amount;
        item.amount=cash;
      }
      cash-=item.amount;
      item.progress={phase:"invoice",gross:item.amount,direct:0,credit:0,ref:stage.ref,
        condition:(stage.gross!==stage.cash?"Verify lender payments and credits. ":"")+stage.condition};
    }
  }
  return {ledger,billed};
}

// The live registry is a fallback for every job without a private schedule.
// Amounts on invoiced milestones are invoice amounts in this source.
export function registryLedger(today:string,original:number,rows:{
  id:number;name:string;amount:number;open:number;requirements:string|null;
  expectedOn:string|null;qboInvoiceId:string|null;docNumber:string|null;
  invoiceStatus:string;
}[],invoice:(id:string)=>StageInvoice|undefined):DrawLedger{
  return {asOf:today,original,unlinked:0,registry:true,stages:rows.map(r=>{
    const doc=r.qboInvoiceId&&r.invoiceStatus!=="not invoiced"?invoice(r.qboInvoiceId):undefined;
    const amount=Math.round(r.amount*100);
    return {ref:"ms:"+r.id,label:r.name,date:r.expectedOn||"",condition:r.requirements??"",
      phase:doc?"invoice":"base",gross:amount,cash:amount,holdback:isHoldback(r.name),invoices:doc?[doc]:[]};
  })};
}
