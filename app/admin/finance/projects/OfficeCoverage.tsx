import type {ProjectView} from "../../../lib/finance/dashboard.ts";
import Link from "next/link";
import {query} from "../../../lib/db.ts";
import {officePlan} from "../../../lib/finance/office-budget.ts";
import {isOfficeTime,officeCoverage} from "../../../lib/finance/office-coverage.ts";
import {storedProfitAndLoss} from "../../../lib/finance/qbo/reports.ts";
import {readPlan} from "../cash-forecast/store.ts";
import {monthlyBudget} from "../cash-forecast/cost-rules.ts";
import {classify} from "../cash-forecast/projects.ts";
import {Stat,usd} from "../dash-ui.tsx";

async function dataForMonth(views:ProjectView[]){
  const today=new Intl.DateTimeFormat("en-CA",{timeZone:"America/Boise",year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date());
  const month=today.slice(0,7);
  const [{book},projects,time,statement]=await Promise.all([
    readPlan(),
    query<{id:string;name:string;status:string;origin:string|null;client:string|null;amount:string;start:string|null;finish:string|null;office:string|null}>(`
      SELECT p.id,p.name,p.status,p.origin,p.qbo_customer_id AS client,p.contract_amount AS amount,
        p.planned_start::text AS start,p.planned_completion::text AS finish,s.value::text AS office
        FROM p5_project p LEFT JOIN setting s ON s.key='finance.officeHours.'||p.id::text
        ORDER BY p.id`),
    query<{client:string;item_name:string|null;posted:string;prior:string}>(`
      SELECT customer_qbo_id AS client,item_name,
        COALESCE(SUM(hours) FILTER (WHERE txn_date >= $1::date),0) AS posted,
        COALESCE(SUM(hours) FILTER (WHERE txn_date < $1::date),0) AS prior
        FROM qbo_time_activity WHERE txn_date <= $2::date AND customer_qbo_id IS NOT NULL
        GROUP BY customer_qbo_id,item_name`,[month+"-01",today]),
    storedProfitAndLoss().catch(()=>null)
  ]);
  const budget=book.budget;
  const total=budget && budget.start<=today ? monthlyBudget(budget)
    .filter(b=>!["Debt service","Contingency"].includes(b.kind))
    .reduce((n,b)=>n+b.amount,0):null;
  const period=statement?.report.periods.findIndex(p=>(p.start??p.end)?.slice(0,7)===month)??-1;
  const posted=statement?.report.totals.Expenses?.[period];
  const postedCents=posted==null||posted<0?null:Math.round(posted*100);
  const tagged=time.filter(t=>isOfficeTime(t.item_name));
  const current = new Map(views.map(v => [v.head.id, v.result]));
  const source=projects.map(j=>{
    const id=Number(j.id), result=current.get(id), p=officePlan(j.office);
    // Match the Money Map's decision to the base price. Approved changes
    // affect classification without being added to the client price twice.
    const base = result?.originalContract ?? Number(j.amount ?? 0);
    const price = result?.revisedContract ?? base;
    const basis=[id,j.client,j.status,Math.round(base*100),j.origin].join(":");
    const decision=book.decisions?.find(d=>d.id===id&&d.basis===basis);
    const stage=decision?.stage??classify(j.status,j.origin==="quickbooks",price,j.start??"",today);
    const unique=j.client && projects.filter(x=>x.client===j.client).length===1;
    const lines=unique?tagged.filter(t=>t.client===j.client):[];
    const closed=stage==="Completed"||stage==="Cancelled";
    return {id,name:j.name,status:closed?"Closed":j.status,active:stage==="Active"||stage==="Upcoming",
      plan:p,start:j.start,finish:j.finish,
      prior:lines.reduce((n,t)=>n+Number(t.prior),0),posted:lines.reduce((n,t)=>n+Number(t.posted),0)};
  });
  return {month,total,postedCents,stamp:statement?.syncedAt,...officeCoverage(source,today,total,postedCents)};
}

const display=(c:number|null)=>c===null?"Pending":usd(c/100,true);

export async function OfficeCoverage({views}:{views:ProjectView[]}){
  const m=await dataForMonth(views).catch(()=>null);
  if(!m)return <section className="app-card" id="office-coverage">Office coverage unavailable. Refresh the jobs and monthly plan.</section>;
  const lines=m.rows.filter(r=>r.used>0||r.posted>0);
  const dated=m.rows.filter(r=>r.source==="Dates needed").length;
  const logged=lines.reduce((s,r)=>s+r.posted,0);
  return <section className="app-card" id="office-coverage">
    <h2>Office costs · {m.month}</h2>
    <p>Each job covers payroll and overhead through its own internal labor. Uncovered costs stay with P5. This check adds nothing to job budgets.</p>
    <div className="fd-grid fd-grid-3">
      <Stat label="Monthly operating plan" value={display(m.total)}/>
      <Stat label="Covered by planned hours" value={display(m.budget?.recovered??null)}/>
      <Stat label="Left with P5 on this plan" value={display(m.budget?.uncovered??null)} note="Before hours still to be assigned"/>
    </div>
    <details className="app-details">
      <summary>How the split works · {lines.length} jobs with hours</summary>
      <p>Planned hours come from the active job schedule or this month’s estimate. Recorded office time replaces overlapping hours. Amounts reflect each job’s own hourly rate and remaining allowance. Draft hours are estimates only.</p>
      <ul className="fd-plain">{lines.map(r=><li key={r.id} style={{paddingBlock:"0.6rem"}}>
        <Link className="fd-link" href={"/admin/finance/projects/"+r.id+"?tab=costs#office"}>{r.name}</Link>
        <p>{r.used} h × {usd(r.rate,true)} · {r.source}{r.draft?" · Draft":""} · Planned share {display(r.share)}</p>
        <small>{r.posted.toFixed(2)} h logged · Share of posted expenses {r.posted?display(r.assigned):"pending time"}{r.over>0?" · Hours exceed allowance":""}</small>
      </li>)}</ul>
      {dated>0&&<p>{dated} active jobs need dates or monthly hours.</p>}
      <p>QuickBooks operating expenses so far {display(m.postedCents)}{m.stamp?" · Report read "+new Date(m.stamp).toLocaleDateString("en-US",{timeZone:"America/Boise"}):""}.
      {logged>0?" Covered by logged office time "+display(m.actual?.recovered??null)+". Left at P5 "+display(m.actual?.uncovered??null)+".":" No matched office hours yet. Actual coverage is pending."}</p>
      <p>Only uniquely matched management, administration and accounting time counts. Open the Costs tab on a job to set this month’s hours. No debt payments, contingency reserve, job materials or field hours in the monthly operating plan shown here.</p>
      <Link className="fd-link" href="/admin/finance/cash-forecast">Review the company operating plan</Link>
    </details>
  </section>;
}
