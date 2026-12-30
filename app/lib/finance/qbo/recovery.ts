import {ledgerSql} from "./txn-store.ts";
/** The scheduled worker and the owner view share this read-only evidence.
 * The browser only receives timestamps, counts and an opaque change key. */
import {createHash} from "node:crypto";
import {queryOne} from "../../db.ts";
import {scheduledFinanceCheck,type SyncSummary} from "./sync.ts";

export async function catchUpFinance():Promise<SyncSummary|null>{
  return scheduledFinanceCheck();
}

type Source="transactions"|"balance"|"profit"|"recurring"|"labor"|"budgets";
export type FinanceSyncEvidence={
  revision:string;lastComplete:string|null;problems:string[];pending:number;
  verifiedAt:Record<Source,string|null>;uncertainWrites:number;
};
type State={
  connected:boolean;connection:string;last_status:string;last_run:string;last_error:string|null;
  last_complete:string|null;is_old:boolean;latest_event:string|null;pending:number;
  waiting:{kind:string;op:string;count:number;oldest:string;retry:boolean}[]|null;
  uncertain:number;latest_write:string|null;latest_local:string|null;txns:string|null;
  profit:string|null;balance:string|null;recurring:string|null;reports:string|null;
  labor:string|null;budget:string|null;budget_count:number;budget_error:boolean;budget_data:string|null;unregistered:boolean;
  stale_report:boolean;recurring_error:boolean;activity:boolean;
};
const iso=(d:string|null)=>d?new Date(d).toISOString():null;
const kinds=new Map(Object.entries({
  Account:"account",Customer:"customer",Vendor:"vendor",Class:"class",TimeActivity:"time entry",
  Budget:"budget",Estimate:"estimate",Invoice:"invoice",Payment:"customer payment",Deposit:"deposit",
  Bill:"bill",BillPayment:"bill payment",CreditMemo:"credit memo",VendorCredit:"vendor credit",
  SalesReceipt:"sales receipt",RefundReceipt:"refund",PurchaseOrder:"purchase order",
  Purchase:"purchase",JournalEntry:"journal entry",Transfer:"transfer"
}));
function describeWaiting(rows:State["waiting"],pending:number){
  const items=(rows??[]).slice(0,3).map(r=>{
    const action=r.op==="Delete"?"deletion":r.op==="Merge"?"merge":r.op==="Void"?"void":"change";
    const day=new Date(r.oldest).toLocaleDateString("en-US",{timeZone:"America/Boise",month:"short",day:"numeric"});
    return r.count+" "+(kinds.get(r.kind)??"record")+" "+action+(r.count===1?"":"s")+" since "+day;
  });
  const tried=rows?.some(r=>r.retry);
  return pending+" QuickBooks change"+(pending===1?" is":"s are")+" waiting to be checked."+
    (items.length?" "+items.join(", ")+(Number(rows?.length)>3?" and more.":"."):"")+
    (tried?" The last check could not confirm the change. Check the original in QuickBooks before entering anything again.":"");
}

