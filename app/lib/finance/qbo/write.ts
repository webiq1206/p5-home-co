/**
 * Writing to QuickBooks, safely.
 *
 * The failure that matters here is not "the write failed" - it is "the write
 * succeeded and we never found out". A timeout after Intuit committed the
 * record looks identical to a timeout before it, and a naive retry turns one
 * bill into two, which turns into two payments.
 *
 * Three layers stop that:
 *   1. A durable intent row keyed by a DETERMINISTIC idempotency key. The same
 *      logical write can be attempted forever and still only produce one
 *      record, because the second attempt finds the first one's qbo_id.
 *   2. Intuit's own request-id de-duplication, as a shorter-memory backstop for
 *      the window where their commit beat ours.
 *   3. A refusal to auto-retry anything left 'pending'. We do not know what
 *      happened to it, so a human resolves it rather than a loop guessing.
 *
 * Successful writes are folded straight into the read model, so P5 Admin shows
 * the new record immediately instead of waiting for the webhook or the daily
 * pass - both of which will also arrive, idempotently.
 */

import {checkCompany,mirrorContext} from "./mirror.ts";
import { query, queryOne,transaction } from "../../db.ts";
import { qboRequest,QboDuplicateName } from "./client.ts";
import { idempotencyKey, requestId } from "./map.ts";
import {
  TXN_ENTITIES,
  upsertCustomer,
  upsertTxn,
  upsertVendor,
  type QboRow,
} from "./sync.ts";

export type WriteEntity =
  | "Customer"
  | "Vendor"
  | "Invoice"
  | "PurchaseOrder"
  | "Bill"
  | "Estimate";

export type WriteResult = {
  qboId: string;
  syncToken: string | null;
  /** True when this call returned an earlier attempt's record, not a new one. */
  reused: boolean;
  entity: WriteEntity;
  raw: QboRow;
};

type IntentRow = {
  id: string;
  status: string;
  qbo_id: string | null;
  sync_token: string | null;
  attempts: number;
};

/** Minutes after which a still-'pending' intent is treated as needing a human. */
const PENDING_STALE_MINUTES = 10;

/**
 * Fold a written record into the read model immediately.
 *
 * Deliberately best-effort: the write itself has already succeeded and been
 * recorded, so a read-model hiccup must not make the caller think the write
 * failed and retry it. The webhook and the daily sync both re-apply this.
 */
async function mirrorToReadModel(entity: WriteEntity, row: QboRow): Promise<void> {
  try {
    if (entity === "Customer") await upsertCustomer(row);
    else if (entity === "Vendor") await upsertVendor(row);
    else if ((TXN_ENTITIES as readonly string[]).includes(entity)) {
      await upsertTxn(entity as (typeof TXN_ENTITIES)[number], row);
    }
  } catch (error) {
    console.error(
      `[qbo-write] ${entity} written but read-model mirror failed:`,
      (error as Error).message,
    );
  }
}

export type QboWriteInput = {
  entity: WriteEntity;
  operation?: "create" | "update";
  /**
   * Unique in P5's own terms - a project id, a draw number, a vendor's
   * invoice reference. NOT a timestamp: a retry must derive the same key.
   */
  naturalKey: string;
  payload: Record<string, unknown>;
  requestedBy?: number | null;
};

