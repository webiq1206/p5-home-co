import type { ChangeOrderView, ProjectHead } from "./dashboard.ts";
import type { projectBooks, SalesDoc } from "./project-books.ts";
import type { ProjectLink } from "./qbo/project-budget.ts";

type Source = ReturnType<typeof projectBooks>;
type Job = Pick<ProjectHead, "contract" | "contractType" | "status">;
const cents = (n:number) => Math.round(n*100);
const cap = /not[ -]to[ -]exceed|spending (cap|ceiling)|cost[ _-]?plus|advance only|\bNTE\b|time[ &_-]*(and[ _-]*)?materials?|\bT&M\b/i;

// Use the provider's own cost evidence, before local worksheets have overwritten
// individual amounts. This selection never writes to estimates or P5 job records.
export function refreshedJob(job:Job, changes:ChangeOrderView[], link:ProjectLink, stale:boolean, docs:SalesDoc[], source:Source) {
  const review:string[]=[];
  const saved={contract:job.contract, changes, cost:null, review};
  const hold=(message:string)=>{review.push(message);return saved};
  if(["Closed","Cancelled","Warranty"].includes(job.status))return saved;
  if(!source.estimates.length&&!source.native&&!link.budget&&!changes.some(c=>c.qboEstimateId))return saved;
  if(stale||!link.connected||!link.currentSync||!link.uniqueLeaf||!link.project)
    return hold("Check the QuickBooks sync and project link. Saved P5 amounts are still in use.");
  const estimates=docs.filter(d=>d.txn_type==="Estimate");
  const byId=new Map(estimates.map(d=>[d.qbo_id,d]));
  if(estimates.length!==byId.size||source.notes.some(s=>s.includes("currency")))
    return hold("Check duplicate estimates and currencies before using this job.");
  const linked=changes.filter(c=>c.qboEstimateId);
  const ids=new Set(linked.map(c=>c.qboEstimateId));
  const original=source.estimates.filter(e=>!ids.has(e.id));
  if(ids.size!==linked.length||original.length>1||source.estimates.some(e=>!e.id||e.project!==link.project||!e.prices))
    return hold("Check the accepted estimate, project and changes. Prices could not be matched to one contract.");
  for(const c of linked){
    const d=byId.get(c.qboEstimateId!);
    if(c.status==="rejected"&&!source.estimates.some(e=>e.id===c.qboEstimateId))continue;
    if(!d||d.raw.ProjectRef?.value!==link.project||!d.total||!Number.isSafeInteger(cents(Number(d.total)))||Number(d.total)<0||
        !(c.status==="approved"?["Accepted","Closed"].includes(d.raw.TxnStatus??""):c.status==="pending"&&d.raw.TxnStatus==="Pending"))
      return hold("Check the status and project on each linked change. Saved amounts are still in use.");
  }
  const manual=changes.filter(c=>!c.qboEstimateId&&c.status==="approved");
  const base=original.length?byId.get(original[0].id):undefined;
  const fixed=base&&!cap.test(job.contractType??"")&&!cap.test(JSON.stringify([base.raw.PrivateNote,base.raw.CustomerMemo,base.raw.Line]));
  if(source.estimates.length&&(!base||Number(base.total)<=0||!Number.isSafeInteger(cents(Number(base.total)))))
    return hold("Confirm the base estimate and its price in QuickBooks.");
  if(manual.length&&(linked.some(c=>c.status==="approved"&&manual.some(m=>cents(m.price)===cents(Number(byId.get(c.qboEstimateId!)?.total))))||
      base&&cents(Number(base.total))!==cents(job.contract)))
    return hold("Check whether the revised estimate already includes a P5 change order before using these totals.");
  const contract=fixed?cents(Number(base.total))/100:job.contract;
  if(base&&!fixed)review.push("Check the spending cap and billing terms. The cap is not a fixed client payment.");
  const updated=changes.map(c=>c.qboEstimateId&&c.status!=="rejected"?
    {...c,price:cents(Number(byId.get(c.qboEstimateId)!.total))/100}:c);
  if(contract!==job.contract||changes.some((c,i)=>c.price!==updated[i].price))
    review.push("Using updated QuickBooks prices. Check the amounts and dates of the remaining payments.");
  const native=source.native;
  const age=native?Date.now()-Date.parse(native.updated):NaN;
  const validNative=native&&source.independent&&native.project===link.project&&(!link.budget||link.budget===native.id)&&
    !link.budgetFailures&&age>=-60000&&age<36*3600000&&
    native.items.every(i=>i.cost===null||Number.isSafeInteger(i.cost))&&
    new Set(native.items.map(i=>i.key)).size===native.items.length&&
    native.items.reduce((n,i)=>n+(i.cost??0),0)===source.budget;
  const validEstimate=(!native?!link.budget:native.state==="DRAFT"&&!native.archived)&&!!base&&source.estimates.every(e=>e.count>0&&e.count===e.covered&&
    !e.conflict&&(e.header===null||e.header===e.sum))&&source.estimates.reduce((n,e)=>n+e.sum,0)===source.budget;
  const complete=source.complete&&source.projected!==null&&Number.isSafeInteger(source.budget)&&
    Number.isSafeInteger(source.projected)&&source.budget>0;
  let cost=null;
  if(!complete||!(validNative||validEstimate))review.push("Verify the QuickBooks budget or internal estimate costs. Using the saved P5 cost plan.");
  else if(manual.some(c=>c.cost!==0))review.push("Check which change costs the QuickBooks budget covers. Using the saved P5 cost plan.");
  else {
    if(source.reviewOverrides)review.push("Match the saved cost adjustments to QuickBooks. The forecast still uses the P5 line projections.");
    cost={budget:source.budget/100,projected:source.reviewOverrides?null:source.projected!/100};
  }
  return {contract,changes:updated,cost,review};
}
