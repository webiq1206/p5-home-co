import {mirrorTable} from "./txn-store.ts";
/** Local transaction mirror only. No operational hooks or QuickBooks writes. */
import type {PoolClient} from "pg";
import {query} from "../../db.ts";
import {qboRequest} from "./client.ts";
import {storeLines} from "./lines.ts";
import type {QboRow,TXN_ENTITIES} from "./sync.ts";

export type Entity = (typeof TXN_ENTITIES)[number];
export type TxnKey = {txn_type:Entity; qbo_id:string};
const ref = (v:unknown) => (v as {value?: string}|undefined)?.value || null;
const amount = (n:unknown) => typeof n === "number" && Number.isFinite(n) ? n : null;

// A zero-net advance draw can contain real work and a matching credit. A
// zero total alone is never evidence of voiding.
export function normalizeVoid(row:QboRow):QboRow {
  if(!/^void(ed)?$/i.test(String(row.TxnStatus ?? "")) &&
     !/^void(ed)?$/i.test(String(row.status ?? "")) &&
     !(row.TotalAmt===0 && /^voided\b/i.test(String(row.PrivateNote ?? "")))) return row;
  return {...row, TotalAmt:0, Balance:0, Deposit:0, UnappliedAmt:0, Line:[], TxnStatus:"Voided", POStatus:"Closed"};
}

export async function mirrorTransaction(client: PoolClient, type:Entity, source:QboRow, started?:string) {
  // Serialize deletion against every write of the same identity. Intuit
  // deletion is permanent. Never let a late GET resurrect that entry.
  await client.query("SELECT pg_advisory_xact_lock(hashtext('p5_qbo_ledger'))");
  const deleted=await client.query(`SELECT 1 FROM qbo_report r JOIN qbo_connection c
      ON r.report_key='removed:'||c.realm_id||':'||$1::text||':'||$2::text WHERE c.id=1`,[type,source.Id]);
  if(deleted.rows.length)return false;
  const r=normalizeVoid(source);
  const vendor=ref(r.VendorRef) ?? ref(r.EntityRef);
  const result=await client.query(
    `INSERT INTO ${mirrorTable(type)} AS qbo_txn(qbo_id,txn_type,txn_date,due_date,total,balance,customer_qbo_id,vendor_qbo_id,doc_number,po_status,raw,synced_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::jsonb,clock_timestamp())
     ON CONFLICT(txn_type,qbo_id) DO UPDATE SET
      txn_date=EXCLUDED.txn_date,due_date=EXCLUDED.due_date,total=EXCLUDED.total,balance=EXCLUDED.balance,
      customer_qbo_id=EXCLUDED.customer_qbo_id,vendor_qbo_id=EXCLUDED.vendor_qbo_id,
      doc_number=EXCLUDED.doc_number,po_status=EXCLUDED.po_status,raw=EXCLUDED.raw,synced_at=EXCLUDED.synced_at
     WHERE ($12::timestamptz IS NULL OR qbo_txn.synced_at<=$12)
       AND CASE WHEN qbo_txn.raw->>'SyncToken' ~ '^[0-9]+$' AND EXCLUDED.raw->>'SyncToken' ~ '^[0-9]+$'
           THEN (qbo_txn.raw->>'SyncToken')::numeric <= (EXCLUDED.raw->>'SyncToken')::numeric ELSE true END
     RETURNING qbo_id`,
    [r.Id,type,r.TxnDate??null,r.DueDate??null,amount(r.TotalAmt),amount(r.Balance),ref(r.CustomerRef),vendor,
      r.DocNumber??null,type==="PurchaseOrder"?r.POStatus??"Open":null,JSON.stringify(r),started??null]);
  if (!result.rows.length) return false;
  await storeLines(type,r.Id,r,vendor,(sql,args)=>client.query(sql,args));
  return true;
}

