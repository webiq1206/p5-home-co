import { budgetIssue } from "../project-review.ts";
import Link from "next/link";
import { requireFinanceViewer } from "../../page-access.ts";
import {sourceInfo, reviewLink, priceCheck} from "./evidence.ts";
import {queryOne} from "../../../lib/db.ts";
import {loadPortfolio} from "../../../lib/finance/dashboard.ts";
import {loadFinanceSettings} from "../../../lib/finance/settings.ts";
import {ensureProjectsRegistered} from "../../../lib/finance/project-registry.ts";
import {projectStatus} from "../../../lib/finance/qbo/project-directory.ts";
import {LiveBooks} from "../projects/LiveBooks.tsx";
import {syncNow} from "../actions.ts";
import {postedMargins} from "./actuals.ts";
import {amounts,boiseDate,displayTime,estimateRow,rangeFor,totalFor,toCents,type MarginReport,type MarginRow} from "./model.ts";
import {Report, Filters} from "./Report.tsx";
import {PaidCosts} from "./PaidCosts.tsx";
import CompareExport from "./CompareExport.tsx";
import "./margins.css";

export const dynamic="force-dynamic";
type Search=Record<string,string|string[]|undefined>;
async function ledgerState(){
  return queryOne<{last:Date|null;state:string|null;missing:string}>(`
    SELECT (SELECT max(run.finished_at) FROM qbo_sync_run run
      WHERE run.status=$1 AND run.started_at>=cn.connected_at) AS last,
    (SELECT status FROM qbo_sync_run WHERE started_at>=cn.connected_at
      ORDER BY started_at DESC,id DESC LIMIT 1) AS state,
    (SELECT count(*) FROM qbo_customer c WHERE (c.is_project OR (c.parent_qbo_id IS NOT NULL AND (
        EXISTS (SELECT 1 FROM qbo_txn_line l WHERE l.customer_qbo_id=c.qbo_id)
        OR EXISTS (SELECT 1 FROM qbo_txn t WHERE t.customer_qbo_id=c.qbo_id))))
      AND NOT EXISTS(SELECT 1 FROM p5_project p WHERE p.qbo_customer_id=c.qbo_id))::text AS missing
    FROM qbo_connection cn WHERE cn.id=1 AND cn.refresh_expires_at>now()`, ["succeeded"]);
}