export async function qboWrite(input: QboWriteInput): Promise<WriteResult> {
  const ctx=await mirrorContext();
  await transaction(db=>checkCompany(db,ctx));
  const operation = input.operation ?? "create";
  if(!input.naturalKey.trim())throw Error("A unique reference is required.");
  const payload=JSON.parse(JSON.stringify(input.payload)) as Record<string,unknown>;
  if(operation==="update"){
    if(typeof payload.Id!=="string"||typeof payload.SyncToken!=="string")throw Error("Check the current QuickBooks version.");
    const before=await fetchExisting(input.entity,payload.Id,ctx.realm);
    if(before.SyncToken!==payload.SyncToken)throw Error("This entry changed. Review it again.");
  }
  const key = idempotencyKey(input.entity, operation, input.naturalKey);

  // Claim the intent. ON CONFLICT DO NOTHING means the second caller for the
  // same logical write gets no row back and has to inspect what the first one
  // did, which is exactly the behaviour we want.
  const claimed = await query<{ id: string }>(
    `INSERT INTO qbo_write_intent
       (idempotency_key, entity, operation, payload, requested_by, attempts, status)
     VALUES ($1, $2, $3, $4::jsonb, $5, 1, 'pending')
     ON CONFLICT (idempotency_key) DO NOTHING
     RETURNING id`,
    [key, input.entity, operation, JSON.stringify(payload), input.requestedBy ?? null],
  );

  let intentId: number;
  let requestKey=key;

  if (claimed.length) {
    intentId = Number(claimed[0].id);
  } else {
    const existing = await queryOne<IntentRow & { age_minutes: string; same:boolean }>(
      `SELECT id, status, qbo_id, sync_token, attempts, payload=$2::jsonb AS same,
              EXTRACT(EPOCH FROM (now() - created_at)) / 60 AS age_minutes
         FROM qbo_write_intent WHERE idempotency_key = $1`,
      [key,JSON.stringify(payload)],
    );
    if (!existing) throw new Error("Write intent vanished between insert and read.");

    if(!existing.same && existing.status==="failed" && input.entity==="Customer" && operation==="create"){
      // Preserve the scope platform's one name correction, only after
      // Intuit explicitly rejected the original request with code 6240.
      const [retry]=await query(`UPDATE qbo_write_intent SET status='pending',payload=$2::jsonb,
          attempts=2,last_error=NULL,created_at=now() WHERE id=$1 AND status='failed' AND attempts=1
          AND last_error='Customer name rejected by QuickBooks (6240).'
          AND (payload-'DisplayName')=($2::jsonb-'DisplayName')
          AND left($2::jsonb->>'DisplayName',length(left(payload->>'DisplayName',80))+2)
              =left(payload->>'DisplayName',80)||' (' RETURNING id`,[existing.id,JSON.stringify(payload)]);
      if(!retry)throw Error("Check the original customer request before continuing.");
      intentId=Number(existing.id);
      requestKey=idempotencyKey(input.entity,operation,input.naturalKey+":name-correction");
    }else{
      if(!existing.same)throw Error("This reference already has different details. Review the original entry.");
      // Already done. This is the whole point: return the record we made before.
      if (existing.status === "succeeded" && existing.qbo_id) {
        const raw = await fetchExisting(input.entity, existing.qbo_id,ctx.realm);
        if(!matchesRequested(payload,raw))throw Error("The original entry changed. Check QuickBooks before continuing.");
        return {
          qboId: existing.qbo_id,
          syncToken: typeof raw.SyncToken==="string"?raw.SyncToken:existing.sync_token,
          reused: true,
          entity: input.entity,
          raw,
        };
      }

      if (existing.status === "pending") {
        if (Number(existing.age_minutes) >= PENDING_STALE_MINUTES) {
          await query(
            `UPDATE qbo_write_intent
                SET status = 'needs_review',
                    last_error = 'Left pending; a record may or may not exist in QuickBooks.'
              WHERE id = $1 AND status='pending'`,
            [existing.id],
          );
          throw new Error(
            `A previous ${input.entity} write was left in an unknown state and needs checking in QuickBooks before retrying.`,
          );
        }
        throw new Error(`A ${input.entity} write for this record is already in progress.`);
      }

      // Legacy "failed" entries may have been interrupted after Intuit
      // committed them. Neither those nor held requests can be resubmitted.
      throw Error("Check the original QuickBooks request before doing anything else.");
    }
  }
  let qboId:string|null=null,syncToken:string|null=null;
  try{
    const path="/"+input.entity.toLowerCase()+"?requestid="+encodeURIComponent(requestId(requestKey));
    const data=await qboRequest<Record<string,QboRow>>(path,{
      method:"POST",body:JSON.stringify(payload),signal:AbortSignal.timeout(20000),
    },ctx.realm);
    const ack=data[input.entity];
    if(!ack || typeof ack.Id!=="string" || !ack.Id)throw Error("No confirmation.");
    qboId=ack.Id;
    syncToken=typeof ack.SyncToken==="string"?ack.SyncToken:null;
    if(!syncToken || !/^\d+$/.test(syncToken) || operation==="update" &&
      (payload.Id!==qboId || !/^\d+$/.test(String(payload.SyncToken)) ||
        BigInt(syncToken)<=BigInt(String(payload.SyncToken))))throw Error("Invalid confirmation.");
    const row=await fetchExisting(input.entity,qboId,ctx.realm);
    if(row.SyncToken!==syncToken || row.TotalAmt!==ack.TotalAmt || !matchesRequested(payload,row))
      throw Error("Unverified result.");
    await transaction(async db=>{
      await checkCompany(db,ctx);
      const done=await db.query(`UPDATE qbo_write_intent SET status='succeeded',qbo_id=$2,sync_token=$3,completed_at=now()
          WHERE id=$1 AND status='pending' RETURNING id`,[intentId,qboId,syncToken]);
      if(!done.rows.length)throw Error("Request status changed.");
    });
    await mirrorToReadModel(input.entity,row);
    return {qboId,syncToken,reused:false,entity:input.entity,raw:row};
  }catch(error){
    if(error instanceof QboDuplicateName && operation==="create" && input.entity==="Customer" && !qboId){
      await query(`UPDATE qbo_write_intent SET status='failed',last_error='Customer name rejected by QuickBooks (6240).'
           WHERE id=$1 AND status='pending'`,[intentId]);
      throw error;
    }
    const message="QuickBooks may have saved this request. Check the original record before trying again.";
    await query(`UPDATE qbo_write_intent SET status='needs_review',last_error=$2,qbo_id=$3,sync_token=$4
      WHERE id=$1 AND status='pending'`,[intentId,message,qboId,syncToken]).catch(()=>undefined);
    throw Error(message);
  }
}