// Never delete a cache entry merely because a page was empty. Require an
// explicit Intuit CDC tombstone and an unchanged local row in this company.
export function deletedIds(payload:unknown,type:Entity):Set<string> {
  const pages=(payload as {CDCResponse?:{QueryResponse?:Record<string,unknown>[]}[]})?.CDCResponse;
  if (!Array.isArray(pages) || !pages.length) throw Error("Incomplete change feed");
  const ids=new Set<string>();
  for (const page of pages) {
    if(!Array.isArray(page?.QueryResponse)) throw Error("Incomplete change feed");
    for(const group of page.QueryResponse) {
      const entries=group[type]??[];
      if(!Array.isArray(entries)) throw Error("Incomplete change feed");
      for(const x of entries) if(x?.status==="Deleted" && typeof x.Id==="string" && x.Id) ids.add(x.Id);
    }
  }
  return ids;
}

export async function confirmedMissing(type:Entity,live:Set<string>,previous:TxnKey[],realm?:string):Promise<TxnKey[]> {
  const missing=previous.filter(r=>r.txn_type===type&&!live.has(r.qbo_id));
  if(!missing.length) return [];
  // CDC has a 30-day window and a result cap. An unconfirmed gap leaves
  // the previous snapshot intact and the check visibly incomplete.
  const since=new Date(Date.now()-29*86400000).toISOString();
  const response=await qboRequest<unknown>("/cdc?entities="+type+"&changedSince="+encodeURIComponent(since),
    {method:"GET",cache:"no-store",headers:{"Content-Type":"text/plain"},signal:AbortSignal.timeout(15000)},realm);
  const deleted=deletedIds(response,type);
  if(missing.some(r=>!deleted.has(r.qbo_id))) throw Error("Unverified QuickBooks record gap for "+type);
  return missing;
}

export async function removeTransaction(client:PoolClient,key:TxnKey,started?:string) {
  const ids=[key.txn_type,key.qbo_id];
  await client.query("SELECT pg_advisory_xact_lock(hashtext('p5_qbo_ledger'))");
  const removed=await client.query(`DELETE FROM ${mirrorTable(key.txn_type)} WHERE txn_type=$1 AND qbo_id=$2
    AND ($3::timestamptz IS NULL OR synced_at<=$3) RETURNING qbo_id`,[...ids,started??null]);
  if(removed.rows.length || !(await client.query(`SELECT 1 FROM ${mirrorTable(key.txn_type)} WHERE txn_type=$1 AND qbo_id=$2`,ids)).rows.length){
    await client.query("DELETE FROM qbo_txn_line WHERE txn_type=$1 AND qbo_id=$2",ids);
    await client.query(`INSERT INTO qbo_report(report_key,raw,synced_at)
        SELECT 'removed:'||realm_id||':'||$1::text||':'||$2::text,'{"source":"CDC"}'::jsonb,clock_timestamp()
        FROM qbo_connection WHERE id=1 ON CONFLICT(report_key) DO NOTHING`,ids);
  }
  return removed.rows.length;
}

export async function mirrorContext() {
  const [c]=await query<{realm:string; connection:string; started:string}>(
    "SELECT realm_id AS realm,connected_at::text AS connection,clock_timestamp()::text AS started FROM qbo_connection WHERE id=1 AND refresh_expires_at>now()");
  if(!c) throw Error("QuickBooks is disconnected.");
  return c;
}

export async function checkCompany(client:PoolClient,ctx:Awaited<ReturnType<typeof mirrorContext>>) {
  const check=await client.query(`SELECT 1 FROM qbo_connection
    WHERE id=1 AND realm_id=$1 AND connected_at=$2::timestamptz AND refresh_expires_at>now()
      AND NOT EXISTS(SELECT 1 FROM qbo_report r WHERE r.report_key='finance-company'
        AND r.raw->>'realm' IS DISTINCT FROM $1) FOR SHARE`,[ctx.realm,ctx.connection]);
  if(!check.rows.length) throw Error("QuickBooks connection changed.");
}