export default async function MarginsPage({searchParams}:{searchParams:Promise<Search>}) {
  await requireFinanceViewer();
  const q=await searchParams;
  const param=(key:string,fallback="")=>typeof q[key]==="string"?q[key]:fallback;
  const now = new Date();
  const today=boiseDate(now);
  const basis=q.basis==="actual"?"actual":"estimate";
  const preset=param("period",basis==="estimate"?"all":"ytd");
  const year=param("year",today.slice(0,4));
  const custom={start:param("start",today.slice(0,4)+"-01-01"),end:param("end",today)};
  const range=rangeFor(preset,year,today,custom);
  const ids=Array.isArray(q.job)?q.job:q.job?[q.job]:[];
  async function readReport(){
    await ensureProjectsRegistered(5*60_000);
    const [all,info,status,ledger]=await Promise.all([
      loadFinanceSettings().then(s=>loadPortfolio(s,{all:true})), sourceInfo(),projectStatus().catch(()=>null),ledgerState()
    ]);
    const byId=new Map(info.map(i=>[Number(i.id),i]));
    const picked=all.filter(v=>!ids.length||ids.includes(String(v.head.id)));
    const warnings:string[]=[];
    if(!ledger)warnings.push("QuickBooks disconnected.");
    else if(ledger.state!=="succeeded")warnings.push(ledger.state==="running"?"Sync in progress.":"The last full sync did not finish successfully.");
    if(!ledger?.last||now.getTime()-new Date(ledger.last).getTime()>36*3600000)warnings.push("Check the last full sync before relying on these figures.");
    if(Number(ledger?.missing))warnings.push(ledger!.missing+" QuickBooks projects still need matching.");
    if(!status?.authorized||status.error)warnings.push("Check project budget access. Internal budgets may differ from QuickBooks.");
    if(picked.some(v=>v.books?.stale))warnings.push("Some project records need refreshing.");
    const selectionError=ids.some(id=>!picked.some(v=>String(v.head.id)===id));
    const error=selectionError?"A selected project is unavailable. Clear the selection and retry.":!range?"Choose a valid period with the end on or after the start.":"";
    const actual=basis==="actual";
    let start=range?.start??"",end=range?.end??"";
    if(actual&&!start&&!error){
      const history=await queryOne<{first:string|null}>("SELECT min(txn_date)::text AS first FROM qbo_txn");
      start=history?.first||today;end=today;
      warnings.push("All activity starts with the earliest synced transaction.");
    }
    const mapping=(id:number)=>reviewLink(byId.get(id));
    const eligible=picked.flatMap(v=>v.head.qboCustomerId&&!mapping(v.head.id)&&v.books?.connected?[v.head.qboCustomerId]:[]);
    const posted=actual&&!error&&ledger?await postedMargins(eligible,start,end):null;
    let omitted=0;
    const rows:MarginRow[]=[];
    for(const v of error?[]:picked){
      const h=v.head, source=byId.get(h.id);
      const date=source?.start||h.plannedStart||"";
      if(!actual && start && !date){omitted++;continue}
      if(!actual && start && (date<start||date>end))continue;
      const issue=mapping(h.id);
      if(!actual){
        rows.push(estimateRow(v,date,priceCheck(source)));
      }else{
        const values=posted?.get(h.qboCustomerId??"")??{revenue:null,cost:null,office:null,
          reasons:[issue||"Check the QuickBooks connection for this job."]};
        rows.push({id:h.id,name:h.name,code:h.p5Id,date:"",...values,...amounts(values)});
      }
    }
    const selected=picked.length===1&&rows.length===1?picked[0]:null;
    let actualIncome:number|null=null;
    if(selected&&!actual&&ledger&&eligible.length===1){
      const earliest=await queryOne<{first:string|null}>("SELECT min(txn_date)::text AS first FROM qbo_txn");
      if(earliest?.first)actualIncome=(await postedMargins(eligible,earliest.first,today)).get(eligible[0])?.revenue??null;
    }
    const report:MarginReport={basis,period:start?start+" to "+end:"All dates",
      subtitle:actual?"QuickBooks accrual activity for these dates. Includes only separately identified office payroll. Advances, work in progress and unbilled costs can distort interim margins.":
      "Current whole-job budgets by first accepted estimate date, or planned start if undated. Each project counts once.",
      asOf:displayTime(new Date()),sync:"QuickBooks transaction sync "+(ledger?.last?displayTime(new Date(ledger.last)):"unavailable"),
      warning:warnings.join(" "),rows,total:totalFor(rows),omitted};
    return {all, picked, actual, actualIncome, error, report, rows, selected};
  }
  const data = await readReport().catch(() => null);
  if (!data) return <main className="admin-main"><LiveBooks budgets/><h1>Project margins</h1><p role="alert">The job data could not be verified. Totals are unavailable.</p><Link href="/admin/finance/health">Review QuickBooks sync</Link></main>;
  const {all, picked, actual, actualIncome, error, report, rows, selected} = data;
  return <main className="admin-main app-stack fd-page pm-root" data-keep>
      <LiveBooks budgets/>
      <div className="pm-tools"><h1 className="app-title">Project margins</h1>
        <Link href="/admin/finance/cash-forecast#income">Monthly income &amp; expenses</Link>
        <form action={syncNow}><button className="app-btn app-btn-quiet" type="submit">Sync QuickBooks</button></form>
      </div>
      <Filters key={JSON.stringify(q)} {...{basis,preset,year,today,custom,ids}} jobs={all.map(v=>({id:v.head.id,name:v.head.name}))}/>
      {error?<p role="alert">{error} <Link href="/admin/finance/margins">Reset</Link></p>:<Report report={report}/>}
      {!error&&range&&<PaidCosts projects={all} selected={picked.map(v=>v.head.id)} range={range}/>}
      {selected&&!actual&&<CompareExport key={selected.head.id} name={selected.head.name}
        revenue={rows[0].revenue} cost={!budgetIssue(selected)?toCents(selected.result.revisedBudget):null}
        actualCost={selected.books?.connected?toCents(selected.result.actualCost):null} actualIncome={actualIncome}/>}
      <p className="pm-help"><Link href="/admin/finance/health">Connection and sync history</Link> · <Link href="/admin/finance/projects?show=all">Budget and labor settings</Link></p>
    </main>;
}
