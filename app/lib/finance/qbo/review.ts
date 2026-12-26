import type {PoolClient} from "pg";
import {createHash} from "node:crypto";
import {z} from "zod";
import {query,transaction} from "../../db.ts";
import {mirrorContext,checkCompany,mirrorTransaction} from "./mirror.ts";
import {qboRequest} from "./client.ts";
import {requestId,idempotencyKey} from "./map.ts";
import {syncReports} from "./reports.ts";
import {syncBalance} from "./balance.ts";
import {billCoveredSql,costStateSql,costLineEvidenceSql,costSiblingsSql,safeLinesSql,type CostState} from "./shared-cost.ts";
import type {QboRow} from "./sync.ts";
import {needsOwner} from "./inbox.ts";

const id=z.string().regex(/^\d{1,30}$/);
const schema=z.strictObject({kind:z.enum(["Bill","Purchase","Deposit"]),id,line:id,version:id,
  standalone:z.literal(true).optional(),account:id.or(z.literal("")),job:id.or(z.literal("")),reason:z.string().trim().min(3).max(180),preview:z.string().regex(/^[a-f0-9]{64}$/).optional()});
export type Choice=z.infer<typeof schema>;
type Ref={value?:string;name?:string};
type Detail={AccountRef?:Ref;CustomerRef?:Ref;ItemRef?:Ref;BillableStatus?:string;TaxCodeRef?:Ref;Entity?:unknown};
type RowLine={Id?:string;Amount?:number;DetailType?:string;Description?:string;LinkedTxn?:unknown[];AccountBasedExpenseLineDetail?:Detail;DepositLineDetail?:Detail;ItemBasedExpenseLineDetail?:Detail};
type Source=QboRow&{Line?:RowLine[];SyncToken?:string;TotalAmt?:number;TxnDate?:string;EntityRef?:Ref;VendorRef?:Ref;
  LinkedTxn?:unknown[];Balance?:number;CurrencyRef?:Ref;AccountRef?:Ref;DepositToAccountRef?:Ref};
