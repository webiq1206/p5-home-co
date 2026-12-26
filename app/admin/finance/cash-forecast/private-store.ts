import {randomUUID} from "node:crypto";
import {z} from "zod";
import {transaction} from "../../../lib/db.ts";
import {schema} from "./store.ts";
import type {Book} from "./model.ts";

const privateInput=z.discriminatedUnion("action",[
  z.strictObject({action:z.literal("list")}),
  z.strictObject({action:z.literal("open"),id:z.uuid()}),
  z.strictObject({action:z.literal("archive"),id:z.uuid()}),
  z.strictObject({action:z.literal("save"),name:z.string().trim().min(1).max(80),
    version:z.string().regex(/^\d{1,19}$/),book:schema})
]);
export type PrivateRequest=Exclude<z.input<typeof privateInput>,{action:"save"}>|
  {action:"save";name:string;version:string;book:Book};
export type PrivateRow={id:string;name:string;version:string;at:string};
export type PrivateResult={rows:PrivateRow[];preview?:Book;note?:string};

// Separate from cash_plan_saved. Opening a case never publishes it, and
// even knowing the UUID cannot retrieve a coworker's plan or another realm.
export async function privatePlans(actor:number,input:unknown):Promise<PrivateResult>{
  const request=privateInput.parse(input);
  return transaction(async db=>{
    await db.query("SELECT pg_advisory_xact_lock(hashtext('money-map-private'),hashtext($1))",[String(actor)]);
    const allowed=await db.query<{realm:string}>(`SELECT c.realm_id AS realm FROM app_user u CROSS JOIN qbo_connection c
      WHERE u.id=$1 AND u.is_active AND u.role IN ('administrator','manager') AND c.id=1 FOR SHARE`,[actor]);
    const realm=allowed.rows[0]?.realm;
    if(!realm)throw Error("No company access");
    const params=[actor,realm];
    const filter=`actor_id=$1 AND object_kind='cash_private' AND next->>'realm'=$2`;
    let preview:Book|undefined,note:string|undefined;
    if(request.action==="save"){
      if(JSON.stringify(request.book).length>350000)throw Error("Draft too large");
      const data={realm,version:request.version,name:request.name,book:request.book};
      await db.query(`INSERT INTO finance_audit(actor_id,action,object_kind,object_id,next,reason)
        VALUES ($1,'private_plan_saved','cash_private',$2,$3::jsonb,'Private plan only')`,
        [actor,randomUUID(),JSON.stringify(data)]);
      note="Saved privately. The operating plan is unchanged.";
    }else if(request.action!=="list"){
      const item=(await db.query<{action:string;data:{book:unknown}}>(
        `SELECT action,next AS data FROM finance_audit WHERE ${filter} AND object_id=$3 ORDER BY id DESC LIMIT 1`,
        [...params,request.id])).rows[0];
      if(item?.action!=="private_plan_saved")throw Error("Draft unavailable");
      if(request.action==="open"){
        preview=schema.parse(item.data.book);
      }else{
        await db.query(`INSERT INTO finance_audit(actor_id,action,object_kind,object_id,next,reason)
          VALUES ($1,'private_plan_archived','cash_private',$2,$3::jsonb,'Private plan archived')`,
          [actor,request.id,JSON.stringify({realm})]);
        note="Archived. The original revision stays in your private history.";
      }
    }
    const rows=(await db.query<PrivateRow>(`SELECT object_id AS id, next->>'name' AS name,next->>'version' AS version,
        to_char(created_at AT TIME ZONE 'America/Boise','Mon DD, YYYY HH24:MI') AS at FROM
        (SELECT DISTINCT ON (object_id) object_id,next,action,id,created_at FROM finance_audit
         WHERE ${filter} ORDER BY object_id,id DESC) AS latest
      WHERE action='private_plan_saved' ORDER BY latest.id DESC`,params)).rows;
    return {rows,preview,note};
  });
}
