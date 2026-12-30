import {ledgerSql} from "./txn-store.ts";
import {estimateDetail} from "./estimate-detail.ts";
/**
 * QBO -> read model sync (S155).
 *
 * Pull-only. Every write is an idempotent upsert keyed by QBO id, so a retry
 * can never duplicate a record. Each run writes a qbo_sync_run row and updates
 * integration_health('quickbooks') so failures are visible, never silent
 * (S176). Full pull per entity: this tenant's volumes are small; incremental
 * cursors can arrive later without changing callers.
 */

import { query, transaction } from "../../db.ts";
import { qboQueryAll } from "./client.ts";
import {checkCompany,confirmedMissing,mirrorContext,mirrorTransaction,removeTransaction,type TxnKey,type Entity} from "./mirror.ts";
import { normalizeRecurring } from "./recurring.ts";
import { syncReports, pnlWindow } from "./reports.ts";
import { refreshBudgets } from "./project-budget.ts";
import { syncBalance } from "./balance.ts";
import { ensureProjectsRegistered } from "../project-registry.ts";

type QboRef = { value: string; name?: string };
export type QboRow = Record<string, unknown> & {
  Id: string;
  MetaData?: { LastUpdatedTime?: string };
};

export const TXN_ENTITIES = [
  "Invoice",
  "SalesReceipt",
  "RefundReceipt",
  "Payment",
  "Bill",
  "BillPayment",
  "PurchaseOrder",
  "Estimate",
  "CreditMemo",
  "VendorCredit",
  "Purchase",
  "Deposit",
  "JournalEntry",
  "Transfer",
] as const;

type Run = (sql:string,args:unknown[])=>Promise<unknown>;
function str(v: unknown): string | null {
  return typeof v === "string" && v.length ? v : null;
}
function num(v: unknown): number | null {
  return typeof v === "number" ? v : null;
}
function bool(v: unknown): boolean {
  return v === true;
}
function ref(v: unknown): string | null {
  return v && typeof v === "object" ? str((v as QboRef).value) : null;
}

/**
 * QuickBooks leaves inactive records out of a plain query. A customer, vendor,
 * account or class that someone deleted in QuickBooks (QuickBooks makes it
 * inactive) then never came back in the daily sync, so its copy here stayed
 * active for good and the audit kept warning about a record that no longer
 * exists. Asking for both states lets the sync see the change. Checked against
 * the live company on 19 November 2026: 17 customers without the filter, 23
 * with it.
 */
export const EVERY_RECORD = "Active IN (true, false)";

export async function upsertAccount(r: QboRow, run:Run = query): Promise<void> {
  await run(
      `INSERT INTO qbo_account (qbo_id, name, acct_num, account_type, sub_type, classification, current_balance, active, raw, synced_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb, now())
       ON CONFLICT (qbo_id) DO UPDATE SET
         name=EXCLUDED.name, acct_num=EXCLUDED.acct_num, account_type=EXCLUDED.account_type,
         sub_type=EXCLUDED.sub_type, classification=EXCLUDED.classification,
         current_balance=EXCLUDED.current_balance, active=EXCLUDED.active,
         raw=EXCLUDED.raw, synced_at=now()`,
    [
      r.Id,
      str(r.Name) ?? "",
      str(r.AcctNum),
      str(r.AccountType) ?? "",
      str(r.AccountSubType),
      str(r.Classification),
      num(r.CurrentBalance),
      r.Active !== false,
      JSON.stringify(r),
    ],
  );
}


export async function upsertClass(r: QboRow, run:Run = query): Promise<void> {
  await run(
      `INSERT INTO qbo_class (qbo_id, name, active, raw, synced_at)
       VALUES ($1,$2,$3,$4::jsonb, now())
       ON CONFLICT (qbo_id) DO UPDATE SET
         name=EXCLUDED.name, active=EXCLUDED.active, raw=EXCLUDED.raw, synced_at=now()`,
    [r.Id, str(r.Name) ?? "", r.Active !== false, JSON.stringify(r)],
  );
}