export async function financeSyncEvidence():Promise<FinanceSyncEvidence>{
  // One MVCC snapshot. Never poll Intuit to refresh the header. Only runs
  // that certified every source since this connection count as complete.
  const s=await queryOne<State>(`WITH company AS (
      SELECT realm_id,connected_at,(refresh_expires_at>now() AND NOT EXISTS(
        SELECT 1 FROM qbo_report WHERE report_key='finance-company' AND raw->>'realm' IS DISTINCT FROM realm_id
      )) AS live FROM qbo_connection WHERE id=1
    ), runs AS (SELECT r.* FROM qbo_sync_run r JOIN company c ON r.started_at>=c.connected_at),
    recent AS (SELECT * FROM runs ORDER BY id DESC LIMIT 1),
    good AS (SELECT * FROM runs WHERE status='succeeded' AND finished_at IS NOT NULL
      AND entities->>'Report'='1' AND entities->>'BalanceSheet'='1' AND entities->>'RecurringReport'='1'
      AND entities->>'Account' ~ '^[1-9][0-9]*$' AND entities ? 'TimeActivity'
      AND coalesce(entities->>'TimeUnavailable','0')='0' AND entities->>'BudgetChecksFailed'='0'
      AND entities ? 'ProjectBudget' ORDER BY id DESC LIMIT 1),
    waiting AS (
      SELECT entity_name AS kind,operation AS op,count(*)::int AS count,min(received_at) AS oldest,
        bool_or(error IS NOT NULL) AS retry FROM qbo_webhook_event e JOIN company c ON c.realm_id=e.realm_id
      WHERE processed_at IS NULL GROUP BY entity_name,operation
    ), events AS (SELECT count(*) FILTER(WHERE processed_at IS NULL)::int AS pending,
        (SELECT jsonb_agg(w ORDER BY w.oldest,w.kind,w.op) FROM waiting w) AS waiting,
        greatest(max(received_at),max(processed_at)) AS stamp FROM qbo_webhook_event e
        JOIN company c ON c.realm_id=e.realm_id),
    writes AS (SELECT count(*) FILTER(WHERE status IN ('failed','needs_review')
      OR status='pending' AND created_at<now()-interval '10 minutes')::int AS uncertain,
      greatest(max(created_at),max(completed_at)) AS stamp FROM qbo_write_intent),
    reports AS (SELECT max(synced_at) FILTER(WHERE report_key='pnl-monthly-accrual' AND basis='Accrual'
           AND period_end=(now() AT TIME ZONE 'America/Boise')::date) AS profit,
        max(synced_at) FILTER(WHERE report_key='cash-balance' AND basis='Accrual'
           AND period_end=(now() AT TIME ZONE 'America/Boise')::date) AS balance,
        max(synced_at) FILTER(WHERE report_key='cash-recurring:'||realm_id) AS recurring,
        max(synced_at) FILTER(WHERE report_key='cost-check:'||realm_id AND raw->>'failed'='true') AS failed,
        max(synced_at) FILTER(WHERE report_key LIKE 'project-budget:'||realm_id||':%') AS budget,
        bool_or(raw->>'error'='true') FILTER(WHERE report_key='project-poll:'||realm_id) AS budget_error,
        md5(string_agg(report_key||':'||(raw-'updated')::text,'|' ORDER BY report_key)
          FILTER(WHERE report_key LIKE 'project-budget:'||realm_id||':%' OR
            report_key IN ('project-access:'||realm_id,'project-directory:'||realm_id))) AS budget_data,
        max(synced_at) FILTER(WHERE report_key NOT LIKE 'project-poll:%'
          AND report_key NOT LIKE 'project-budget:%' AND report_key NOT LIKE 'project-directory:%'
          AND report_key NOT LIKE 'project-access:%') AS stamp
       FROM qbo_report JOIN company ON synced_at>=connected_at),
    transactions AS (SELECT max(synced_at) AS stamp FROM ${ledgerSql} ledger)
    SELECT c.live AS connected,c.connected_at::text AS connection,r.status AS last_status,r.id::text AS last_run,
      r.error AS last_error,g.finished_at::text AS last_complete,g.finished_at<now()-interval '30 minutes' AS is_old,
      ev.stamp::text AS latest_event,ev.pending,ev.waiting,w.uncertain,w.stamp::text AS latest_write,t.stamp::text AS txns,
      (SELECT max(id)::text FROM finance_audit WHERE action NOT IN ('forecast_watch','export','private_plan_saved','private_plan_archived','month_closed','month_reopened')) AS latest_local,
      b.profit::text,b.balance::text,b.recurring::text,b.stamp::text AS reports,b.budget::text,coalesce(b.budget_error,false) AS budget_error,b.budget_data,
      (SELECT max(synced_at)::text FROM qbo_time_activity) AS labor,(g.entities->>'ProjectBudget')::int AS budget_count,
      EXISTS(SELECT 1 FROM qbo_customer a LEFT JOIN p5_project p ON p.qbo_customer_id=a.qbo_id
        WHERE a.is_project AND a.active AND p.id IS NULL) AS unregistered,
      (b.profit IS NULL OR b.balance IS NULL OR b.recurring IS NULL OR
       least(b.profit,b.balance,b.recurring)<g.started_at) AS stale_report,
      b.failed>=b.recurring AS recurring_error,
      greatest(ev.stamp,t.stamp)>g.finished_at AS activity
    FROM events ev CROSS JOIN writes w CROSS JOIN reports b CROSS JOIN transactions t
      LEFT JOIN company c ON true LEFT JOIN recent r ON true LEFT JOIN good g ON true`);
  if(!s)throw Error("No QuickBooks check history.");
  const problems:string[]=[];
  if(!s.connected)problems.push("Reconnect QuickBooks to check the numbers.");
  if(!s.last_complete)problems.push("No complete QuickBooks check for this connection yet.");
  else if(s.is_old)problems.push("The last complete check was over 30 minutes ago.");
  if(s.last_status==="running")problems.push("QuickBooks is updating. Wait for the check to finish.");
  if(s.last_status==="failed")problems.push(s.last_error?.startsWith("QuickBooks check incomplete (")
    ?s.last_error:"The last QuickBooks check failed. Review the connection and check again.");
  if(s.pending)problems.push(describeWaiting(s.waiting,s.pending));
  else if(s.activity)problems.push("New entries arrived. Reports and totals need another check.");
  if(s.uncertain)problems.push(s.uncertain+" unverified QuickBooks save"+(s.uncertain===1?"":"s")+". Check before resubmitting.");
  if(s.stale_report||s.recurring_error)problems.push("Check today's balance, profit and recurring expenses.");
  if(s.budget_error)problems.push("QuickBooks could not verify every project budget. Review the affected jobs before relying on margins.");
  if(s.unregistered)problems.push("QuickBooks has a project missing from this dashboard.");
  const lastComplete=iso(s.last_complete);
  const verifiedAt={
    transactions:lastComplete,profit:iso(s.profit),balance:iso(s.balance),recurring:iso(s.recurring),
    labor:lastComplete,budgets:s.budget_count?iso(s.budget):null
  };
  // The budget check time can change every minute. Invalidate drafts on
  // changed links, amounts or failed checks, never on an identical read.
  const revision=createHash("sha256").update(JSON.stringify({...s,budget:undefined})).digest("hex").slice(0,32);
  return {revision,lastComplete,problems,pending:s.pending,verifiedAt,uncertainWrites:s.uncertain};
}
