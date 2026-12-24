import {query,queryOne} from "../db.ts";
import {z} from "zod";

const snapshot=z.object({
  checked:z.iso.datetime(),source:z.string(),revision:z.string(),date:z.iso.date(),low:z.number().int(),
  gap:z.number().int().nonnegative(),stress:z.number().int(),provisional:z.boolean(),breach:z.string()
});

// A private daily signal for the owner home screen. Never send a notification,
// contact a provider or change an accounting record from this scan.
export async function monitorForecast(){
  const [{readSources,readFinancialDetails},{readPlan},{analyzeDecision},{plan}]=await Promise.all([
    import("../../admin/finance/cash-forecast/sources.ts"),
    import("../../admin/finance/cash-forecast/store.ts"),
    import("../../admin/finance/cash-forecast/advisor.ts"),
    import("../../admin/finance/cash-forecast/model.ts")
  ]);
  const [d,saved,detail]=await Promise.all([readSources(),readPlan(),readFinancialDetails()]);
  if(!d.connected||!d.sync||!d.accounts.length)throw Error("Missing bank snapshot");
  const advice=analyzeDecision(d,saved.book,undefined,{kind:"priorities"});
  const near=advice.horizons.find(r=>r.mode==="Expected"&&r.label==="90 days")!;
  const downside=advice.horizons.find(r=>r.mode==="Conservative"&&r.label==="90 days")!;
  const hit=plan(d,saved.book,"Expected").breach;
  const result=snapshot.parse({checked:new Date().toISOString(),source:d.sync,revision:saved.version,date:near.lowDate,
    gap:near.gap,low:near.low,stress:downside.low,breach:hit&&hit<=near.through?hit:"",
    provisional:advice.provisional||!detail.months.length||detail.jobs.some(j=>j.flags.length>0)});
  await query(`INSERT INTO finance_audit(action,object_kind,object_id,next,reason)
      VALUES ('forecast_watch','cash_watch','company',$1::jsonb,'Daily forecast check')`,[JSON.stringify(result)]);
}
export async function latestWatch(){
  const row=await queryOne<{report:unknown;stale:boolean}>(`SELECT next AS report,
    (created_at<now()-interval '26 hours' OR EXISTS(
      SELECT 1 FROM finance_audit newer WHERE newer.object_kind='cash_plan' AND newer.object_id='company'
        AND newer.action='cash_plan_saved' AND newer.id>finance_audit.id
    )) AS stale FROM finance_audit WHERE action='forecast_watch' AND object_kind='cash_watch' AND object_id='company'
    ORDER BY id DESC LIMIT 1`);
  if(!row)return null;
  return {...snapshot.parse(row.report),stale:row.stale};
}