type Option={id:string;name:string;type:string};
type Kind=Choice["kind"];
const reviewMode=(): "production"|"sandbox"=>process.env.QBO_ENV==="sandbox"?"sandbox":"production";
// A quiet queue is not proof that an edit ever reached QuickBooks. Require both
// audit events and the completed intent from the same company and environment.
// P5 answers, old saves without that evidence and generic writes never qualify.
async function correctionEvidence(){
  const mode=reviewMode();
  const [result]=await query<{confirmed:number;last_confirmed:string|null;awaiting:number}>(`
    WITH company AS (
      SELECT realm_id FROM qbo_connection c WHERE id=1 AND refresh_expires_at>now()
        AND NOT EXISTS(SELECT 1 FROM qbo_report WHERE report_key='finance-company'
          AND raw->>'realm' IS DISTINCT FROM c.realm_id)
    ), requests AS (
      SELECT DISTINCT ON (a.next->>'key') a.*, c.realm_id
      FROM company c JOIN finance_audit a ON a.next->>'realm'=c.realm_id
      WHERE a.object_kind='book_review' AND a.action='review_requested' AND a.next->>'mode'=$1
      ORDER BY a.next->>'key', a.id DESC
    ), proof AS (
      SELECT r.realm_id, w.completed_at,
        coalesce(w.status='succeeded' AND w.completed_at IS NOT NULL AND w.qbo_id=w.payload->>'Id'
          AND w.requested_by=r.actor_id AND w.payload->>'SyncToken'=r.previous->>'version'
          AND EXISTS(SELECT 1 FROM finance_audit s WHERE s.id>r.id AND s.object_kind='book_review'
            AND s.action='review_saved' AND s.actor_id=r.actor_id AND s.object_id=r.object_id
            AND s.next->>'key'=w.idempotency_key AND s.next->>'version'=w.sync_token
            AND s.next->>'realm'=r.realm_id AND s.next->>'mode'=$1),false) AS checked
      FROM requests r LEFT JOIN qbo_write_intent w ON w.idempotency_key=r.next->>'key'
        AND w.operation='update' AND w.entity IN ('Purchase','Bill','Deposit')
    )
    SELECT count(*) FILTER(WHERE p.checked)::int AS confirmed,
      max(p.completed_at) FILTER(WHERE p.checked)::text AS last_confirmed,
      count(*) FILTER(WHERE NOT p.checked)::int AS awaiting
    FROM company c LEFT JOIN proof p ON c.realm_id=p.realm_id GROUP BY c.realm_id`,[mode]);
  return result?{mode,confirmed:result.confirmed,awaiting:result.awaiting,
    lastConfirmed:result.last_confirmed?new Date(result.last_confirmed).toISOString():null}:null;
}
// Pause any combination immediately at the server boundary while leaving
// the inbox, bank evidence and saved answers available to Finance.
function disabled(kind:Kind){
 const list=(process.env.P5_PAUSE_BOOK_EDITS??"").toLowerCase().split(/[,\s]+/);
 return list.includes("all")||list.includes(kind.toLowerCase());
}
const expense=["Cost of Goods Sold","Expense","Other Expense"];
const income=["Income","Other Income"];
const catchall=/uncategorized|ask my accountant|unassigned|suspense/i;
const detail=(l:RowLine)=>l.AccountBasedExpenseLineDetail??l.ItemBasedExpenseLineDetail??l.DepositLineDetail;
const cents=(v:number)=>Math.round(v*100);
const fingerprint=(value:unknown)=>createHash("sha256").update(JSON.stringify(value,(_,x)=>x && typeof x==="object" && !Array.isArray(x)?Object.fromEntries(Object.keys(x).sort().map(k=>[k,x[k]])):x)).digest("hex");
function link(kind:Kind,key:string){
  return "https://qbo.intuit.com/app/"+({Purchase:"expense",Deposit:"deposit",Bill:"bill"}[kind])+"?txnId="+encodeURIComponent(key);
}
type ReviewViewer={role:string;isActive:boolean};
export const canPostReview=(user?:ReviewViewer|null)=>!!user?.isActive&&user.role==="administrator";
type Decision={possibleRepeat?:boolean;answer?:"job"|"unsure"|"changed";suggestedJob?:string;blocked?:boolean;answerId?:string};
type ReviewRecord={kind:Kind;raw:Source;states:(CostState|null)[];blocked:boolean;realm:string|null;connection:string|null};
const reviewSql=`SELECT t.txn_type AS kind,t.raw,c.realm_id AS realm,c.connected_at::text AS connection,
  EXISTS(SELECT 1 FROM qbo_write_intent wi WHERE wi.entity=t.txn_type
    AND wi.payload->>'Id'=t.qbo_id AND wi.status IN ('pending','needs_review')) AS blocked,
  ARRAY(SELECT ${costStateSql}
        FROM generate_series(1,jsonb_array_length(${safeLinesSql})) AS l(line_no)
        ORDER BY l.line_no) AS states
  FROM qbo_txn t LEFT JOIN qbo_connection c ON c.id=1`;

