import {mirrorTable} from "./txn-store.ts";
/**
 * QuickBooks webhooks (S155, S201).
 *
 * Intuit signs each delivery with HMAC-SHA256 of the raw body using the app's
 * webhook verifier token, sent in the `intuit-signature` header (base64).
 * Verification and payload parsing are pure functions, unit-tested; anything
 * unverified is rejected before touching the database.
 *
 * Delivery contract: Intuit expects a fast 2xx and retries on failure. The
 * route therefore verifies, persists the events, and responds - processing
 * (fetching each changed entity and upserting the read model) runs after the
 * response, with the daily job re-processing anything left pending as the
 * scheduled reconciliation fallback the spec requires (S155). Event handling
 * is idempotent end to end: replays re-upsert the same rows.
 */

import { createHmac, timingSafeEqual } from "node:crypto";

import { query, transaction } from "../../db.ts";
import { qboRequest } from "./client.ts";
import { checkCompany,confirmedMissing,mirrorContext,mirrorTransaction,removeTransaction,type Entity } from "./mirror.ts";
import { estimateDetail } from "./estimate-detail.ts";
import { ensureProjectsRegistered } from "../project-registry.ts";
import {
  TXN_ENTITIES,
  upsertAccount,
  upsertClass,
  upsertCustomer,
  applyWorkflow,
  linkVendor,
  upsertTimeActivity,
  upsertVendor,
  type QboRow,
} from "./sync.ts";

// ---------------------------------------------------------------------------
// Pure: signature verification and payload parsing.
// ---------------------------------------------------------------------------

export function verifyWebhookSignature(
  rawBody: string,
  signatureHeader: string | null,
  verifierToken: string,
): boolean {
  if (!signatureHeader) return false;
  const expected = createHmac("sha256", verifierToken)
    .update(rawBody)
    .digest("base64");
  const a = Buffer.from(expected);
  const b = Buffer.from(signatureHeader);
  return a.length === b.length && timingSafeEqual(a, b);
}

export type WebhookEvent = {
  realmId: string;
  entityName: string;
  entityId: string;
  operation: string;         // Create | Update | Delete | Merge | Void | ...
  lastUpdated: string | null;
};

type IntuitPayload = {
  eventNotifications?: {
    realmId?: string;
    dataChangeEvent?: {
      entities?: {
        name?: string;
        id?: string;
        operation?: string;
        lastUpdated?: string;
      }[];
    };
  }[];
};

