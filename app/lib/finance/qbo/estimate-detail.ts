import {qboRequest} from "./client.ts";

type Line={Id?:string; Amount?:number; CostAmount?:number; GroupLineDetail?:{Line?:Line[]};
 SalesItemLineDetail?:{UnitCostPrice?:number;CostAmount?:number;ItemRef?:{value?:string};Qty?:number;MarkupInfo?:{Percent?:number}}};
type Header={Id:string;SyncToken?:string;TxnStatus?:string;TotalAmt?:number;TotalCostAmount?:number;
 ProjectRef?:{value?:string};CustomerRef?:{value?:string};Line?:Line[]};
const flat=(lines:Line[]):Line[]=>lines.flatMap(l=>l.GroupLineDetail?.Line?flat(l.GroupLineDetail.Line):[l]);
const cost=(l:Line)=>!!(Number(l.CostAmount)||Number(l.SalesItemLineDetail?.CostAmount)||Number(l.SalesItemLineDetail?.UnitCostPrice));
const key=(l:Line)=>[l.Id,l.SalesItemLineDetail?.ItemRef?.value,l.Amount,l.SalesItemLineDetail?.Qty];
/** Some list responses omit optional costing fields. The by-ID read is optional,
 * must be the same document version, and cannot change prices, identity or scope. */
export async function estimateDetail<T extends {Id:string}>(row:T,realm?:string):Promise<T>{
 const h:Header=row;
 if(!h.ProjectRef?.value||!h.CustomerRef?.value||!/^\d{1,30}$/.test(h.Id)||h.SyncToken==null||
   !["Accepted","Closed","Pending"].includes(h.TxnStatus??""))return row;
 const lines=flat(h.Line??[]);
 if(!lines.some(l=>l.SalesItemLineDetail&&Number(l.Amount)>0&&(!cost(l)||l.SalesItemLineDetail.MarkupInfo?.Percent==null||!l.SalesItemLineDetail.UnitCostPrice)))return row;
 try{
  const {Estimate:d}=await qboRequest<{Estimate?:Header}>("/estimate/"+h.Id,{method:"GET",cache:"no-store",signal:AbortSignal.timeout(8000)},realm);
  if(!d||d.Id!==h.Id||d.SyncToken!==h.SyncToken||d.ProjectRef?.value!==h.ProjectRef.value||
    d.CustomerRef?.value!==h.CustomerRef.value||d.TotalAmt!==h.TotalAmt||d.TxnStatus!==h.TxnStatus)return row;
  const richer=flat(d.Line??[]);
  if(!richer.length||JSON.stringify(lines.map(key))!==JSON.stringify(richer.map(key)))return row;
  const result=structuredClone(row) as T & Header;
  const targets=flat(result.Line??[]);
  for(const [i,line] of targets.entries()){
   const src=richer[i],a=line.SalesItemLineDetail,b=src.SalesItemLineDetail;
   if(!a||!b)continue;
   if(!Number(line.CostAmount)&&Number(src.CostAmount))line.CostAmount=src.CostAmount;
   if(!Number(a.CostAmount)&&Number(b.CostAmount))a.CostAmount=b.CostAmount;
   if(!Number(a.UnitCostPrice)&&Number(b.UnitCostPrice))a.UnitCostPrice=b.UnitCostPrice;
   if(a.MarkupInfo?.Percent==null&&b.MarkupInfo?.Percent!=null)a.MarkupInfo={...a.MarkupInfo,Percent:b.MarkupInfo.Percent};
  }
  if(!Number(result.TotalCostAmount)&&Number(d.TotalCostAmount))result.TotalCostAmount=d.TotalCostAmount;
  return result;
 }catch{return row}
}