export function reviewRows(kind:Kind,raw:Source,accounts:Option[],jobs:Option[],record?:ReviewRecord){
  const deposit=kind==="Deposit";
  const lines=Array.isArray(raw.Line)?raw.Line:[];
  const types=deposit?income:expense;
  const valid=raw.TxnDate&&z.iso.date().safeParse(raw.TxnDate).success&&typeof raw.TotalAmt==="number"&&raw.TotalAmt>0&&Math.abs(cents(raw.TotalAmt)/100-raw.TotalAmt)<1e-7&&Number.isSafeInteger(cents(raw.TotalAmt))&&raw.Credit!==true&&(!raw.CurrencyRef||raw.CurrencyRef.value==="USD")&&
    !raw.LinkedTxn?.length && !raw.TxnTaxDetail && !raw.ProjectRef && !raw.CustomerRef && !raw.RecurDataRef && !raw.sparse &&
    (kind!=="Bill"||raw.Balance===raw.TotalAmt) &&
    !/void|deleted/i.test(String(raw.TxnStatus??raw.status??""))&&
    id.safeParse(raw.Id).success&&id.safeParse(raw.SyncToken).success&&
    lines.length===new Set(lines.map(l=>l.Id)).size&&
    lines.every(l=>id.safeParse(l.Id).success&&typeof l.Amount==="number"&&l.Amount>=0&&Math.abs(cents(l.Amount)/100-l.Amount)<1e-7&&
      [l.AccountBasedExpenseLineDetail,l.ItemBasedExpenseLineDetail,l.DepositLineDetail].filter(Boolean).length===1&&
      !("ProjectRef" in (detail(l)??{}))&&!!(l as unknown as Record<string,unknown>)[String(l.DetailType)]&&
      (deposit?l.DetailType==="DepositLineDetail":l.DetailType==="AccountBasedExpenseLineDetail"||l.DetailType==="ItemBasedExpenseLineDetail")&&
      !l.LinkedTxn?.length&&detail(l)&&(!detail(l)?.BillableStatus||detail(l)?.BillableStatus==="NotBillable"))&&
    lines.reduce((n,l)=>n+cents(l.Amount??0),0)===cents(raw.TotalAmt)&&
    (!deposit||(!raw.LinkedTxn?.length&&lines.length===1&&!detail(lines[0])?.Entity));
  return lines.flatMap((line,i)=>{
    const d=detail(line);
    if(!line.Amount||!d)return [];
    const job=d.CustomerRef?.value??"",account=d.AccountRef?.value??"";
    const pick=accounts.find(a=>a.id===account);
    const cat=pick?.name??d.AccountRef?.name??d.ItemRef?.name??"Check in QuickBooks";
    const jobName=jobs.find(j=>j.id===job)?.name??d.CustomerRef?.name??(job?"Check in QuickBooks":"No job assigned");
    const unknown=catchall.test(cat);
    const item=!!d.ItemRef;
    const allowed=!record?.blocked&&!!valid&&!!line.Id&&(!job||jobs.some(j=>j.id===job))&&
       (item?!deposit:!!pick&&(types.includes(pick.type)||deposit&&unknown&&pick.type==="Other Current Asset"));
    const needsJob=!deposit&&!job&&!unknown&&(pick?.type==="Cost of Goods Sold"||item||(kind==="Bill"&&!!pick&&expense.includes(pick.type)));
    const state=needsJob?record?.states[i]:null;
    const [status,answerId]=state?.split("#")??[];
    const shared:"note"|"confirmed"|""=status==="note"||status==="confirmed"?status:"";
    const suggestedJob=status?.startsWith("job:")?status.slice(4):"";
    const suggestion=suggestedJob&&jobs.find(j=>j.id===suggestedJob);
    const decision:Decision={answerId,blocked:!!record?.blocked};
    if(suggestion){decision.answer="job";decision.suggestedJob=suggestion.id}
    else if(status==="unsure")decision.answer="unsure";
    else if(status==="changed"||suggestedJob)decision.answer="changed";
    // Bind a P5-only decision to the exact line shown, including the company and version.
    const shareToken=state&&record?.realm&&!record.blocked&&line.Id&&line.Amount>0?
      fingerprint([record.realm,record.connection,kind,raw.Id,raw.SyncToken,identity(raw),line,cat,state]):"";
    const flag=record?.blocked?"Check the last save in QuickBooks":unknown?"Choose a category":needsJob&&!shared?"Which job was this for?":"";
    return [{kind,id:raw.Id,version:raw.SyncToken??"",line:line.Id??String(i),date:raw.TxnDate??"",
      title:raw.VendorRef?.name??raw.EntityRef?.name??line.Description?.slice(0,80)??(kind+" "+(raw.DocNumber||raw.Id)),
      label:line.Description?.slice(0,100)??"",amount:cents(line.Amount),job,account,jobName,cat,allowed,flag,item,
      shared,shareToken,link:link(kind,raw.Id),...decision}];
  });
}
// The displayed queue, P5 answer path and both stages of a QuickBooks edit
// must agree even when another transaction appeared since the page loaded.
type ReviewLine=ReturnType<typeof reviewRows>[number];
const repeatKey=(r:ReviewLine)=>JSON.stringify([r.title.trim().toLowerCase(),r.date,Math.abs(r.amount)]);
function countKeys(rows:ReviewLine[]){
  const counts=new Map<string,number>();
  for(const row of rows){
    const key=repeatKey(row);
    counts.set(key,(counts.get(key)??0)+1);
  }
  return counts;
}
async function checkUnique(lines:ReviewLine[],db?:PoolClient){
  const sql=`SELECT txn_type AS kind,raw FROM qbo_txn
        WHERE txn_type IN ('Purchase','Bill','Deposit') AND total>0
          AND raw->>'TxnDate'=ANY($1::text[])`;
  const dates=[...new Set(lines.map(r=>r.date))];
  type RecordLine={kind:Kind;raw:Source};
  const records=db?(await db.query<RecordLine>(sql,[dates])).rows:await query<RecordLine>(sql,[dates]);
  const current=records.flatMap(r=>reviewRows(r.kind,r.raw,[],[]));
  const counts=countKeys(current);
  return lines.every(row=>counts.get(repeatKey(row))===1&&current.some(r=>
    r.kind===row.kind&&r.id===row.id&&r.line===row.line&&r.version===row.version&&repeatKey(r)===repeatKey(row)));
}
const repeatWarning={message:"This line changed or matches another entry for the same date, amount and name. Check both in QuickBooks before continuing."};

