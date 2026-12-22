type Info={id:string; start:string|null; leaf:boolean; unique_job:boolean; cap:boolean};
export async function sourceInfo(){
  const {query}=await import("../../../lib/db.ts");
  return query<Info>(`SELECT p.id::text,
    (SELECT min(t.txn_date)::text FROM qbo_txn t WHERE t.customer_qbo_id=p.qbo_customer_id
       AND t.txn_type='Estimate' AND t.raw->>'TxnStatus' IN ('Accepted','Closed')) AS start,
    EXISTS(SELECT 1 FROM qbo_customer c WHERE c.qbo_id=p.qbo_customer_id
       AND (c.is_project OR c.parent_qbo_id IS NOT NULL)
       AND NOT EXISTS(SELECT 1 FROM qbo_customer child WHERE child.parent_qbo_id=c.qbo_id)) AS leaf,
    count(*) OVER(PARTITION BY p.qbo_customer_id)=1 AS unique_job,
    EXISTS(SELECT 1 FROM qbo_txn t WHERE t.customer_qbo_id=p.qbo_customer_id AND t.txn_type='Estimate'
       AND t.raw->>'TxnStatus' IN ('Accepted','Closed')
       AND concat_ws(' ',t.raw->>'PrivateNote',t.raw#>>'{CustomerMemo,value}',t.raw->>'Line')
         ~* '(not[ -]to[ -]exceed|spending (cap|ceiling)|cost[ -]plus|advance only|\\mNTE\\M)') AS cap
    FROM p5_project p`);
}

export function reviewLink(source:Info|undefined){
  return source?.leaf&&source.unique_job?"":"Check the job link. Parent or duplicate accounts are excluded.";
}
export function priceCheck(source:Info|undefined){
  return reviewLink(source)||(source?.cap?"Check phase pricing. A ceiling is not fixed revenue.":"");
}