export function parseWebhookEvents(payload: unknown): WebhookEvent[] {
  const out: WebhookEvent[] = [];
  if(Array.isArray(payload)){
    const operations:Record<string,string>={created:"Create",updated:"Update",deleted:"Delete",voided:"Void",merged:"Merge",emailed:"Emailed"};
    const entities=[...NAME_ENTITIES,...TXN_SET,"Budget","TimeActivity"];
    for(const e of payload){
      if(e?.specversion!=="1.0"||typeof e.type!=="string")continue;
      const parts=/^qbo\.([a-z]+)\.([a-z]+)\.v1$/i.exec(e.type);
      if(!parts)continue;
      const entityName=entities.find(n=>n.toLowerCase()===parts[1].toLowerCase());
      const operation=operations[parts[2].toLowerCase()];
      if(!entityName||typeof operation!=="string"||!e.intuitaccountid||!e.intuitentityid)continue;
      out.push({realmId:String(e.intuitaccountid),entityName,entityId:String(e.intuitentityid),operation,
        lastUpdated:typeof e.time==="string"?e.time:null});
    }
    return out;
  }
  const notifications = (payload as IntuitPayload)?.eventNotifications;
  if (!Array.isArray(notifications)) return out;
  for (const n of notifications) {
    const realmId = n?.realmId;
    const entities = n?.dataChangeEvent?.entities;
    if (!realmId || !Array.isArray(entities)) continue;
    for (const e of entities) {
      if (!e?.name || !e?.id || !e?.operation) continue;
      out.push({
        realmId,
        entityName: e.name,
        entityId: e.id,
        operation: e.operation,
        lastUpdated: e.lastUpdated ?? null,
      });
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Persistence + processing.
// ---------------------------------------------------------------------------

export async function storeWebhookEvents(events: WebhookEvent[]): Promise<number> {
  let stored = 0;
  const [company]=await query<{realm_id:string}>("SELECT realm_id FROM qbo_connection WHERE id=1");
  for (const e of events) {
    if(!company||e.realmId!==company.realm_id||!e.entityName||!e.entityId)continue;
    const stamp=e.lastUpdated && Number.isFinite(Date.parse(e.lastUpdated))?new Date(e.lastUpdated).toISOString():null;
    // One pending row per (entity, id): a burst of updates to the same record
    // needs one refetch, not five. Processed rows stay for audit.
    const rows = await query(
      `INSERT INTO qbo_webhook_event (realm_id, entity_name, entity_id, operation, event_time)
       SELECT $1,$2,$3,$4,$5 FROM qbo_connection WHERE id=1 AND realm_id=$1
        AND NOT EXISTS(SELECT 1 FROM qbo_webhook_event WHERE realm_id=$1 AND entity_name=$2
         AND entity_id=$3 AND operation=$4 AND processed_at IS NOT NULL AND event_time=$5)
       ON CONFLICT (entity_name, entity_id) WHERE processed_at IS NULL
       DO UPDATE SET operation = EXCLUDED.operation, event_time = EXCLUDED.event_time,received_at=clock_timestamp(),realm_id=EXCLUDED.realm_id,error=NULL
       WHERE qbo_webhook_event.realm_id<>EXCLUDED.realm_id OR qbo_webhook_event.event_time IS NULL
         OR EXCLUDED.event_time IS NULL OR qbo_webhook_event.event_time<=EXCLUDED.event_time
       RETURNING id`,
      [e.realmId, e.entityName, e.entityId, e.operation, stamp],
    );
    stored += rows.length;
  }
  return stored;
}

const NAME_ENTITIES = new Set(["Account", "Class", "Customer", "Vendor"]);
const TXN_SET = new Set<string>(TXN_ENTITIES);

type Change={id:string;entity_name:string;entity_id:string;operation:string;stamp:string;realm_id:string};
async function fetchEntity(name:string,id:string,realm:string){
  if(!/^[a-zA-Z0-9_-]{1,100}$/.test(id))throw Error("Invalid QuickBooks identifier.");
  const active=NAME_ENTITIES.has(name)?" AND Active IN (true, false)":"";
  const sql=`SELECT * FROM ${name} WHERE Id = '${id}'${active}`;
  const {QueryResponse:p}=await qboRequest<{QueryResponse:Record<string,unknown>}>(
    "/query?query="+encodeURIComponent(sql),{cache:"no-store",signal:AbortSignal.timeout(15000)},realm);
  const rows=p[name]??[];
  if(!Array.isArray(rows)||rows.length>1||rows.some(r=>r?.Id!==id))throw Error("Record did not match.");
  const item=rows[0] as QboRow|undefined;
  return item&&name==="Estimate"?await estimateDetail(item,realm):item;
}

async function applyEvent(e:Change){
  const ctx=await mirrorContext();
  if(ctx.realm!==e.realm_id)throw Error("Company changed.");
  const {entity_name:name,entity_id:id}=e;
  const txn=TXN_SET.has(name);
  const supported=txn||NAME_ENTITIES.has(name)||name==="TimeActivity";
  const row=supported?await fetchEntity(name,id,ctx.realm):undefined;
  if(name==="Budget"){
    const {projectTick}=await import("./project-directory.ts");
    await projectTick(true);
    const [cached]=await query("SELECT 1 FROM qbo_report WHERE report_key=$1 AND synced_at>=$2::timestamptz",
      ["budget-event:"+ctx.realm+":"+id,e.stamp]);
    if(!cached)throw Error("Budget change is still waiting for confirmation.");
  }
  if(!row&&supported){
    // Empty lists and 404s never settle a deletion. A signed notification
    // might be delayed or out of order. Confirm a transaction tombstone.
    if(!txn)throw Error("No confirmation from QuickBooks.");
    await confirmedMissing(name as Entity,new Set(),[{txn_type:name as Entity,qbo_id:id}],ctx.realm);
  }
  const ack=await transaction(async client=>{
    await checkCompany(client,ctx);
    await client.query("SELECT pg_advisory_xact_lock(hashtext('p5_forecast_check'))");
    const pending=await client.query(`SELECT 1 FROM qbo_webhook_event
      WHERE id=$1 AND realm_id=$2 AND processed_at IS NULL AND received_at=$3::timestamptz FOR UPDATE`,
      [e.id,ctx.realm,e.stamp]);
    if(!pending.rows.length)return false;
    const save=(sql:string,args:unknown[])=>client.query(sql,args);
    if(txn){
      if(row){
        if(!await mirrorTransaction(client,name as Entity,row,ctx.started))throw Error("Read a newer version.");
      }else{
        const removed=await removeTransaction(client,{txn_type:name as Entity,qbo_id:id},ctx.started);
        if(!removed&&(await client.query(`SELECT 1 FROM ${mirrorTable(name as Entity)} WHERE txn_type=$1 AND qbo_id=$2`,[name,id])).rows.length)
          throw Error("Recheck a newer version.");
      }
    }else if(row){
      const upserts={Account:upsertAccount,Vendor:upsertVendor,Customer:upsertCustomer,Class:upsertClass,TimeActivity:upsertTimeActivity};
      const tables={Account:"qbo_account",Vendor:"qbo_vendor",Customer:"qbo_customer",Class:"qbo_class",TimeActivity:"qbo_time_activity"};
      const key=name as keyof typeof upserts;
      const newer=await client.query(`SELECT 1 FROM ${tables[key]} WHERE qbo_id=$1 AND (synced_at>$2::timestamptz
         OR CASE WHEN raw->>'SyncToken' ~ '^[0-9]+$' AND $3::text ~ '^[0-9]+$'
          THEN (raw->>'SyncToken')::numeric > $3::text::numeric ELSE false END) FOR UPDATE`,[id,ctx.started,row.SyncToken??null]);
      if(newer.rows.length)throw Error("Newer record available.");
      await upserts[key](row,save);
    }
    await client.query("UPDATE qbo_webhook_event SET processed_at=clock_timestamp(),error=NULL WHERE id=$1",[e.id]);
    return true;
  });
  if(!ack)return false;
  // The live webhook path alone dispatches workflows. Scheduled catch-up
  // installs data directly, without importing this handler.
  if(txn&&row)await applyWorkflow(name as Entity,row);
  else if(name==="Vendor"&&row)await linkVendor(row).catch(()=>undefined);
  else if(name==="Estimate"&&!row){
    try{await (await import("../../scopes/qbo.ts")).onEstimateDeleted(id);}
    catch{console.error("[scopes] An estimate deletion needs a check.");}
  }
  return true;
}

export type WebhookProcessSummary = {processed:number;failed:number};

/** Drain all rows present on entry. Keyset pagination avoids skipping the
 * second batch after successes disappear, and visits each failure once. */
export async function processPendingWebhookEvents(limit=50):Promise<WebhookProcessSummary>{
  const pageSize=Number.isSafeInteger(limit)?Math.max(1,Math.min(500,limit)):50;
  const [batch]=await query<{realm:string;stop:string|null}>(`SELECT c.realm_id AS realm,max(e.id)::text AS stop
    FROM qbo_connection c JOIN qbo_webhook_event e ON c.realm_id=e.realm_id
    WHERE c.id=1 AND e.processed_at IS NULL GROUP BY c.realm_id`);
  let processed=0,failed=0,after="0";
  while(batch?.stop){
    const pending=await query<Change>(`SELECT id::text,entity_name,entity_id,operation,realm_id,received_at::text AS stamp
      FROM qbo_webhook_event e WHERE processed_at IS NULL AND realm_id=$1 AND e.id>$2 AND e.id<=$3
      ORDER BY e.id LIMIT $4`,[batch.realm,after,batch.stop,pageSize]);
    if(!pending.length)break;
    for(const e of pending){
      after=e.id;
      try{if(await applyEvent(e))processed++;}
      catch{
        failed++;
        await query(`UPDATE qbo_webhook_event SET error='Waiting for QuickBooks confirmation. Check again.'
          WHERE id=$1 AND realm_id=$2 AND processed_at IS NULL AND received_at=$3::timestamptz`,[e.id,e.realm_id,e.stamp]);
      }
    }
    if(pending.length<pageSize)break;
  }
  if(processed||failed)await query(
    `INSERT INTO integration_health(name,state,last_success_at,last_attempt_at,records_processed,last_error)
      VALUES('quickbooks-webhooks',$1,CASE WHEN $2::int>0 THEN now() END,now(),$2,$3)
      ON CONFLICT(name) DO UPDATE SET state=EXCLUDED.state,
        last_success_at=coalesce(EXCLUDED.last_success_at,integration_health.last_success_at),
        last_attempt_at=now(),records_processed=integration_health.records_processed+$2,
        last_error=$3,updated_at=now()`,
    [failed?"degraded":"connected",processed,failed?failed+" change(s) to check.":null]);
  if(processed)await ensureProjectsRegistered();
  return {processed,failed};
}
