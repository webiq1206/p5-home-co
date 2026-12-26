import {InfoTip} from "../InfoTip.tsx";
import Link from "next/link";
import GroupTracker from "./GroupTracker.tsx";
import "./groups.css";
import Coverage from "./Coverage.tsx";
import { redirect } from "next/navigation";
import AdminChrome, { canSeeFinance } from "../AdminChrome.tsx";
import AppTabs, { pickTab } from "../AppTabs.tsx";
import { getSessionUser } from "../../lib/auth.ts";
import { can } from "../../lib/leads/permissions.ts";
import { loadSettings } from "../../lib/leads/settings.ts";
import { growthPeriod, loadGrowthMetrics, type GrowthMetrics, type GrowthSource } from "./metrics.ts";
import { growthRecords, type Records } from "./store.ts";
import { countedCost, channels, dayPlus, isDate, keyOf, mondayOf, names, unitCost } from "./plan.ts";
import { CostForm, Placements, WeekPlan, dollars, showDay, type Context } from "./Forms.tsx";
import "./growth.css";

export const dynamic = "force-dynamic";
const tabs=[{id:"today",label:"Today"},{id:"plan",label:"Weekly plan"},{id:"placements",label:"Placements"},{id:"results",label:"Results"},{id:"groups",label:"Facebook groups"}];
const notices: Record<string,string> = {
  saved:"Saved for the P5 team.",
  invalid:"Check the dates, amounts, code and matching channel. Active links need a start date. Completed reviews need a decision.",
  conflict:"Another update was saved or the code is in use. Review the latest entry before editing.",
};
const one=(v:string|string[]|undefined)=>typeof v==="string"?v:"";
function Numbers({items}:{items:[string,number|string][]}) {
  return <dl className="growth-stats">{items.map(([k,v])=><div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>;
}

function Today({m,review,minutes}:{m:GrowthMetrics;review:number|null;minutes:number}){
  const qualified=m.monthByBrand.reduce((n,r)=>n+r.qualified,0);
  const targets:Record<string,number>={"Boise Handyman Co":40,"Boise Cabinet Co":25,"Boise Remodeling Co":20,"Boise Construction Co":10,"Boise ADU Co":5};
  return <>
    <div className="growth-cols">
      <section className="app-card growth-front">
        <h2>Sales priorities</h2>
        <h3>{m.needsReply?"Answer customers first":m.missingDate?"Set missing follow-up dates":m.overdue?"Review overdue follow-ups":"Check today’s commitments"}</h3>
        <Numbers items={[[ "Need a reply",m.needsReply],["Past due",m.overdue],["Due later today",m.dueToday],["Missing dates",m.missingDate]]}/>
        <p>Open deals · {m.open}. Waiting for a first reply · {m.waiting}. Unassigned · {m.unassigned}. Check the last conversation before calling.</p>
        <p>Sent estimates due by today or missing a date · {m.estimatesDue} of {m.estimatesSent}.</p>
        <Link className="app-btn app-btn-primary" href="/admin/lead-manager">Open Lead Manager</Link>
      </section>
      <section className="app-card">
        <h2>New inquiries</h2>
        <Numbers items={[["Today",m.today],["This week",m.week],["This month",m.month],["Upcoming visits",m.upcomingAppointments]]}/>
        <p>Respond within {minutes} business minutes. Record the outcome once to set the next reminder.</p>
        <Link className="app-btn app-btn-quiet" href="/admin/growth?tab=plan">Open this week’s plan</Link>
        {review!==null&&review>0&&<Link className="app-btn app-btn-quiet" href="/admin/growth?tab=placements">Review {review} active placements</Link>}
      </section>
    </div>
    <div className="growth-cols">
      <section className="app-card"><h2>Monthly goal</h2>
        <p className="app-big">{qualified} of 100 qualified</p>
        <progress aria-label="Qualified monthly leads" max={100} value={Math.min(100,qualified)}/>
        <p>Inquiries received this month and explicitly qualified or won. The service targets are planning goals.</p>
        <details className="growth-row"><summary>By service</summary>
          {m.monthByBrand.map(r=><div className="growth-line" key={r.brand}>{r.brand}<b>{r.qualified}{targets[r.brand]?" / "+targets[r.brand]:""}</b></div>)}
        </details>
      </section>
      <section className="app-card"><h2>Capacity and pipeline <InfoTip term="pipeline">Open quotes are possible work. They do not count as cash received. Check crew availability before scheduling.</InfoTip></h2>
        <p className="app-big">{m.activeProjects===null?"Project count unavailable":m.activeProjects+(m.activeProjects===1?" active project":" active projects")}</p>
        <p>{dollars(m.openValue)} in estimated open work across {m.openValueKnown} priced {m.openValueKnown===1?"deal":"deals"}. Confirm available crew time before expanding.</p>
        <details className="growth-row"><summary>Pipeline stages</summary>
          {m.stages.map(s=><div className="growth-line" key={s.stage}>{s.stage}<b>{s.count}</b></div>)}
        </details>
        <Link className="app-btn app-btn-quiet" href="/admin/finance/projects">Check jobs</Link>
      </section>
    </div>
  </>;
}

function Performance({v}:{v:GrowthSource}){
  return <><Numbers items={[["Qualified",v.qualified],["Booked",v.booked],["Visits held",v.held],["Won",v.won]]}/>
    <p>Linked contracts <strong>{dollars(v.wonValue)}</strong> ({v.wonValueKnown}/{v.won} wins). Projected net profit <strong>{dollars(v.expectedProfit)}</strong> ({v.profitKnown}/{v.won} wins).</p>
  </>;
}

function Results({m,week,data}:{m:GrowthMetrics;week:string;data:Records}){
  const groups=new Map<string,{channel:string;code:string;result?:GrowthSource}>();
  for(const e of data.efforts) groups.set(keyOf(e.channel,e.code),{channel:e.channel,code:e.code});
  for(const p of data.placements) if(p.active || (p.started && p.started<=dayPlus(week,6))) groups.set(keyOf(names[p.source],p.code),{channel:names[p.source],code:p.code});
  for(const s of m.sources){
    const prev=groups.get(keyOf(s.source,s.code));
    groups.set(keyOf(s.source,s.code),{channel:prev?.channel??s.source,code:s.code??"",result:s});
  }
  const cash=data.efforts.reduce((n,r)=>n+r.spend_cents,0);
  const total=data.efforts.reduce((n,r)=>n+countedCost(r.spend_cents,r.minutes,r.rate_cents),0);
  return <div className="app-stack">
    <section className="app-card">
      <h2>Sales from this week’s inquiries</h2>
      <p className="app-big">{m.total.leads} new {m.total.leads===1?"opportunity":"opportunities"}</p>
      <Performance v={m.total}/>
      <p>As these opportunities advance, this week updates. Held visits require an explicit log. Contract and profit figures come from linked jobs with usable data. They exclude unlinked wins.</p>
      <details className="growth-row"><summary>Response time</summary>
        <p>{m.onTime} of {m.firstAttempts} measured first attempts met the deadline. Median elapsed time {m.medianMinutes===null?"unavailable":m.medianMinutes+" minutes"}. {m.unverifiedAttempts} prior responses have no measurable first attempt. {m.missingAttempt} other inquiries have no logged attempt.</p>
      </details>
    </section>
    <section className="app-card">
      <h2>Cost and results by source <InfoTip term="cost by source">Compare spending and staff time with inquiries that became jobs. A submitted form alone is not a sale.</InfoTip></h2>
      <p>{data.efforts.length?dollars(cash/100)+" cash and "+dollars((total-cash)/100)+" in staff time recorded.":"No marketing costs recorded for this week."} Enter only costs actually incurred. Missing entries stay unknown.</p>
      {[...groups.entries()].sort((a,b)=>(b[1].result?.leads??0)-(a[1].result?.leads??0)).map(([key,{channel,code,result}])=>{
        const e=data.efforts.find(r=>keyOf(r.channel,r.code)===key);
        const cost=e?countedCost(e.spend_cents,e.minutes,e.rate_cents):null;
        const p=code?data.placements.find(x=>x.code===code):undefined;
        return <details className="growth-row" key={key}>
          <summary><span>{channel}{code?" · "+code.toUpperCase():""}<small>{p?.label??"Original source"} · {cost===null?"No cost entered":dollars(cost/100)+" cost"}</small></span><span>{result?.leads??0} {(result?.leads??0)===1?"inquiry":"inquiries"}<small>{result?.won??0} won</small></span></summary>
          {result&&<Performance v={result}/>}
          {cost!==null&&result&&<p>Cost per qualified lead <strong>{dollars(unitCost(cost,result.qualified))}</strong> · Cost per win <strong>{dollars(unitCost(cost,result.won))}</strong></p>}
          {p && names[p.source]!==channel ? <p>Channel differs from the registered code. Review the original link before assigning costs.</p> : code&&!p?<p>Register this code in Placements before adding costs.</p>:channels.includes(channel)?
            <CostForm key={e?.revision??0} week={week} channel={channel} code={code} entry={e}/>:<p>No manual cost entry for this source.</p>}
        </details>;
      })}
      <details className="growth-row"><summary>Record cost for another channel</summary><p>For registered placements, use the code above. Do not enter the same cost twice.</p><CostForm week={week}/></details>
    </section>
  </div>;
}

type Params=Record<string,string|string[]|undefined>;
export default async function GrowthPage({searchParams}:{searchParams:Promise<Params>}){
  const user=await getSessionUser();
  if(!user?.isActive)redirect("/admin/login");
  if(!can(user.role,"view_reports") || !can(user.role,"view_all_leads") || !canSeeFinance(user.role))redirect("/admin");
  const params=await searchParams;
  const tab=pickTab(tabs,params.tab);
  // Group monitoring is current, independent of the selected report week.
  if(tab==="groups") return <>
    <AdminChrome user={user} active="dashboard" subtitle="Marketing & growth"/>
    <main className="admin-main growth" data-keep>
      <Link className="app-back" href="/admin">Dashboard</Link>
      <h1 className="admin-h1">Marketing &amp; growth</h1>
      <AppTabs base="/admin/growth" tabs={tabs} current={tab} label="Growth sections"/>
      <GroupTracker/>
    </main>
  </>;
  const period=growthPeriod({ownerId:null},new Date());
  const asked=one(params.week);
  const week=tab!=="today" && isDate(asked) && asked<=period.monday ? mondayOf(asked) : period.monday;
  const [settings,m,data]=await Promise.all([
    loadSettings(),
    loadGrowthMetrics({ownerId:null,start:week,end:week===period.monday?period.today:dayPlus(week,6),includeFinance:true}).catch(()=>null),
    growthRecords(week).catch(()=>null)
  ]);
  const review=data?.placements.filter(p=>p.active&&p.review_on<=period.today).length??null;
  const ctx:Context|null=data?{data,week,today:period.today}:null;
  const notice=one(params.notice);
  const codes=new Map<string,number>();
  for(const s of m?.sources??[])if(s.code)codes.set(s.code,(codes.get(s.code)??0)+s.leads);
  return <>
    <AdminChrome user={user} active="dashboard" subtitle="Marketing & growth"/>
    <main className="admin-main growth" data-keep>
      <Link className="app-back" href="/admin">Dashboard</Link>
      <h1 className="admin-h1">Marketing &amp; growth</h1>
      <p className="admin-sub">P5 Home Co and all five services · Boise time</p>
      <AppTabs base={"/admin/growth?week="+week} tabs={tabs} current={tab} label="Growth sections"/>
      {tab!=="today"&&<nav className="growth-week" aria-label="Report week">
        <Link aria-label="Previous week" href={"/admin/growth?tab="+tab+"&week="+dayPlus(week,-7)}>‹ Earlier</Link>
        <b>{showDay(week)} to {showDay(dayPlus(week,6))}, {dayPlus(week,6).slice(0,4)}</b>
        {week<period.monday?<Link aria-label="Next week" href={"/admin/growth?tab="+tab+"&week="+dayPlus(week,7)}>Later ›</Link>:<span>This week</span>}
      </nav>}
      {Object.hasOwn(notices,notice)&&<p className="admin-notice" role={notice==="saved"?"status":"alert"}>{notices[notice]}</p>}
      {!m&&<p role="alert" className="admin-notice">Lead totals unavailable. <Link href="/admin/lead-manager">Check Lead Manager</Link></p>}
      {!data&&<p role="alert" className="admin-notice">Weekly records are unavailable. Check the database migration and retry.</p>}
      {tab==="today"&&m&&<Today m={m} review={review} minutes={settings.firstResponseTargetMinutes}/>}
      {tab==="today"&&<Coverage run={one(params.check)==="crm"} enabled={settings.featureFlags.hubspotIntegrationEnabled}/>}
      {tab==="plan"&&ctx&&<WeekPlan key={week} {...ctx}/>}
      {tab==="placements"&&ctx&&<Placements key={week} context={ctx} leads={m?codes:null}/>}
      {tab==="results"&&m&&data&&<Results key={week} m={m} data={data} week={week}/>}
      <details className="app-card growth-help">
        <summary>Connected systems and tasks</summary>
        <p>Lead Manager supplies opportunities, owners and reminders. P5 Finance supplies project figures. Placement opens are counted by the P5 link. Costs and relationship activities are entered by the team.</p>
        <p>HubSpot sync is {settings.featureFlags.hubspotIntegrationEnabled?"enabled":"disabled"} in settings. Verify delivery in system health. Totals use P5 records. The HubSpot check lists unlinked deals separately. No messages, posts or ads are sent from this screen.</p>
        <Link className="app-btn app-btn-quiet" href="/admin/finance/health">System health</Link>
      </details>
    </main>
  </>;
}