async function options(){
  const [accounts,jobs]=await Promise.all([
    query<Option>("SELECT qbo_id AS id, COALESCE(raw->>'FullyQualifiedName',name) AS name,account_type AS type FROM qbo_account WHERE active ORDER BY name"),
    query<Option>(`SELECT c.qbo_id AS id,c.display_name AS name,'job' AS type FROM qbo_customer c WHERE active AND NOT EXISTS (SELECT 1 FROM p5_project inactive WHERE inactive.qbo_customer_id=c.qbo_id AND inactive.status IN ('Closed','Cancelled')) AND
      (is_project OR EXISTS (SELECT 1 FROM p5_project p WHERE p.qbo_customer_id=c.qbo_id AND p.status NOT IN ('Closed','Cancelled'))) ORDER BY name`)
  ]);
  const choices=(types:string[])=>accounts.filter(a=>types.includes(a.type)&&!catchall.test(a.name));
  return {accounts,jobs,expenses:choices(expense),income:choices(income)};
}
export async function listReviews(user?:ReviewViewer){
  const [{accounts,...picks},records,history,corrections]=await Promise.all([options(),
    query<ReviewRecord>(`${reviewSql} WHERE t.txn_type IN ('Purchase','Bill','Deposit')
      AND t.total>0 ORDER BY t.txn_date DESC,t.qbo_id`),
    query<{date:string;label:string;reason:string;action:string;actor:string}>(`SELECT created_at::text AS date,
      COALESCE((SELECT u.full_name FROM app_user u WHERE u.id=actor_id),'Finance') AS actor,
      CASE WHEN object_kind='shared_cost' THEN next->>'label' ELSE object_id END AS label,reason,action
      FROM finance_audit WHERE (object_kind IN ('book_review','shared_cost')
        AND next->>'realm'=(SELECT realm_id FROM qbo_connection WHERE id=1)) ORDER BY id DESC LIMIT 12`),
    correctionEvidence().catch(()=>null)]);
  const rows=records.flatMap(r=>reviewRows(r.kind,r.raw,accounts,picks.jobs,r));
  const repeats=countKeys(rows);
  for(const r of rows)if(repeats.get(repeatKey(r))!>1)r.possibleRepeat=true;
  const paused=(["Purchase","Bill","Deposit"] as const).filter(disabled);
  for(const r of rows)if(paused.includes(r.kind))r.allowed=false;
  return {...picks,rows,history,paused,canPost:canPostReview(user),corrections};
}
export async function getInboxCounts(){
  const {rows}=await listReviews();
  const questions=rows.filter(needsOwner).length;
  return {questions,finance:rows.filter(r=>r.flag).length-questions};
}
export type ReviewData=Awaited<ReturnType<typeof listReviews>>;
export type ReviewAnswer={message:string;updated?:boolean;preview?:string;before?:string;after?:string;amount?:number;answerIds?:string[]};
const stale={message:"This entry changed or can’t be edited here. Refresh QuickBooks and check it again."};
function identity(r:Source){
 return fingerprint([r.Id,r.TxnDate,r.TotalAmt,r.AccountRef?.value,r.DepositToAccountRef?.value,r.VendorRef?.value,r.EntityRef?.value,
   ...["APAccountRef","DepartmentRef","ClassRef","SalesTermRef"].map(k=>(r[k] as Ref|undefined)?.value),
   r.ExchangeRate,r.GlobalTaxCalculation,r.TransactionLocationType,r.PaymentRefNum,r.CashBack,
   r.Balance,r.CurrencyRef?.value,r.DocNumber,r.PaymentType,r.DueDate,r.Credit??false,r.PrivateNote,r.LinkedTxn,r.ProjectRef,r.TxnTaxDetail,r.Line?.map(l=>[l.Id,l.Amount,l.DetailType,detail(l)?.AccountRef?.value,detail(l)?.CustomerRef?.value,detail(l)?.ItemRef?.value,detail(l)?.BillableStatus,l.Description,l.LinkedTxn,detail(l)?.TaxCodeRef?.value,...["ClassRef","Qty","UnitPrice","ProjectRef"].map(k=>(detail(l) as Record<string,unknown>)?.[k])])]);
}
// Never accept a provider payload, price or payment instruction from the browser.
// Build the change from a fresh record and keep every other line intact.
export async function decideReview(actor:number,request:unknown):Promise<ReviewAnswer>{
  if(!(await query("SELECT id FROM app_user WHERE id=$1 AND is_active AND role='administrator'",[actor])).length)
    return {message:"Only an active Finance administrator can update QuickBooks."};
  const choice=schema.safeParse(request);
  if(!choice.success)return {message:"Choose an entry and enter a short reason."};
  const c=choice.data;
  if(disabled(c.kind))return {message:"QuickBooks changes for this entry type are paused. Your P5 answers remain available."};
  if(c.kind==="Deposit"&&!c.standalone)return {message:"Confirm that this is standalone income. Match payments, advances or transfers in QuickBooks."};
  const ctx=await mirrorContext();
  const read=async()=> (await qboRequest<Record<string,Source>>("/"+c.kind.toLowerCase()+"/"+c.id,{cache:"no-store",signal:AbortSignal.timeout(12000)},ctx.realm))[c.kind];
  const [raw,picks,local]=await Promise.all([read(),options(),query<ReviewRecord>(reviewSql+" WHERE t.txn_type=$1 AND t.qbo_id=$2",[c.kind,c.id])]);
  if(!raw||!local[0]||local[0].raw.SyncToken!==c.version||raw.SyncToken!==c.version||identity(raw)!==identity(local[0].raw))return stale;
  const row=reviewRows(c.kind,raw,picks.accounts,picks.jobs,local[0]).find(r=>r.line===c.line);
  if(!row?.allowed||row.id!==c.id||!raw.Line)return stale;
  if(!await checkUnique([row]))return repeatWarning;
  const category=(c.kind==="Deposit"?picks.income:picks.expenses).find(a=>a.id===c.account);
  const project=picks.jobs.find(j=>j.id===c.job);
  if((row.item?!!c.account:!category)||(!c.job&&!!row.job)||(c.job&&(!project||c.kind==="Deposit"))||
    (c.account===row.account&&c.job===row.job))return {message:"Choose a different job or category. Existing job links can’t be removed here."};
  // Read the live period setting on both preview and confirmation. Missing
  // settings or malformed close dates can never be treated as open by default.
  const {Preferences}=await qboRequest<{Preferences?:{AccountingInfoPrefs?:{BookCloseDate?:string}}}>(
    "/preferences",{cache:"no-store",signal:AbortSignal.timeout(12000)},ctx.realm);
  const prefs=Preferences?.AccountingInfoPrefs,closed=prefs?.BookCloseDate;
  if(!prefs||typeof prefs!=="object"||Array.isArray(prefs)||
    typeof closed!=="string"||!z.iso.date().safeParse(closed).success||closed>=row.date){
    return {message:"This period is closed or could not be checked. Review the original in QuickBooks."};
  }
  const before=row.cat+(c.kind==="Deposit"?"":" · "+row.jobName);
  const after=(category?.name??row.cat)+(c.kind==="Deposit"?"":" · "+(project?.name??row.jobName));
  const mode=reviewMode();
  const token=fingerprint([actor,mode,ctx.realm,ctx.connection,c.kind,c.id,c.line,c.version,identity(raw),local[0].states,closed,c.standalone,c.account,c.job,c.reason,before,after]);
  if(!c.preview)return {message:"QuickBooks company "+ctx.realm+" · Check both sides before saving.",preview:token,before,after,amount:row.amount};
  if(c.preview!==token)return stale;
  const lines=structuredClone(raw.Line);
  const target=detail(lines.find(l=>l.Id===c.line)!)!;
  if(!row.item)target.AccountRef={value:c.account};
  if(c.job)target.CustomerRef={value:c.job};
  const payload={Id:c.id,SyncToken:c.version,sparse:true,Line:lines};
  const key=idempotencyKey(c.kind,"update",["book-review",ctx.realm,c.id,c.version].join(":"));
  const label=c.kind+" #"+c.id+" · line "+c.line;
  const claimed=await transaction(async db=>{
    await checkCompany(db,ctx);
    // Mirror inserts, corrections and deletion share this lock. Recheck the
    // full day under it, before claiming the write and without holding it
    // during any provider request.
    await db.query("SELECT pg_advisory_xact_lock(hashtext('p5_qbo_ledger'))");
    // Serialize local answers and write requests for the same document.
    await db.query("SELECT pg_advisory_xact_lock(hashtext($1))",["book:"+c.kind+":"+c.id]);
    const latest=await db.query<ReviewRecord>(reviewSql+" WHERE t.txn_type=$1 AND t.qbo_id=$2 FOR SHARE OF t",[c.kind,c.id]);
    const check=latest.rows[0];
    if(disabled(c.kind)||!check||check.blocked||identity(check.raw)!==identity(raw)||check.raw.SyncToken!==c.version||
       JSON.stringify(check.states)!==JSON.stringify(local[0].states)||
       !(await db.query("SELECT id FROM app_user WHERE id=$1 AND is_active AND role='administrator' FOR SHARE",[actor])).rows.length)
      return false;
    if(!await checkUnique([row],db))return "repeat";
    const intent=await db.query(`INSERT INTO qbo_write_intent(idempotency_key,entity,operation,payload,requested_by,attempts,status)
      VALUES($1,$2,'update',$3::jsonb,$4,1,'pending') ON CONFLICT DO NOTHING RETURNING id`,[key,c.kind,JSON.stringify(payload),actor]);
    if(!intent.rows.length)return false;
    await db.query(`INSERT INTO finance_audit(actor_id,action,object_kind,object_id,previous,next,reason)
      VALUES($1,'review_requested','book_review',$2,$3::jsonb,$4::jsonb,$5)`,[actor,label,JSON.stringify({before,version:c.version}),JSON.stringify({after,amount:row.amount,key,mode,realm:ctx.realm,closed,standalone:c.standalone}),c.reason]);
    return true;
  });
  if(claimed==="repeat")return repeatWarning;
  if(!claimed)return {message:"This version is already being checked. Refresh QuickBooks before doing anything else."};
  try{
    const ack=(await qboRequest<Record<string,Source>>("/"+c.kind.toLowerCase()+"?requestid="+requestId(key),
      {method:"POST",body:JSON.stringify(payload),signal:AbortSignal.timeout(16000)},ctx.realm))[c.kind];
    if(!ack||ack.Id!==c.id||ack.TotalAmt!==raw.TotalAmt||!ack.SyncToken||!id.safeParse(ack.SyncToken).success||BigInt(ack.SyncToken)<=BigInt(c.version))throw Error("Unverified");
    const saved=await read();
    if(!saved||saved.SyncToken!==ack.SyncToken||!reviewRows(c.kind,saved,picks.accounts,picks.jobs).find(l=>l.line===c.line)?.allowed||identity(saved)!==identity({...raw,Line:lines}))throw Error("Unverified");
    await transaction(async db=>{
      await checkCompany(db,ctx);
      if(!await mirrorTransaction(db,c.kind,saved))throw Error("Newer edit");
      const confirmed=await db.query(`UPDATE qbo_write_intent SET status='succeeded',qbo_id=$2,sync_token=$3,completed_at=now()
        WHERE idempotency_key=$1 AND status='pending' AND requested_by=$4 AND payload=$5::jsonb RETURNING id`,
        [key,c.id,saved.SyncToken,actor,JSON.stringify(payload)]);
      if(confirmed.rows.length!==1)throw Error("Request status changed.");
      await db.query(`INSERT INTO finance_audit(actor_id,action,object_kind,object_id,previous,next,reason)
        VALUES($1,'review_saved','book_review',$2,$3::jsonb,$4::jsonb,$5)`,[actor,label,JSON.stringify({before}),JSON.stringify({after,version:saved.SyncToken,key,mode,realm:ctx.realm}),c.reason]);
    });
  }catch{
    await query("UPDATE qbo_write_intent SET status='needs_review',last_error='Check the transaction in QuickBooks before trying again.' WHERE idempotency_key=$1 AND status='pending'",[key]).catch(()=>null);
    return {message:"QuickBooks did not confirm the change. It may have saved. Check the original in QuickBooks before trying again."};
  }
  const ready=(await Promise.all([syncReports(),syncBalance()]).catch(()=>[0])).every(Boolean);
  return {updated:true,message:ready?"Saved and checked in QuickBooks. The dashboard is updating.":"Saved and checked in QuickBooks. Refresh the reports before using totals."};
}

