import {ledgerSql} from "../../../lib/finance/qbo/txn-store.ts";
import {createHash} from "node:crypto";
import type {PoolClient} from "pg";
import {z} from "zod";
import {qboLink} from "../../../lib/finance/dashboard.ts";
import {transaction} from "../../../lib/db.ts";
import {day,month,type Book,type Snapshot} from "./model.ts";
import type {Txn} from "./statement.ts";
import {bankActivity} from "./map-bank.ts";
import {lockedChange} from "./period-lock.ts";

type Identity={role:string;today:string;realm:string|null};
async function identity(db:PoolClient,actor:number){
  return (await db.query<Identity>(`SELECT role,
    (clock_timestamp() AT TIME ZONE 'America/Boise')::date::text AS today,
    (SELECT realm_id FROM qbo_connection WHERE id=1) AS realm
    FROM app_user WHERE id=$1 AND is_active AND role IN ('administrator','manager') FOR SHARE`,[actor])).rows[0];
}

// Caller holds the plan lock. A reopened month is editable by its opener,
// never by a second browser user merely because someone else reopened it.
export async function checkPeriodPermission(db:PoolClient,actor:number,before:Book,after:Book){
  const user=await identity(db,actor);
  if(!user)return "Your finance access changed. Please sign in again.";
  const denied=lockedChange(before,after,user.today);
  if(!denied||user.role!=="administrator"||!user.realm)return denied;
  const records=await db.query<{period:string}>(`SELECT period FROM
    (SELECT DISTINCT ON (object_id) action,actor_id,next->>'period' AS period FROM finance_audit
     WHERE object_kind='cash_month' AND next->>'realm'=$1 ORDER BY object_id,id DESC) AS latest
    WHERE action='month_reopened' AND actor_id=$2`,[user.realm,actor]);
  return lockedChange(before,after,user.today,new Set(records.rows.map(r=>r.period)));
}

const key=z.string().regex(/^20\d\d-(0[1-9]|1[012])$/);
const form=z.strictObject({
  period:key,change:z.enum(["reopen","reclose"]),reason:z.string().trim().min(4).max(240),
  revision:z.string().regex(/^[a-f0-9]{64}$/)
});
export type PeriodChange=z.infer<typeof form>;
const digest=(rows:unknown)=>createHash("sha256").update(JSON.stringify(rows)).digest("hex");

type Posted={date:string;amount:number;key:string;label?:string;source?:string};
type Statements={
  totalIn:number; totalOut:number; count:number; partial:boolean;
  closing:number|null; opening:number|null; fingerprint:string; lines:Posted[];
};
type Capture={
  period:string; realm:string; source:string; version:string; posted:Statements; initialBook?:Book;
  snapshotDate:string; funded:number; hold:number; target:number; tax:number;
};
type Log={action:string;actor:string|null;version:string;at:string;reason:string;data:Capture};

// Recognize exactly the same bank-side movements as the current Money Map.
// A correction to classifications can matter even when amounts are equal.
export function cashActivity(rows:Txn[],accounts:string[],period:string,bank:number|null):Statements{
  const {items,partial}=bankActivity(rows,accounts);
  const lines:Posted[]=[];
  const source=new Map(rows.filter(r=>r.date.slice(0,7)===period).map(r=>{
    const raw=Object.fromEntries(Object.entries(r.raw).filter(([k])=>k!=="MetaData"&&k!=="SyncToken"));
    return [r.txn_type+":"+r.qbo_id,digest({...r,raw})];
  }));
  let totalIn=0,totalOut=0,after=0;
  for(const item of items){
    const key=item.date.slice(0,7);
    if(key>period){after+=item.amount;continue}
    if(key!==period)continue;
    lines.push({date:item.date,key:item.id,amount:item.amount,label:item.label,source:source.get(item.id)});
    if(item.amount>0)totalIn+=item.amount;else totalOut-=item.amount;
  }
  // Reverse later postings only when both bank and source mappings are
  // available. Closing a month never certifies bank reconciliation.
  const closing=bank===null||partial?null:bank-after;
  return {totalIn,totalOut,count:lines.length,partial,closing,lines,
    opening:closing===null?null:closing-totalIn+totalOut,fingerprint:digest([accounts,...source])};
}