export async function upsertCustomer(r: QboRow, run:Run = query): Promise<void> {
  await run(
      `INSERT INTO qbo_customer (qbo_id, display_name, parent_qbo_id, is_project, active, balance, raw, synced_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb, now())
       ON CONFLICT (qbo_id) DO UPDATE SET
         display_name=EXCLUDED.display_name, parent_qbo_id=EXCLUDED.parent_qbo_id,
         is_project=EXCLUDED.is_project, active=EXCLUDED.active,
         balance=EXCLUDED.balance, raw=EXCLUDED.raw, synced_at=now()`,
    [
      r.Id,
      str(r.DisplayName) ?? "",
      ref(r.ParentRef),
      bool(r.IsProject),
      r.Active !== false,
      num(r.Balance),
      JSON.stringify(r),
    ],
  );
}


export async function upsertVendor(r: QboRow, run:Run = query): Promise<void> {
  await run(
      `INSERT INTO qbo_vendor (qbo_id, display_name, active, balance, vendor_1099, raw, synced_at)
       VALUES ($1,$2,$3,$4,$5,$6::jsonb, now())
       ON CONFLICT (qbo_id) DO UPDATE SET
         display_name=EXCLUDED.display_name, active=EXCLUDED.active,
         balance=EXCLUDED.balance, vendor_1099=EXCLUDED.vendor_1099,
         raw=EXCLUDED.raw, synced_at=now()`,
    [
      r.Id,
      str(r.DisplayName) ?? "",
      r.Active !== false,
      num(r.Balance),
      typeof r.Vendor1099 === "boolean" ? r.Vendor1099 : null,
      JSON.stringify(r),
    ],
  );
  if (run !== query) return; // Finance-only checks have no operational side effects.
  await linkVendor(r);
}

export async function linkVendor(r:QboRow) {
  // Mirror into the operational vendor profile so compliance can attach
  // without waiting for manual setup (upsert keeps existing operational data).
  await query(
    `INSERT INTO vendor_profile (qbo_vendor_id, display_name)
     VALUES ($1, $2)
     ON CONFLICT (qbo_vendor_id) DO UPDATE SET
       display_name = EXCLUDED.display_name, updated_at = now()`,
    [r.Id, str(r.DisplayName) ?? ""],
  );
}


export async function upsertTxn(
  entity: (typeof TXN_ENTITIES)[number],
  r: QboRow,
): Promise<void> {
  if (!await transaction(client=>mirrorTransaction(client,entity,r))) return;
  await applyWorkflow(entity,r);
}

export async function applyWorkflow(entity:Entity,r:QboRow) {
  // The scope platform acts on estimate changes (an acceptance creates the
  // QuickBooks project). Loaded on demand so finance never depends on it, and
  // a failure there never fails the sync.
  if (entity === "Estimate" && r.Id) {
    try {
      const scopes = await import("../../scopes/qbo.ts");
      await scopes.onEstimateChanged(String(r.Id));
    } catch {
      console.error("[scopes] An estimate needs a check.");
    }
  }
  // A payment does not touch the estimate, so "paid in full" is noticed from
  // the invoice (leads/stage-alignment.ts). Same terms: on demand, never fails the sync.
  if ((entity === "Invoice" || entity === "Payment") && r.Id) {
    try {
      const alignment = await import("../../leads/stage-alignment.ts");
      await alignment.onQuickBooksTxn(entity, r);
    } catch {
      console.error("[stage-alignment] An invoice needs a check.");
    }
  }
}

