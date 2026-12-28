import {estimateDetail} from "./estimate-detail.ts";
import {query,queryOne,transaction} from "../../db.ts";
import {checkCompany,confirmedMissing,mirrorContext,mirrorTransaction,removeTransaction,type TxnKey,type Entity} from "./mirror.ts";
import {explodeLines} from "./lines.ts";
import {qboQueryAll} from "./client.ts";
import {projectLink,storedBudget,downloadBudget} from "./project-budget.ts";

type Row={Id:string;Line?:{ProjectRef?:{value:string}}[];TxnDate?:string;DueDate?:string;TotalAmt?:number;Balance?:number;CustomerRef?:{value:string};ProjectRef?:{value:string};VendorRef?:{value:string};EntityRef?:{value:string};DocNumber?:string;POStatus?:string;MetaData?:{LastUpdatedTime?:string}};
const entities=["Estimate","Invoice","Payment","CreditMemo","Bill","Purchase","PurchaseOrder","VendorCredit","JournalEntry"] as const;

/** Finance-only pull. No workflow hooks, messages or QuickBooks mutations.
 * The existing daily sync and webhook processor still handle registry updates. */
export async function refreshProject(id:number,budgetId="",budgetOnly=false){
 const job=await queryOne<{qbo_customer_id:string}>("SELECT qbo_customer_id FROM p5_project WHERE id=$1",[id]);
 if(!job?.qbo_customer_id)throw Error("missing");
 const link=await projectLink(job.qbo_customer_id);
 if(!link.connected)throw Error("connection");
 const prior=await storedBudget(link);
 let target=budgetId||link.budget||prior?.id;
 let count=0;
 if(!budgetOnly){
  const ctx=await mirrorContext();
  if(ctx.realm!==link.realm)throw Error("connection");
  const saved=await queryOne<{recent:boolean}>(`SELECT synced_at>now()-interval '45 seconds' AS recent FROM qbo_report WHERE report_key=$1`,["project-check:"+link.realm+":"+link.customer]);
  if(saved?.recent)throw Error("recent");
  // Also refresh previously linked rows that have since moved to another
  // customer. An upsert of the new owner removes the old job's assignment.
  const previous=await query<TxnKey>(`SELECT txn_type,qbo_id FROM qbo_txn t
    WHERE t.txn_type=ANY($1::text[]) AND (t.customer_qbo_id=$2 OR
    (t.txn_type IN ('Payment','Estimate') AND t.customer_qbo_id=$3 AND t.raw#>>'{ProjectRef,value}' IS NULL)
    OR EXISTS (SELECT 1 FROM qbo_txn_line l WHERE t.txn_type=l.txn_type AND t.qbo_id=l.qbo_id AND l.customer_qbo_id=$2)
    OR ($4<>'' AND EXISTS (SELECT 1 FROM jsonb_array_elements(t.raw->'Line') l WHERE l#>>'{ProjectRef,value}'=$4)))`,
    [entities,link.customer,link.parent||null,link.project]);
  const removed:TxnKey[]=[];
  const changed:{type:Entity;r:Row}[]=[];
  for(const type of entities){
   const rows=await qboQueryAll<Row>(type,"",ctx.realm);
   const ids=new Set(rows.map(r=>r.Id));
   if(ids.size!==rows.length)throw Error("provider");
   removed.push(...await confirmedMissing(type,ids,previous,ctx.realm));
   for(const r of rows){
    if(!r.Id)throw Error("provider");
    const direct=r.CustomerRef?.value===link.customer;
    const lines=explodeLines(type,r);
    if(previous.some(p=>p.txn_type===type&&p.qbo_id===r.Id)||direct||(link.project&&r.Line?.some(l=>l.ProjectRef?.value===link.project))||lines.some(l=>l.customerId===link.customer)||
      ((type==="Payment"||type==="Estimate")&&link.parent&&r.CustomerRef?.value===link.parent&&!r.ProjectRef?.value)){
       changed.push({type,r:type==='Estimate'&&direct?await estimateDetail(r,ctx.realm):r});
    }
   }
  }
  await transaction(async client=>{
    await client.query("SELECT pg_advisory_xact_lock(hashtext($1))",["project-check:"+link.customer]);
    await checkCompany(client,ctx);
    for(const {type,r} of changed)if(await mirrorTransaction(client,type,r,ctx.started))count++;
    for(const key of removed)count+=await removeTransaction(client,key,ctx.started);
    await client.query(`INSERT INTO qbo_report(report_key,raw,synced_at) VALUES($1,$2::jsonb,now())
       ON CONFLICT(report_key) DO UPDATE SET raw=EXCLUDED.raw,synced_at=now()`,
       ["project-check:"+link.realm+":"+link.customer,JSON.stringify({count})]);
  });
 }
 if(!budgetId&&!budgetOnly){
   const current=await projectLink(link.customer);
   target=current.budget||(await storedBudget(current))?.id;
 }
 if(budgetOnly&&!target)throw Error("link");
 let budget="";
 if(target){
   try{
    const latest=await downloadBudget(await projectLink(link.customer),target);
    budget=latest.archived?"Archived budget excluded.":latest.state==="LOCKED"?"Project budget checked.":"Draft budget available separately.";
   }catch(e){
    if(budgetOnly)throw e;
    budget="Project budget could not be refreshed. Check the budget link and Intuit access.";
   }
 }
 return {count,budget};
}