// Compare by QuickBooks transaction identity. A date shift within the same
// month is a correction even when net cash and both totals stay the same.
function comparison(baseline:Capture|undefined,current:Capture){
  const old=new Map(baseline?.posted.lines.map(r=>[r.key,r]));
  const now=new Map(current.posted.lines.map(r=>[r.key,r]));
  const keys=new Set([...old.keys(),...now.keys()]);
  return Array.from(keys,key=>{
    const a=old.get(key),b=now.get(key);
    const [type,id]=key.split(":");
    const status=!baseline?"Posted":!a?"Added":!b?"Removed":
      (a.amount!==b.amount||a.date!==b.date||(a.source!=null&&a.source!==b.source)||(a.label!=null&&a.label!==b.label))?"Changed":"Unchanged";
    return {key,label:b?.label||a?.label||type,status,
      before:a?.amount??null,now:b?.amount??null,date:b?.date??a!.date,priorDate:a?.date,
      changed:status!=="Posted"&&status!=="Unchanged",link:b?qboLink(type,id):null};
  }).sort((a,b)=>Number(b.changed)-Number(a.changed)||b.date.localeCompare(a.date)||a.key.localeCompare(b.key));
}

async function latest(db:PoolClient,id:string){
  return (await db.query<Log>(`SELECT action,actor_id::text AS actor,id::text AS version,
    to_char(created_at AT TIME ZONE 'America/Boise','Mon DD, YYYY HH24:MI') AS at, reason, next AS data
    FROM finance_audit WHERE object_kind='cash_month' AND object_id=$1 ORDER BY id DESC LIMIT 1`,[id])).rows[0];
}

type Basis=Pick<Snapshot,"today"|"bank"|"balanceSync"|"savings"|"tax"|"held"|"reserve"|"sync"|"fresh"|"evidence">;
async function capture(db:PoolClient,period:string,realm:string,d:Basis,version:string):Promise<Capture>{
  const bankRows=await db.query<{id:string}>("SELECT qbo_id AS id FROM qbo_account WHERE active AND account_type='Bank' AND sub_type IS DISTINCT FROM 'UndepositedFunds' ORDER BY qbo_id");
  const ledger=await db.query<Txn>(`SELECT txn_type,qbo_id,txn_date::text AS date,total::text AS amount,raw
    FROM ${ledgerSql} ledger WHERE txn_date BETWEEN $1::date AND $2::date
    AND txn_type NOT IN ('Estimate','PurchaseOrder','Bill','Invoice','CreditMemo','VendorCredit')
    ORDER BY txn_date,txn_type,qbo_id`,[period+"-01",d.today]);
  const balance=d.fresh&&d.balanceSync&&!d.evidence?.pending&&Number.isSafeInteger(d.bank)?d.bank:null;
  const posted=cashActivity(ledger.rows,bankRows.rows.map(r=>r.id),period,balance);
  // All other versions reference immutable cash_plan_saved records. Preserve
  // the complete starting configuration before it has its own audit ID.
  const initialBook=version==="0"?await (await import("./store.ts")).initialPlan():undefined;
  return {period,realm,source:d.evidence?.revision||d.sync,version,initialBook,posted,snapshotDate:d.today,
    funded:d.savings,hold:d.held,target:d.reserve,tax:d.tax};
}

async function writeSnapshot(db:PoolClient,actor:number|null,reason:string,next:Capture,old?:Log,reopen=false){
  await db.query(`INSERT INTO finance_audit(actor_id,action,object_kind,object_id,previous,next,reason)
    VALUES ($1,$2,'cash_month',$3,$4::jsonb,$5::jsonb,$6)`,[
    actor,reopen?"month_reopened":"month_closed",next.realm+":"+next.period,
    old?JSON.stringify({version:old.version,action:old.action}):null,JSON.stringify(next),reason]);
}