const costLine=z.strictObject({kind:z.enum(["Purchase","Bill"]),id,line:id,version:id,
  prior:z.enum(["","confirmed","note"]),token:z.string().regex(/^[a-f0-9]{64}$/)});
const shareChoice=costLine.extend({shared:z.boolean()});
const answerChoice=z.strictObject({
  lines:z.array(costLine).min(1).max(12),
  answer:z.enum(["job","shared","unsure","undo"]),job:id.optional()
});
const changed={message:"A line changed. Refresh the inbox and check again. No answers were saved."};

// One transaction for a selected group. A stale, blocked or repeated row rolls
// back the group before any answer is added. This never changes the ledger.
export async function decideCostAnswers(actor:number,input:unknown):Promise<ReviewAnswer>{
  const parsed=answerChoice.safeParse(input);
  if(!parsed.success)return changed;
  const {answer,lines,job}=parsed.data;
  const {accounts,jobs}=await options();
  const selected=jobs.find(j=>j.id===job);
  if(answer==="job"?!selected:!!job)return changed;
  const action={job:"cost_job",shared:"cost_shared",unsure:"cost_unsure",undo:"cost_reopened"}[answer];
  const reason={job:"Suggested job · "+selected?.name,shared:"Company expense. Keep it off individual jobs.",
    unsure:"Finance to check the receipt.",undo:"Returned to questions."}[answer];
  return transaction(async db=>{
    const {rows:[company]}=await db.query("SELECT realm_id FROM qbo_connection WHERE id=1 AND refresh_expires_at>now() FOR SHARE");
    if(!company||!(await db.query("SELECT id FROM app_user WHERE id=$1 AND is_active AND role IN ('administrator','manager') FOR SHARE",[actor])).rows.length)return changed;
    // Lock in consistent order even when two users select overlapping groups.
    const keys=new Set(lines.map(c=>[c.kind,c.id,c.line].join(":")));
    if(keys.size!==lines.length)return changed;
    await db.query("SELECT pg_advisory_xact_lock(hashtext('p5_qbo_ledger'))");
    for(const key of [...new Set(lines.map(c=>"book:"+c.kind+":"+c.id))].sort())
      await db.query("SELECT pg_advisory_xact_lock(hashtext($1))",[key]);
    const pending=[];
    const amounts=new Set<string>();
    let group="";
    for(const c of lines){
      const {rows:[current]}=await db.query<ReviewRecord>(reviewSql+
        " WHERE t.txn_type=$1 AND t.qbo_id=$2 AND t.total>0 FOR SHARE OF t",[c.kind,c.id]);
      if(!current||current.realm!==company.realm_id||current.raw.SyncToken!==c.version||current.blocked)return changed;
      const row=reviewRows(c.kind,current.raw,accounts,jobs,current).find(r=>r.line===c.line);
      if(!row||row.shared!==c.prior||row.shareToken!==c.token||row.job)return changed;
      if(answer==="undo"?(!row.shared&&!row.answer):!!row.shared||row.answer==="job"||row.answer==="unsure")return changed;
      const groupKey=JSON.stringify([row.kind,row.title.trim().toLowerCase(),row.account,row.cat,row.item]);
      if(group&&group!==groupKey)return changed;
      group=groupKey;
      const pair=row.date+":"+row.amount;
      if(amounts.has(pair))return changed;
      amounts.add(pair);
      const {rows:[evidence]}=await db.query<{basis:string;siblings:string}>(`
        SELECT ${costLineEvidenceSql} AS basis,${costSiblingsSql} AS siblings
        FROM qbo_txn t CROSS JOIN LATERAL jsonb_array_elements(t.raw->'Line') WITH ORDINALITY l(x,line_no)
        LEFT JOIN qbo_account ac ON ac.qbo_id=(x->(x->>'DetailType'))#>>'{AccountRef,value}'
        WHERE t.txn_type=$1 AND t.qbo_id=$2 AND x->>'Id'=$3`,[c.kind,c.id,c.line]);
      if(!evidence)return changed;
      const label=row.title+" · "+c.kind+" #"+c.id+" · Line "+c.line;
      const key=[c.kind,c.id,c.line].join(":");
      pending.push({key,c,row,next:{realm:current.realm,label,shared:answer==="shared",amountCents:row.amount,
        job:job??"",version:c.version,...evidence}});
    }
    // Check against the entire mirror, including rows the user did not select.
    if(!await checkUnique(pending.map(x=>x.row),db))return repeatWarning;
    const answerIds:string[]=[];
    for(const {key,c,next} of pending){
      const saved=await db.query<{id:string}>(`INSERT INTO finance_audit(actor_id,action,object_kind,object_id,previous,next,reason)
        VALUES($1,$2,'shared_cost',$3,$4::jsonb,$5::jsonb,$6) RETURNING id::text`,[actor,action,key,
        JSON.stringify({prior:c.prior}),JSON.stringify(next),reason]);
      answerIds.push(saved.rows[0].id);
      if(c.kind==="Bill"&&answer==="shared"){
        await db.query(`UPDATE attention_item SET resolved_at=now(),resolution='All bill lines accounted for in P5.'
          WHERE kind IN ('bill_unassigned','bill_no_project') AND subject_key=$1 AND resolved_at IS NULL
            AND EXISTS(SELECT 1 FROM qbo_txn t WHERE t.txn_type='Bill' AND t.qbo_id=$2 AND ${billCoveredSql})`,
          ["bill:"+c.id,c.id]);
      }
    }
    const text={job:"Saved in P5. Finance will check the job.",unsure:"Finance will check the receipt.",
      shared:"Shared in P5. It still counts as a business cost.",undo:"Returned to questions."}[answer];
    return {updated:true,answerIds,message:(lines.length>1?lines.length+" lines · ":"")+text+" QuickBooks is unchanged."};
  });
}

export async function decideSharedCost(actor:number,input:unknown):Promise<ReviewAnswer>{
  const parsed=shareChoice.safeParse(input);
  if(!parsed.success)return changed;
  const {shared,...line}=parsed.data;
  if(shared!==!line.prior)return changed;
  return decideCostAnswers(actor,{lines:[line],answer:shared?"shared":"undo"});
}
