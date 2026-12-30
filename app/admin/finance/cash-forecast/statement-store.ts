import {ledgerSql} from "../../../lib/finance/qbo/txn-store.ts";
import {createHash} from "node:crypto";
import {z} from "zod";
import {query,transaction} from "../../../lib/db.ts";
import {ledgerLine,type Ledger,type Txn,type BankCheck,type CheckLog} from "./statement.ts";
import type {PoolClient} from "pg";

const period=z.strictObject({account:z.string().regex(/^\d{1,25}$/),from:z.iso.date(),to:z.iso.date()});
const dollars=z.number().int().min(-1e14).max(1e14);
const key=z.string().regex(/^[a-f0-9]{64}$/);
const review=period.extend({revision:key,digest:key,count:z.number().int().min(1).max(5000),net:dollars,
  opening:dollars,closing:dollars,unresolved:z.number().int().min(0).max(10001),reference:z.string().trim().min(2).max(90).refine(v=>!/(?:\d[ -]?){8}/.test(v))});
const hash=(value:unknown)=>createHash("sha256").update(JSON.stringify(value)).digest("hex");
type Range=z.infer<typeof period>;
async function extract(db:PoolClient,p:Range){
 if(p.from>p.to||Date.parse(p.to)-Date.parse(p.from)>100*86400000)throw Error("Check dates.");
 const a=(await db.query<{realm:string;card:boolean}>(`SELECT c.realm_id AS realm,a.account_type='Credit Card' AS card
 FROM qbo_account a CROSS JOIN qbo_connection c WHERE a.qbo_id=$1 AND a.active AND
 a.account_type IN ('Bank','Credit Card') AND $2::date<=(now() AT TIME ZONE 'America/Boise')::date
 AND c.refresh_expires_at>now() FOR SHARE`,[p.account,p.to])).rows[0];
 if(!a)throw Error("Check the account.");
 const rows=(await db.query<Txn>(`SELECT txn_type,qbo_id,txn_date::text AS date,total::text AS amount,raw FROM ${ledgerSql} ledger
   WHERE txn_date BETWEEN $1::date AND $2::date AND txn_type NOT IN ('Estimate','PurchaseOrder','Bill','Invoice','CreditMemo','VendorCredit')
   ORDER BY txn_date,txn_type,qbo_id LIMIT 5001`,[p.from,p.to])).rows;
 const lines:Ledger["lines"]=[],affected:Txn[]=[];
 let unsupported=0;
 for(const row of rows){
   const line=ledgerLine(row,p.account,a.card);
   if(line){lines.push(line);affected.push(row)}
   else if(JSON.stringify(row.raw,(k,v)=>k.endsWith("AccountRef")&&v?.value===p.account?"__check_this_account__":v).includes("__check_this_account__")){unsupported++;affected.push(row)}
 }
 const ledger:Ledger={revision:hash([a.realm,p.account,p.from,p.to,affected]),lines,unsupported,limited:rows.length>5000};
 return {ledger,realm:a.realm};
}
export async function ledgerFor(raw:unknown){
 const p=period.parse(raw);
 return transaction(async db=>(await extract(db,p)).ledger);
}
export async function logStatement(actor:number,raw:unknown){
 const r=review.parse(raw);
 if(r.opening+r.net!==r.closing)return false;
 return transaction(async db=>{
   await db.query("SELECT pg_advisory_xact_lock(hashtext('statement-check'))");
   const {ledger,realm}=await extract(db,r);
   if(ledger.limited||ledger.revision!==r.revision)return false;
   const id=realm+":"+r.account;
   const duplicate=await db.query(`SELECT 1 FROM finance_audit WHERE object_kind='statement_check' AND object_id=$1
     AND next->>'digest'=$2 AND next->>'revision'=$3 LIMIT 1`,[id,r.digest,r.revision]);
   if(duplicate.rows.length)return false;
   const delta=r.net-ledger.lines.reduce((s,l)=>s+l.amount,0);
   const summary={...r,delta,unresolved:Math.max(r.unresolved,Math.abs(r.count-ledger.lines.length))+ledger.unsupported};
   await db.query(`INSERT INTO finance_audit(actor_id,action,object_kind,object_id,next,reason)
     VALUES($1,'statement_compared','statement_check',$2,$3::jsonb,'Read-only CSV comparison. No bank match or statement close.')`,[actor,id,JSON.stringify(summary)]);
   return true;
 });
}
export async function logFeed(actor:number,count:number,prior:string|null){
 if(!Number.isSafeInteger(count)||count<0||count>100000)return false;
 return transaction(async db=>{
   await db.query("SELECT pg_advisory_xact_lock(hashtext('feed-check'))");
   const r=(await db.query<{realm:string;at:Date|null}>(`SELECT realm_id AS realm,(SELECT created_at FROM finance_audit
     WHERE object_kind='feed_check' AND object_id=realm_id AND created_at>=qbo_connection.connected_at ORDER BY id DESC LIMIT 1) AS at FROM qbo_connection
     WHERE refresh_expires_at>now() FOR SHARE`)).rows[0];
   if(!r||(r.at?new Date(r.at).toISOString():null)!==prior)return false;
   await db.query(`INSERT INTO finance_audit(actor_id,action,object_kind,object_id,next,reason)
    VALUES($1,'feed_checked','feed_check',$2,jsonb_build_object('count',$3::int),'Finance reported the pending count in QuickBooks. No transactions changed.')`,[actor,r.realm,count]);
   return true;
 });
}
export async function reportChecked(actor:number,raw:unknown){
 const r=period.extend({revision:key,digest:key,closing:dollars,difference:z.literal(0),
   report:z.string().trim().min(4).max(90).refine(v=>!/(?:\d[ -]?){8}/.test(v))}).parse(raw);
 return transaction(async db=>{
   await db.query("SELECT pg_advisory_xact_lock(hashtext('statement-check'))");
   const {ledger,realm}=await extract(db,r);
   if(ledger.limited||ledger.revision!==r.revision)return false;
   const id=realm+":"+r.account;
   const old=(await db.query<{data:CheckLog}>(`SELECT next AS data FROM finance_audit
     WHERE object_kind='statement_check' AND object_id=$1 AND next->>'from'=$2 AND next->>'to'=$3
     ORDER BY id DESC LIMIT 1`,[id,r.from,r.to])).rows[0]?.data;
   if(!old||old.digest!==r.digest||old.revision!==r.revision||old.closing!==r.closing||old.report)return false;
   await db.query(`INSERT INTO finance_audit(actor_id,action,object_kind,object_id,previous,next,reason)
      VALUES($1,'report_reviewed','statement_check',$2,$3::jsonb,$4::jsonb,'Administrator checked a zero-difference QuickBooks report. Manual evidence only.')`,
     [actor,id,JSON.stringify(old),JSON.stringify({...old,report:r.report})]);
   return true;
 });
}
export async function readBankCheck(today:string):Promise<BankCheck>{
 const logs=await query<{kind:string;at:Date;day:string;data:CheckLog}>(`WITH latest AS (
   SELECT DISTINCT ON (object_kind,object_id,next->>'from',next->>'to') object_kind AS kind,
     created_at AS at,(created_at AT TIME ZONE 'America/Boise')::date::text AS day,next AS data
   FROM finance_audit CROSS JOIN qbo_connection c
   WHERE (object_kind='feed_check' AND object_id=c.realm_id AND created_at>=c.connected_at)
      OR (object_kind='statement_check' AND object_id=c.realm_id||':'||(next->>'account'))
   ORDER BY object_kind,object_id,next->>'from',next->>'to',finance_audit.id DESC)
   SELECT * FROM latest ORDER BY at DESC`);
 const row=logs.find(l=>l.kind==="feed_check");
 const feed=row?{at:new Date(row.at).toISOString(),count:row.data.count}:undefined;
 const checks=logs.filter(l=>l.kind==="statement_check").map(r=>({...r.data,at:new Date(r.at).toISOString()}));
 const issues:string[]=[];
 // Past-period edits invalidate the comparison even if the ending amount
 // stays the same. Keep the historical report reference intact.
 for(const check of checks){
   const ledger=await ledgerFor(period.parse({account:check.account,from:check.from,to:check.to})).catch(()=>null);
   if(!ledger||ledger.limited||ledger.revision!==check.revision){
     check.stale=true;
     issues.push("Recheck the statement ending "+check.to+". The entries changed or could not be checked.");
   }else if(!check.report&&(check.unresolved||check.delta)){
     issues.push("Review statement differences through "+check.to+" and confirm the final report in QuickBooks.");
   }
 }
 if(row?.day!==today)issues.push("Check today’s pending bank transactions in QuickBooks.");
 if(feed?.count)issues.push(feed.count+" pending bank items at the last check. Review them in QuickBooks.");
 return {feed,checks,issues};
}
