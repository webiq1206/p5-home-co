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

import { query, queryOne, transaction } from "../../db.ts";
import { qboQueryAll } from "./client.ts";
import {checkCompany,confirmedMissing,mirrorContext,mirrorTransaction,removeTransaction,type TxnKey,type Entity} from "./mirror.ts";
import { syncRecurring } from "./recurring.ts";
import { syncReports } from "./reports.ts";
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

async function syncAccounts(): Promise<number> {
  const rows = await qboQueryAll<QboRow>("Account", EVERY_RECORD);
  for (const r of rows) await upsertAccount(r);
  return rows.length;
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

async function syncClasses(): Promise<number> {
  const rows = await qboQueryAll<QboRow>("Class", EVERY_RECORD);
  for (const r of rows) await upsertClass(r);
  return rows.length;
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

async function syncCustomers(): Promise<number> {
  const rows = await qboQueryAll<QboRow>("Customer", EVERY_RECORD);
  for (const r of rows) await upsertCustomer(r);
  return rows.length;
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

async function syncVendors(): Promise<number> {
  const rows = await qboQueryAll<QboRow>("Vendor", EVERY_RECORD);
  for (const r of rows) await upsertVendor(r);
  return rows.length;
}

export async function upsertTxn(
  entity: (typeof TXN_ENTITIES)[number],
  r: QboRow,
): Promise<void> {
  if (!await transaction(client=>mirrorTransaction(client,entity,r))) return;
  await applyWorkflow(entity,r);
}

async function applyWorkflow(entity:Entity,r:QboRow) {
  // The scope platform acts on estimate changes (an acceptance creates the
  // QuickBooks project). Loaded on demand so finance never depends on it, and
  // a failure there never fails the sync.
  if (entity === "Estimate" && r.Id) {
    try {
      const scopes = await import("../../scopes/qbo.ts");
      await scopes.onEstimateChanged(String(r.Id));
    } catch (error) {
      console.error("[scopes] estimate change was not applied:", (error as Error).message);
    }
  }
  // A payment does not touch the estimate, so "paid in full" is noticed from
  // the invoice (leads/stage-alignment.ts). Same terms: on demand, never fails the sync.
  if ((entity === "Invoice" || entity === "Payment") && r.Id) {
    try {
      const alignment = await import("../../leads/stage-alignment.ts");
      await alignment.onQuickBooksTxn(entity, r);
    } catch (error) {
      console.error("[stage-alignment] an invoice change was not applied:", (error as Error).message);
    }
  }
}

async function readEntity(entity:Entity,previous:TxnKey[]){
  const rows=await qboQueryAll<QboRow>(entity);
  const ids=new Set(rows.map(r=>r.Id));
  if (ids.size!==rows.length||rows.some(r=>!r.Id)) throw Error("Incomplete QuickBooks transaction list.");
  const removed=await confirmedMissing(entity,ids,previous);
  if(entity==="Estimate") for(const [i,r] of rows.entries()) rows[i]=await estimateDetail(r);
  return {entity,rows,removed};
}

async function syncTxnEntity(entity:Entity):Promise<number>{
  const ctx=await mirrorContext();
  const prior=await query<TxnKey>("SELECT txn_type,qbo_id FROM qbo_txn WHERE txn_type=$1",[entity]);
  const {rows,removed}=await readEntity(entity,prior);
  const changed=await transaction(async client=>{
    await checkCompany(client,ctx);
    const applied:QboRow[]=[];
    for(const r of rows) if(await mirrorTransaction(client,entity,r,ctx.started)) applied.push(r);
    for(const key of removed) await removeTransaction(client,key,ctx.started);
    return applied;
  });
  for(const r of changed) await applyWorkflow(entity,r);
  return rows.length;
}

/**
 * Hours logged against jobs in QuickBooks time tracking. A company that does
 * not use time tracking has none, and one whose plan does not offer the entity
 * answers with an error: both mean "no hours", never a failed sync.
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

async function syncTimeActivities(): Promise<number> {
  try {
    const rows = await qboQueryAll<QboRow>("TimeActivity");
    for (const r of rows) await upsertTimeActivity(r);
    return rows.length;
  } catch (error) {
    console.error("[finance] time activities were not read:", (error as Error).message);
    return 0;
  }
}

export type SyncSummary = {
  status: "succeeded" | "failed";
  counts: Record<string, number>;
  error?: string;
};

export async function runQboSync(
  trigger: "manual" | "daily" | "webhook" = "manual",
): Promise<SyncSummary> {
  const run = await queryOne<{ id: string }>(
    `INSERT INTO qbo_sync_run (trigger) VALUES ($1) RETURNING id`,
    [trigger],
  );
  const counts: Record<string, number> = {};
  try {
    counts.Account = await syncAccounts();
    counts.Class = await syncClasses();
    counts.Customer = await syncCustomers();
    counts.Vendor = await syncVendors();
    for (const entity of TXN_ENTITIES) {
      counts[entity] = await syncTxnEntity(entity);
    }
    // Added for the dashboard. Each is optional: a failure is logged and the
    // sync still succeeds, because the transactions above are the record.
    counts.TimeActivity = await syncTimeActivities();
    counts.Report = await syncReports();
    counts.RecurringReport = Number(await syncRecurring().catch(() => false));
    counts.BalanceSheet = await syncBalance();
    const registry = await ensureProjectsRegistered();
    counts.ProjectsRegistered = registry.created;
    const budgets=await refreshBudgets().catch(()=>({updated:0,failed:1}));
    counts.ProjectBudget=budgets.updated;
    counts.BudgetChecksFailed=budgets.failed;
    if(budgets.failed)console.warn("[finance] project budgets requiring a check",budgets.failed);

    const processed = Object.values(counts).reduce((a, b) => a + b, 0);
    await query(
      `UPDATE qbo_sync_run SET status='succeeded', finished_at=now(), entities=$2::jsonb WHERE id=$1`,
      [run?.id, JSON.stringify(counts)],
    );
    await query(
      `INSERT INTO integration_health (name, state, last_success_at, last_attempt_at, records_processed)
       VALUES ('quickbooks','connected', now(), now(), $1)
       ON CONFLICT (name) DO UPDATE SET
         state='connected', last_success_at=now(), last_attempt_at=now(),
         last_error=NULL, records_processed=$1, updated_at=now()`,
      [processed],
    );
    return { status: "succeeded", counts };
  } catch (error) {
    const message = (error as Error).message;
    await query(
      `UPDATE qbo_sync_run SET status='failed', finished_at=now(), entities=$2::jsonb, error=$3 WHERE id=$1`,
      [run?.id, JSON.stringify(counts), message],
    );
    await query(
      `INSERT INTO integration_health (name, state, last_attempt_at, last_error)
       VALUES ('quickbooks','degraded', now(), $1)
       ON CONFLICT (name) DO UPDATE SET
         state='degraded', last_attempt_at=now(), last_error=$1, updated_at=now()`,
      [message],
    );
    return { status: "failed", counts, error: message };
  }
}

/**
 * Finance action only. Pull provider records first, then install one consistent
 * local snapshot. Do not use runQboSync, webhook processing or applyWorkflow:
 * accepting an estimate there can create a project in QuickBooks or send mail.
 * Only the existing P5 registry and local reporting caches follow the import.
 */
export async function refreshForecastMirror():Promise<SyncSummary> {
  const counts:Record<string,number>={};
  let run:string|undefined;
  try {
    const ctx=await mirrorContext();
    run=await transaction(async client=>{
      await client.query("SELECT pg_advisory_xact_lock(hashtext('p5_forecast_check'))");
      await checkCompany(client,ctx);
      const recent=await client.query(`SELECT 1 FROM qbo_sync_run WHERE started_at>=$1::timestamptz
        AND (status='running' AND started_at>now()-interval '5 minutes'
          OR status='succeeded' AND finished_at>now()-interval '45 seconds') LIMIT 1`,[ctx.connection]);
      if(recent.rows.length) return undefined;
      return (await client.query("INSERT INTO qbo_sync_run(trigger) VALUES('manual') RETURNING id")).rows[0].id as string;
    });
    if(!run)return {status:"failed",counts,error:"A check is running or just finished. Reload before checking again."};
    const previous=await query<TxnKey>("SELECT txn_type,qbo_id FROM qbo_txn");
    const names=[
      ["Account",await qboQueryAll<QboRow>("Account", EVERY_RECORD),upsertAccount],
      ["Class",await qboQueryAll<QboRow>("Class", EVERY_RECORD),upsertClass],
      ["Customer",await qboQueryAll<QboRow>("Customer", EVERY_RECORD),upsertCustomer],
      ["Vendor",await qboQueryAll<QboRow>("Vendor", EVERY_RECORD),upsertVendor]
    ] as const;
    const groups:Awaited<ReturnType<typeof readEntity>>[]=[];
    for(const entity of TXN_ENTITIES)groups.push(await readEntity(entity,previous));
    // TimeActivity is outside CDC. A missing or incomplete pull must not
    // silently clear labor or turn an old payroll snapshot into a fresh one.
    const time=await qboQueryAll<QboRow>("TimeActivity").catch(()=>null);
    const hours=await query<{qbo_id:string}>("SELECT qbo_id FROM qbo_time_activity");
    if(hours.some(h=>!time?.some(row=>row.Id===h.qbo_id))) throw Error("Check QuickBooks time entries.");
    await transaction(async client=>{
      await checkCompany(client,ctx);
      const save:Run=(sql,values)=>client.query(sql,values);
      for(const [type,rows,upsert] of names){
        if(rows.some(r=>!r.Id)||new Set(rows.map(r=>r.Id)).size!==rows.length)throw Error("Incomplete account data.");
        for(const row of rows)await upsert(row,save);
        counts[type]=rows.length;
      }
      counts.Deleted=0;
      for(const {entity,rows,removed} of groups){
        for(const r of rows)await mirrorTransaction(client,entity,r,ctx.started);
        for(const key of removed)counts.Deleted+=await removeTransaction(client,key,ctx.started);
        counts[entity]=rows.length;
      }
      for(const row of time??[])await upsertTimeActivity(row,save);
      counts.TimeActivity=time?.length??0;
      if(!time)counts.TimeUnavailable=1;
    });
    counts.ProjectsRegistered=(await ensureProjectsRegistered()).created;
    const budgets=await refreshBudgets().catch(()=>({updated:0,failed:1}));
    counts.ProjectBudget=budgets.updated;
    counts.BudgetChecksFailed=budgets.failed;
    counts.Report=await syncReports();
    counts.BalanceSheet=await syncBalance();
    counts.RecurringReport=Number(await syncRecurring().catch(()=>false));
    await transaction(async client=>{
      await checkCompany(client,ctx);
      await client.query("UPDATE qbo_sync_run SET status='succeeded',finished_at=now(),entities=$2::jsonb WHERE id=$1",[run,JSON.stringify(counts)]);
    });
    return {status:"succeeded",counts};
  }catch{
    const error="The QuickBooks check is incomplete. Check the connection and review the last sync before relying on the forecast.";
    if(run)await query("UPDATE qbo_sync_run SET status='failed',finished_at=now(),error=$2 WHERE id=$1",[run,error]).catch(()=>null);
    return {status:"failed",counts,error};
  }
}
