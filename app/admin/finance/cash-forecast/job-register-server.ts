import {query} from "../../../lib/db.ts";
import {registerOf,type DocumentRow} from "./job-register.ts";
import type {ProjectView} from "../../../lib/finance/dashboard.ts";

// Finance viewers only. Enumerate the whole company, including orphan
// estimates, parent customers and projects without any documents.
export async function readJobRegister(projects:ProjectView[]){
 const rows=await query<DocumentRow>(`
   WITH customers AS (
     SELECT c.qbo_id,c.active,c.display_name,
       (c.is_project OR (c.parent_qbo_id IS NOT NULL AND (
         EXISTS (SELECT 1 FROM qbo_txn_line l WHERE l.customer_qbo_id=c.qbo_id) OR
         EXISTS (SELECT 1 FROM qbo_txn t WHERE t.customer_qbo_id=c.qbo_id)))) AS job
     FROM qbo_customer c
   ), docs AS (
     SELECT t.customer_qbo_id AS customer,t.txn_type AS kind,t.qbo_id AS id,
       t.doc_number AS doc,t.raw->>'TxnStatus' AS status,t.raw#>>'{ProjectRef,value}' AS project,
       t.total::text AS amount,t.balance::text AS balance,t.raw#>>'{CurrencyRef,value}' AS currency
     FROM qbo_txn t WHERE t.txn_type IN ('Invoice','Estimate')
   )
   SELECT coalesce(d.customer,c.qbo_id) AS customer,c.display_name AS name,
     c.job,c.active,d.kind,d.id,d.doc,d.status,d.project,d.amount,d.balance,d.currency
   FROM customers c FULL JOIN docs d ON c.qbo_id=d.customer
   WHERE c.job OR d.id IS NOT NULL
   ORDER BY c.display_name,d.kind,d.id`);
 return registerOf(rows,projects.map(p=>({id:p.head.id,customer:p.head.qboCustomerId,project:p.books?.project})));
}
