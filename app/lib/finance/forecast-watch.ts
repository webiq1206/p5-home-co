import {query,queryOne} from "../db.ts";
import {z} from "zod";
import {compareHistory,historySample,type ForecastComparison} from "./forecast-history.ts";

const history=z.object({
  asOf:z.iso.date(),opening:z.number().int(),
  points:z.array(z.object({date:z.iso.date(),days:z.number().int(),expected:z.number().int()})).max(3)
});

const snapshot=z.object({
  checked:z.iso.datetime(),source:z.string(),revision:z.string(),date:z.iso.date(),low:z.number().int(),
  iccu:z.object({low:z.number().int(),date:z.iso.date(),gap:z.number().int().nonnegative(),firstShort:z.string()}).optional(),
  gap:z.number().int().nonnegative(),stress:z.number().int(),provisional:z.boolean(),breach:z.string(),history:history.optional()
});

// A private daily signal for the owner home screen. Never send a notification,
// contact a provider or change an accounting record from this scan.
export async function monitorForecast(){
  const [{readSources,readFinancialDetails},{readPlan},{analyzeDecision},{plan},{committedView}]=await Promise.all([
    import("../../admin/finance/cash-forecast/sources.ts"),
    import("../../admin/finance/cash-forecast/store.ts"),
    import("../../admin/finance/cash-forecast/advisor.ts"),
    import("../../admin/finance/cash-forecast/model.ts"),
    import("../../admin/finance/cash-forecast/cfo.ts")
  ]);
  const start=await queryOne<{stamp:string}>("SELECT clock_timestamp()::text AS stamp");
  if(!start)throw Error("Missing database timestamp");
  const [raw,saved,detail]=await Promise.all([readSources(),readPlan(),readFinancialDetails()]);
  const d=committedView(raw);
  if(!d.connected||!d.sync||!d.accounts.length)throw Error("Missing bank snapshot");
  const advice=analyzeDecision(d,saved.book,undefined,{kind:"priorities"});
  const near=advice.horizons.find(r=>r.mode==="Expected"&&r.label==="90 days")!;
  const downside=advice.horizons.find(r=>r.mode==="Conservative"&&r.label==="90 days")!;
  const expected=plan(d,saved.book,"Expected");
  const hit=expected.breach;
  const {receiptDelay}=await import("../../admin/finance/cash-forecast/receipt-delay.ts");
  const test=receiptDelay(expected,"iccu",30,"",saved.book.funds);
  const late=test.moves.some(m=>m.date>=d.today)
    ?analyzeDecision(d,saved.book,undefined,{kind:"delay",scope:"iccu",days:30})
      .horizons.find(r=>r.mode==="Expected"&&r.label==="90 days"):undefined;
  const iccu=late?{low:late.low,date:late.lowDate,gap:late.gap,firstShort:late.firstShort??""}:undefined;
  const result=snapshot.parse({checked:new Date().toISOString(),source:d.sync,revision:saved.version,date:near.lowDate,
    iccu,history:historySample(d,expected.days),
    gap:near.gap,low:near.low,stress:downside.low,breach:hit&&hit<=near.through?hit:"",
    provisional:!!d.integrityChecks?.length||advice.provisional||test.warnings.length>0||!detail.months.length||detail.jobs.some(j=>j.flags.length>0)});
  await query(`INSERT INTO finance_audit(action,object_kind,object_id,next,reason)
      SELECT 'forecast_watch','cash_watch','company',$1::jsonb,'Scheduled forecast check'
      WHERE NOT EXISTS(SELECT 1 FROM qbo_sync_run WHERE greatest(started_at,finished_at)>$2::timestamptz)
        AND NOT EXISTS(SELECT 1 FROM qbo_txn WHERE synced_at>$2::timestamptz)
        AND NOT EXISTS(SELECT 1 FROM qbo_webhook_event WHERE greatest(received_at,processed_at)>$2::timestamptz)
        AND NOT EXISTS(SELECT 1 FROM finance_audit WHERE (action='cash_plan_saved' OR object_kind IN ('feed_check','statement_check','owner_clearance','book_review','shared_cost')) AND created_at>$2::timestamptz)
        AND NOT EXISTS(SELECT 1 FROM finance_audit WHERE action='forecast_watch' AND object_kind='cash_watch'
         AND object_id='company' AND next->>'source'=$1::jsonb->>'source' AND next->>'revision'=$1::jsonb->>'revision'
         AND next-'checked'=$1::jsonb-'checked' AND created_at>now()-interval '15 minutes')`,[JSON.stringify(result),start.stamp]);
}
export async function latestWatch(){
  const row=await queryOne<{report:unknown;stale:boolean}>(`SELECT next AS report,
    (created_at<now()-interval '30 minutes'
      OR NOT EXISTS(SELECT 1 FROM qbo_connection c WHERE c.id=1 AND c.refresh_expires_at>now()
                    AND c.connected_at<=finance_audit.created_at)
      OR NOT EXISTS(SELECT 1 FROM qbo_sync_run WHERE status='succeeded' AND finished_at>now()-interval '30 minutes')
      OR EXISTS(SELECT 1 FROM qbo_sync_run WHERE greatest(started_at,finished_at)>finance_audit.created_at)
      OR EXISTS(SELECT 1 FROM qbo_webhook_event e JOIN qbo_connection c ON e.realm_id=c.realm_id
        WHERE e.processed_at IS NULL OR e.processed_at>finance_audit.created_at)
      OR EXISTS(SELECT 1 FROM qbo_txn WHERE synced_at>finance_audit.created_at)
      OR EXISTS(SELECT 1 FROM qbo_report WHERE synced_at>finance_audit.created_at
        AND (report_key IN ('cash-balance','pnl-monthly-accrual') OR report_key LIKE 'cash-recurring:%'
         OR report_key LIKE 'project-budget:%')) OR EXISTS(
      SELECT 1 FROM finance_audit newer WHERE ((newer.object_kind='cash_plan' AND newer.object_id='company' AND newer.action='cash_plan_saved') OR newer.object_kind IN ('feed_check','statement_check','owner_clearance','book_review','shared_cost')) AND newer.id>finance_audit.id
    )) AS stale FROM finance_audit WHERE action='forecast_watch' AND object_kind='cash_watch' AND object_id='company'
    ORDER BY id DESC LIMIT 1`);
  if(!row)return null;
  return {...snapshot.parse(row.report),stale:row.stale};
}

// Only append measurements to existing private checks. Historical checks
// without the new field have no reliable observations and stay out of view.
export async function forecastHistory():Promise<ForecastComparison[]>{
  const rows=await query<{sample:unknown}>(`SELECT next->'history' AS sample
    FROM finance_audit WHERE action='forecast_watch' AND object_kind='cash_watch' AND object_id='company'
      AND created_at>=now()-interval '185 days' AND next->'history' IS NOT NULL
    ORDER BY id ASC`);
  return compareHistory(rows.flatMap(row=>{
    const parsed=history.safeParse(row.sample);
    return parsed.success?[parsed.data]:[];
  }));
}