async function readEntity(entity:Entity,previous:TxnKey[],realm:string){
  const rows=await qboQueryAll<QboRow>(entity,"",realm);
  const ids=new Set(rows.map(r=>r.Id));
  if (ids.size!==rows.length||rows.some(r=>!r.Id)) throw Error("Incomplete QuickBooks transaction list.");
  const removed=await confirmedMissing(entity,ids,previous,realm);
  if(entity==="Estimate") for(const [i,r] of rows.entries()) rows[i]=await estimateDetail(r,realm);
  return {entity,rows,removed};
}


/**
 * No entries and a failed time-tracking request must remain distinct.
 */
export async function upsertTimeActivity(r: QboRow, run:Run = query): Promise<void> {
  const worker = (r.EmployeeRef ?? r.VendorRef) as QboRef | undefined;
  const hours = (num(r.Hours) ?? 0) + (num(r.Minutes) ?? 0) / 60;
  await run(
    `INSERT INTO qbo_time_activity (qbo_id, txn_date, customer_qbo_id, worker_name, item_name, class_name,
                                    hours, cost_rate, bill_rate, billable, description, raw, synced_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12::jsonb, now())
     ON CONFLICT (qbo_id) DO UPDATE SET
       txn_date=EXCLUDED.txn_date, customer_qbo_id=EXCLUDED.customer_qbo_id, worker_name=EXCLUDED.worker_name,
       item_name=EXCLUDED.item_name, class_name=EXCLUDED.class_name, hours=EXCLUDED.hours,
       cost_rate=EXCLUDED.cost_rate, bill_rate=EXCLUDED.bill_rate, billable=EXCLUDED.billable,
       description=EXCLUDED.description, raw=EXCLUDED.raw, synced_at=now()`,
    [
      r.Id,
      str(r.TxnDate),
      ref(r.CustomerRef),
      str(worker?.name),
      str((r.ItemRef as QboRef | undefined)?.name),
      str((r.ClassRef as QboRef | undefined)?.name),
      Math.round(hours * 100) / 100,
      num(r.CostRate),
      num(r.HourlyRate),
      str(r.BillableStatus),
      str(r.Description),
      JSON.stringify(r),
    ],
  );
}


export type SyncSummary = {
  status: "succeeded" | "failed";
  counts: Record<string, number>;
  error?: string;
};

// Restricted to event types whose normal webhook does nothing beyond
// mirroring a record and refreshing the registry. Vendor profile creation,
// estimate status/deletion, invoice and payment stage changes, and budget
// discovery belong to webhook.ts. A future event type stays pending by default.
const mirrorOnlyEvents=new Set<string>([
  "Account","Class","Customer","TimeActivity","SalesReceipt","RefundReceipt",
  "Bill","BillPayment","PurchaseOrder","CreditMemo","VendorCredit","Purchase",
  "Deposit","JournalEntry","Transfer",
]);

type Trigger="manual"|"daily"|"webhook";
type Context=Awaited<ReturnType<typeof mirrorContext>>;

// Every caller claims the same lease. A stalled worker cannot publish after
// a replacement has started, even if its remote call eventually returns.
async function claim(ctx:Context,trigger:Trigger,scheduled:boolean,operations:boolean) {
  return transaction(async client=>{
    await client.query("SELECT pg_advisory_xact_lock(hashtext('p5_forecast_check'))");
    await checkCompany(client,ctx);
    await client.query(`UPDATE qbo_sync_run SET status='failed',finished_at=now(),error='The check took too long.'
      WHERE status='running' AND started_at<now()-interval '10 minutes'`);
    await client.query(`INSERT INTO qbo_report(report_key,raw,synced_at)
      VALUES('finance-company',jsonb_build_object('realm',$1::text),now()) ON CONFLICT DO NOTHING`,[ctx.realm]);
    const recent=await client.query(`SELECT 1 FROM qbo_sync_run r WHERE started_at>=$1::timestamptz AND
      (status='running' OR (NOT $4::boolean AND status='succeeded' AND finished_at>now()-interval '45 seconds')
       OR ($3::boolean AND (status='failed' AND finished_at>now()-interval '60 seconds' OR
        status='succeeded' AND finished_at>now()-interval '15 minutes'
        AND NOT EXISTS(SELECT 1 FROM qbo_webhook_event e WHERE e.realm_id=$2 AND
          (e.received_at>r.started_at OR e.processed_at>r.finished_at))
        AND NOT EXISTS(SELECT 1 FROM ${ledgerSql} ledger WHERE synced_at>r.finished_at)
        AND NOT EXISTS(SELECT 1 FROM qbo_sync_run x WHERE x.id>r.id AND x.status='failed')
      ))) LIMIT 1`,[ctx.connection,ctx.realm,scheduled,operations]);
    if(recent.rows.length)return null;
    return (await client.query("INSERT INTO qbo_sync_run(trigger) VALUES($1) RETURNING id::text",[trigger])).rows[0].id as string;
  });
}