// Calendar protection applies even if this job was offline at midnight.
// A restart can append a checkpoint but cannot overwrite a correction or close.
export async function captureLastMonth(d:Basis){
  const period=day(d.today.slice(0,7)+"-01",-1).slice(0,7);
  return transaction(async db=>{
    await db.query("SELECT pg_advisory_xact_lock(501204, 1)");
    const company=(await db.query<{realm:string}>(`SELECT realm_id AS realm FROM qbo_connection
       WHERE id=1 AND (now() AT TIME ZONE 'America/Boise')::date=$1::date
       AND refresh_expires_at>now() FOR SHARE`,[d.today])).rows[0];
    if(!company||await latest(db,company.realm+":"+period))return false;
    const prior=await db.query<{id:string}>(`SELECT id::text AS id FROM finance_audit
      WHERE action='cash_plan_saved' AND object_kind='cash_plan' AND object_id='company'
      AND (created_at AT TIME ZONE 'America/Boise')::date<$1::date ORDER BY finance_audit.id DESC LIMIT 1`,[d.today.slice(0,7)+"-01"]);
    const data=await capture(db,period,company.realm,d,prior.rows[0]?.id??"0");
    await writeSnapshot(db,null,"Automatic Boise month close. Reconciliation is separate.",data);
    return true;
  });
}

function summary(c:Capture) {
  const {opening,totalIn,totalOut,closing,count,partial}=c.posted;
  return {version:c.version,opening,totalIn,totalOut,closing,count,partial,
    funded:c.funded,hold:c.hold,target:c.target,tax:c.tax,snapshotDate:c.snapshotDate};
}

// For a reopened month, retain the original close as the comparison until
// reclose. Derive the proposed totals independently on each request.
export async function monthHistory(actor:number,d:Basis,selected?:string,change?:PeriodChange){
  const period=selected===undefined?day(d.today.slice(0,7)+"-01",-1).slice(0,7):key.parse(selected);
  const edit=change===undefined?null:form.parse(change);
  if(period>=d.today.slice(0,7)||period<"2000-01")throw Error("Select a past month.");
  return transaction(async db=>{
    await db.query("SELECT pg_advisory_xact_lock(501204, 1)");
    const user=await identity(db,actor);
    if(!user?.realm||user.today!==d.today)throw Error("Check access to the company.");
    const id=user.realm+":"+period;
    const version=(await db.query<{version:string}>(`SELECT id::text AS version FROM finance_audit
      WHERE object_kind='cash_plan' AND object_id='company' AND action='cash_plan_saved' ORDER BY id DESC LIMIT 1`)).rows[0]?.version??"0";
    const current=await capture(db,period,user.realm,d,version);
    let prior=await latest(db,id);
    const revision=()=>digest([id,prior?.version,current.version,current.source,current.posted.fingerprint,current.posted.closing]);
    if(edit){
      if(user.role!=="administrator"||edit.period!==period||edit.revision!==revision()||
         (prior?.action==="month_reopened")!==(edit.change==="reclose"))throw Error("Reload before changing this month.");
      if(edit.change==="reopen"&&prior){
        await writeSnapshot(db,actor,edit.reason,prior.data,prior,true);
      }else await writeSnapshot(db,actor,edit.reason,current,prior,edit.change==="reopen");
      prior=await latest(db,id);
    }
    const log=(await db.query<{at:string;actor:string|null;action:string;reason:string;version:string;closing:number|null}>(
      `SELECT to_char(created_at AT TIME ZONE 'America/Boise','Mon DD, YYYY HH24:MI') AS at,actor_id::text AS actor,
       action,reason,next->>'version' AS version,(next#>>'{posted,closing}')::bigint::float8 AS closing
       FROM finance_audit WHERE object_kind='cash_month' AND object_id=$1 ORDER BY id DESC LIMIT 30`,[id])).rows;
    const baseline=prior?.data;
    return {
      period,latest:month(d.today.slice(0,7)+"-01",-1).slice(0,7),revision:revision(),log,
      administrator:user.role==="administrator",mine:prior?.actor===String(actor),open:prior?.action==="month_reopened",
      changed:!!baseline&&(baseline.posted.fingerprint!==current.posted.fingerprint||
        baseline.posted.closing!==current.posted.closing||baseline.posted.partial!==current.posted.partial),
      baseline:baseline?summary(baseline):null,current:summary(current),activity:comparison(baseline,current)
    };
  });
}
export type MonthHistory=Awaited<ReturnType<typeof monthHistory>>;