// Only provider-added fields are optional. Ignore automatically generated
// subtotal lines, never additional posting lines or changed account refs.
function matchesRequested(expected:unknown,actual:unknown,field=""):boolean{
  if(Array.isArray(expected)){
    if(!Array.isArray(actual))return false;
    const values=field==="Line"&&!expected.some(l=>l?.DetailType==="SubTotalLineDetail")
      ?actual.filter(l=>l?.DetailType!=="SubTotalLineDetail"):actual;
    return expected.length===values.length && expected.every((v,i)=>matchesRequested(v,values[i],String(i)));
  }
  if(expected && typeof expected==="object"){
    if(!actual||typeof actual!=="object"||Array.isArray(actual))return false;
    return Object.entries(expected).every(([key,v])=>
      (!field&&(key==="SyncToken"||key==="sparse"))||matchesRequested(v,(actual as Record<string,unknown>)[key],key));
  }
  return expected===actual;
}

async function fetchExisting(entity:WriteEntity,qboId:string,realm:string):Promise<QboRow>{
  const data=await qboRequest<Record<string,QboRow>>("/"+entity.toLowerCase()+"/"+encodeURIComponent(qboId),
    {method:"GET",cache:"no-store",signal:AbortSignal.timeout(15000)},realm);
  const item=data[entity];
  if(!item || item.Id!==qboId)throw Error("QuickBooks did not confirm the original entry.");
  return item;
}

/**
 * Writes that never resolved. These are the ones that can duplicate money if
 * anyone retries them blindly, so they belong in front of a human.
 */
export async function unresolvedWrites(): Promise<
  { id: number; entity: string; operation: string; status: string; error: string | null }[]
> {
  const rows = await query<{
    id: string;
    entity: string;
    operation: string;
    status: string;
    last_error: string | null;
  }>(
    `SELECT id, entity, operation, status, last_error
       FROM qbo_write_intent
      WHERE status IN ('needs_review','failed')
         OR (status='pending' AND created_at<now()-interval '10 minutes')
      ORDER BY created_at DESC`,
  );
  return rows.map((r) => ({
    id: Number(r.id),
    entity: r.entity,
    operation: r.operation,
    status: r.status,
    error: r.last_error,
  }));
}