function validRows(rows:QboRow[]){
  if(rows.some(r=>!r.Id)||new Set(rows.map(r=>r.Id)).size!==rows.length)throw Error("Incomplete records.");
}

// A full paginated pull deliberately overlaps every prior run, including
// gaps longer than the CDC window. Absence alone never authorizes removal.
async function load(trigger:Trigger,scheduled:boolean,operations:boolean):Promise<SyncSummary|null>{
  const counts:Record<string,number>={};
  let run:string|null=null;
  let source="connection";
  try{
    const ctx=await mirrorContext();
    run=await claim(ctx,trigger,scheduled,operations);
    if(!run)return null;
    const asOf=new Date();
    const previous=await query<TxnKey>(`SELECT txn_type,qbo_id FROM ${ledgerSql} ledger`);
    source="accounts and contacts";
    const names=[
      ["Account",await qboQueryAll<QboRow>("Account",EVERY_RECORD,ctx.realm),upsertAccount],
      ["Class",await qboQueryAll<QboRow>("Class",EVERY_RECORD,ctx.realm),upsertClass],
      ["Customer",await qboQueryAll<QboRow>("Customer",EVERY_RECORD,ctx.realm),upsertCustomer],
      ["Vendor",await qboQueryAll<QboRow>("Vendor",EVERY_RECORD,ctx.realm),upsertVendor],
    ] as const;
    for(const [,rows] of names)validRows(rows);
    if(!names[0][1].length)throw Error("No accounts.");
    const groups:Awaited<ReturnType<typeof readEntity>>[]=[];
    for(const entity of TXN_ENTITIES){
      source=entity;
      groups.push(await readEntity(entity,previous,ctx.realm));
    }
    source="time entries";
    counts.TimeUnavailable=1;
    const time=await qboQueryAll<QboRow>("TimeActivity","",ctx.realm);
    validRows(time);
    // TimeActivity is outside CDC. Keep history when removal is uncertain.
    const hours=await query<{qbo_id:string}>("SELECT qbo_id FROM qbo_time_activity");
    if(hours.some(h=>!time.some(row=>row.Id===h.qbo_id)))throw Error("Check time entries.");
    counts.TimeUnavailable=0;
    counts.TimeActivity=time.length;
    const reports:[string,unknown[]][]=[];
    const stage:Run=async(sql,args)=>{reports.push([sql,args]);};
    source="profit and loss report";
    counts.Report=await syncReports(asOf,stage,ctx.realm);
    if(!counts.Report)throw Error(source);
    source="balance sheet";
    counts.BalanceSheet=await syncBalance(asOf,stage,ctx.realm,reason=>{source="balance sheet, "+reason});
    if(!counts.BalanceSheet)throw Error(source);
    source="recurring expenses";
    const recurring=normalizeRecurring(await qboQueryAll<Parameters<typeof normalizeRecurring>[0][number]>("RecurringTransaction","",ctx.realm));
    await stage(`INSERT INTO qbo_report(report_key,raw,synced_at) VALUES($1,$2::jsonb,now()),($3,'{}',now())
      ON CONFLICT(report_key) DO UPDATE SET raw=EXCLUDED.raw,synced_at=now()`,
      ["cash-recurring:"+ctx.realm,JSON.stringify(recurring),"cost-check:"+ctx.realm]);
    counts.RecurringReport=1;
    source="project budgets";
    const links=new Map<string,{project:string;budget:string}>();
    for(const c of names[2][1]){
      const project=str(c.ProjectId)||ref(c.ProjectRef)||"";
      const budget=ref(c.ProjectBudgetRef)||ref(c.BudgetRef)||"";
      if(c.Active!==false && budget)links.set(c.Id,{project,budget});
    }
    for(const g of groups)if(g.entity==="Invoice"||g.entity==="Estimate")for(const r of g.rows){
      const customer=ref(r.CustomerRef),project=ref(r.ProjectRef),budget=ref(r.ProjectBudgetRef);
      if(!customer||!budget||!project)continue;
      const existing=links.get(customer);
      if(existing&&(existing.budget!==budget||existing.project&&existing.project!==project))throw Error("Ambiguous budget.");
      links.set(customer,{budget,project});
    }
    // Classify budget accounts with this pull, even when a new account is not in the old mirror.
    const accountTypes=new Map(names[0][1].map(account=>[account.Id,str(account.AccountType)??""]));
    const budgets=await refreshBudgets(stage,links,accountTypes);
    counts.ProjectBudget=budgets.updated;
    counts.BudgetChecksFailed=budgets.failed;
    if(budgets.failed)throw Error(source);
    source="records changed during this check";
    await transaction(async client=>{
      await checkCompany(client,ctx);
      await client.query("SELECT pg_advisory_xact_lock(hashtext('p5_forecast_check'))");
      // Ignore neither a later deletion nor a concurrent edit. A retry
      // rechecks all records and both reports against one Boise cutoff.
      const state=await client.query(`SELECT 1 FROM qbo_sync_run WHERE id=$1 AND status='running'
        AND NOT EXISTS(SELECT 1 FROM qbo_sync_run newer WHERE newer.id>$1)
        AND NOT EXISTS(SELECT 1 FROM qbo_webhook_event WHERE realm_id=$2 AND
          (received_at>$3::timestamptz OR processed_at>$3::timestamptz))
        AND NOT EXISTS(SELECT 1 FROM ${ledgerSql} ledger WHERE synced_at>$3::timestamptz)
        AND NOT EXISTS(SELECT 1 FROM qbo_report WHERE synced_at>$3::timestamptz
          AND (report_key IN ('cash-balance','pnl-monthly-accrual','cash-recurring:'||$2)
            OR report_key LIKE 'project-budget:'||$2||':%'))
        FOR UPDATE`,[run,ctx.realm,ctx.started]);
      if(!state.rows.length||pnlWindow(asOf).end!==pnlWindow(new Date()).end)throw Error(source);
      const save:Run=(sql,args)=>client.query(sql,args);
      for(const [type,rows,upsert] of names){
        for(const row of rows)await upsert(row,save);
        counts[type]=rows.length;
      }
      counts.Deleted=0;
      for(const {entity,rows,removed} of groups){
        for(const r of rows)if(!await mirrorTransaction(client,entity,r,ctx.started))throw Error(source);
        for(const key of removed)counts.Deleted+=await removeTransaction(client,key,ctx.started);
        counts[entity]=rows.length;
      }
      for(const row of time)await upsertTimeActivity(row,save);
      for(const [sql,args] of reports){
        const result=await client.query(sql,args);
        if(String(args[0]).startsWith("project-budget:")&&result.rowCount!==1)throw Error(source);
      }
      // Importing a record is not evidence that its workflow ran. Preserve
      // those events even when recovery commits before the live webhook.
      if(!operations){
        for(const [name,live] of [...names.map(([n,r])=>[n,r] as const),["TimeActivity",time] as const,
            ...groups.map(g=>[g.entity,g.rows] as const)]){
          if(!mirrorOnlyEvents.has(name))continue;
          const batch=groups.find(g=>g.entity===name);
          const gone=batch?.removed.map(k=>k.qbo_id)??live.filter(r=>r.Active===false).map(r=>r.Id);
          const voided=live.filter(r=>/^void(ed)?$/i.test(String(r.TxnStatus??r.status??""))).map(r=>r.Id);
          // A visible row alone does not prove a deletion, merge or void.
          // Only settle the exact records proved by this complete import.
          const ack=await client.query(`UPDATE qbo_webhook_event SET processed_at=clock_timestamp(),error=NULL
            WHERE realm_id=$1 AND received_at<=$2::timestamptz AND processed_at IS NULL
              AND entity_name=$3 AND (
                (operation IN ('Create','Update') AND entity_id=ANY($4::text[])) OR
                (operation IN ('Delete','Merge') AND entity_id=ANY($5::text[])) OR
                (operation='Void' AND entity_id=ANY($6::text[]))
              ) RETURNING id`,[ctx.realm,ctx.started,name,live.map(r=>r.Id),gone,voided]);
          counts.Recovered=(counts.Recovered??0)+ack.rows.length;
        }
      }
    });
    source="project registry";
    counts.ProjectsRegistered=(await ensureProjectsRegistered()).created;
    await transaction(async client=>{
      await checkCompany(client,ctx);
      const updated=await client.query(`UPDATE qbo_sync_run SET status='succeeded',finished_at=now(),entities=$2::jsonb
         WHERE id=$1 AND status='running' RETURNING id`,[run,JSON.stringify(counts)]);
      if(!updated.rows.length)throw Error("Check expired.");
      await client.query(`INSERT INTO integration_health(name,state,last_success_at,last_attempt_at,records_processed)
        VALUES('quickbooks','connected',now(),now(),$1)
        ON CONFLICT(name) DO UPDATE SET state='connected',last_success_at=now(),last_attempt_at=now(),
          last_error=NULL,records_processed=EXCLUDED.records_processed,updated_at=now()`,
        [groups.reduce((n,g)=>n+g.rows.length,0)+names.reduce((n,x)=>n+x[1].length,0)+time.length]);
    });
    // Only the pre-existing operational job is allowed to run these hooks.
    if(operations){
      for(const r of names[3][1])await linkVendor(r).catch(()=>{counts.VendorProfileErrors=(counts.VendorProfileErrors??0)+1;});
      for(const {entity,rows} of groups)for(const row of rows)await applyWorkflow(entity,row);
    }
    return {status:"succeeded",counts};
  }catch{
    const error="QuickBooks check incomplete ("+source+"). Review the last complete check before relying on these numbers.";
    if(run)await query(`UPDATE qbo_sync_run SET status='failed',finished_at=now(),entities=$2::jsonb,error=$3
      WHERE id=$1 AND status='running'`,[run,JSON.stringify(counts),error]).catch(()=>null);
    await query(`INSERT INTO integration_health(name,state,last_attempt_at,last_error)
       VALUES('quickbooks','degraded',now(),$1)
       ON CONFLICT(name) DO UPDATE SET state='degraded',last_attempt_at=now(),last_error=$1,updated_at=now()`,[error]).catch(()=>null);
    return {status:"failed",counts,error};
  }
}

const busy=():SyncSummary=>({status:"failed",counts:{},error:"A check is running or just finished. Reload before checking again."});
export async function runQboSync(trigger:Trigger="manual"):Promise<SyncSummary>{
  return await load(trigger,false,true)??busy();
}
export async function refreshForecastMirror():Promise<SyncSummary>{
  return await load("manual",false,false)??busy();
}
export async function scheduledFinanceCheck():Promise<SyncSummary|null>{
  return load("webhook",true,false);
}
