import {estimateDetail} from "./estimate-detail.ts";
import {queryOne,transaction} from "../../db.ts";
import {explodeLines,storeLines} from "./lines.ts";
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
 let target=budgetId||prior?.id||link.budget;
 let count=0;
 if(!budgetOnly){
  const started=new Date();
  const saved=await queryOne<{recent:boolean}>(`SELECT synced_at>now()-interval '45 seconds' AS recent FROM qbo_report WHERE report_key=$1`,["project-check:"+link.realm+":"+link.customer]);
  if(saved?.recent)throw Error("recent");
  const changed:{type:string;r:Row}[]=[];
  for(const type of entities){
   const rows=await qboQueryAll<Row>(type);
   for(const r of rows){
    if(!r.Id)throw Error("provider");
    const direct=r.CustomerRef?.value===link.customer;
    const lines=explodeLines(type,r);
    if(direct||(link.project&&r.Line?.some(l=>l.ProjectRef?.value===link.project))||lines.some(l=>l.customerId===link.customer)||
      ((type==="Payment"||type==="Estimate")&&link.parent&&r.CustomerRef?.value===link.parent&&!r.ProjectRef?.value)){
       changed.push({type,r:type==='Estimate'&&direct?await estimateDetail(r):r});
    }
   }
  }
  await transaction(async client=>{
    await client.query("SELECT pg_advisory_xact_lock(hashtext($1))",["project-check:"+link.customer]);
    const check=await client.query("SELECT 1 FROM qbo_connection WHERE realm_id=$1 AND refresh_expires_at>now()",[link.realm]);
    if(!check.rows.length)throw Error("connection");
    for(const {type,r} of changed){
      const vendor=r.VendorRef?.value??r.EntityRef?.value??null;
      const upsert=await client.query(`INSERT INTO qbo_txn(qbo_id,txn_type,txn_date,due_date,total,balance,customer_qbo_id,vendor_qbo_id,doc_number,po_status,raw,synced_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::jsonb,now())
       ON CONFLICT (txn_type,qbo_id) DO UPDATE SET txn_date=EXCLUDED.txn_date,due_date=EXCLUDED.due_date,
         total=EXCLUDED.total,balance=EXCLUDED.balance,customer_qbo_id=EXCLUDED.customer_qbo_id,vendor_qbo_id=EXCLUDED.vendor_qbo_id,
         doc_number=EXCLUDED.doc_number,po_status=EXCLUDED.po_status,raw=EXCLUDED.raw,synced_at=now()
       WHERE qbo_txn.synced_at<=$12 RETURNING qbo_id`,
       [r.Id,type,r.TxnDate??null,r.DueDate??null,r.TotalAmt??null,r.Balance??null,r.CustomerRef?.value??null,vendor,r.DocNumber??null,
        type==="PurchaseOrder"?r.POStatus??"Open":null,JSON.stringify(r),started]);
      if(!upsert.rows.length)continue;
      await storeLines(type,r.Id,r,vendor,async(sql,values)=>client.query(sql,values));
      count++;
    }
    await client.query(`INSERT INTO qbo_report(report_key,raw,synced_at) VALUES($1,$2::jsonb,now())
       ON CONFLICT(report_key) DO UPDATE SET raw=EXCLUDED.raw,synced_at=now()`,
       ["project-check:"+link.realm+":"+link.customer,JSON.stringify({count})]);
  });
 }
 if(!target&&!budgetOnly)target=(await projectLink(link.customer)).budget;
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
