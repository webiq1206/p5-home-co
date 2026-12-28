import { budgetIssue, projectSourceIssue } from "../project-review.ts";
import {MarginPair} from "../margins/MarginPair.tsx";
import {sourceInfo,priceCheck} from "../margins/evidence.ts";
import {OfficeCoverage} from "./OfficeCoverage.tsx";
import { requireFinanceViewer } from "../../page-access.ts";
/**
 * Projects: every job with its contract, budget, profit and whether its own
 * cash reaches the next customer payment. Tap one for every division, line,
 * milestone and transaction. The list builds itself from QuickBooks projects.
 */

import Link from "next/link";
import {projectStatus} from "../../../lib/finance/qbo/project-directory.ts";
import {CheckAccess} from "./BookCheck.tsx";
import {LiveBooks} from "./LiveBooks.tsx";
import "./job-books.css";

import { checkDatabase } from "../../../lib/db.ts";
import { loadPortfolio, type ProjectView } from "../../../lib/finance/dashboard.ts";
import { ensureProjectsRegistered } from "../../../lib/finance/project-registry.ts";
import { backfillLines } from "../../../lib/finance/qbo/lines.ts";
import { loadFinanceSettings } from "../../../lib/finance/settings.ts";
import { HealthBadge, Meter, pct, Stat, usd } from "../dash-ui.tsx";

export const dynamic = "force-dynamic";

type Search = { access?:string; q?: string; show?: string; sort?: string };

function callbackNotice(code?:string){
  switch(code){
    case "scope":return "Intuit rejected the Projects permission. Check the production app’s restricted scopes before trying again.";
    case "company":return "The selected company differed from the one connected to P5. The original connection is unchanged.";
    case "denied":return "Intuit returned without approval. The previous connection is unchanged.";
    case "incomplete":return "Intuit didn’t return the details needed to finish. Check the existing connection below.";
    case "exchange":return "P5 couldn’t finish saving the Intuit connection. Check existing access before starting again.";
    case "expired":return "This sign-in link expired or opened in another browser. Check existing access in the original browser.";
    case "superseded":return "P5 kept the newer Projects connection. This older Accounting request was ignored.";
    default:return null;
  }
}
function accessNote(reason:string|null,verified:boolean){
  switch(reason){
    case "scope":return "Intuit reports a missing permission. Check Projects under Restricted scopes in the production Intuit app before authorizing again.";
    case "restricted":return "Intuit refused the project list. Check the app’s Projects permission and the company admin’s access before authorizing again.";
    case "session":return "Intuit did not accept this session. Check Accounting in Finance settings.";
    case "throttled":return "Intuit is limiting requests. Check again later.";
    case "query":return "Intuit couldn’t process P5’s project list request. Signing in again won’t fix this.";
    case "connection":return "The connected company or session changed. Check access again.";
    case "provider":return "P5 couldn’t refresh the project list. Check again later.";
    case "budgets":return "P5 can read the project list. A budget check failed. Review each job’s budget link under Line items.";
    default:return verified?"P5 can read the project list. Each job’s budget is verified separately.":"Check the current connection before approving any new permissions.";
  }
}

function arrange(list: ProjectView[], s: Search): ProjectView[] {
  const q = (s.q ?? "").trim().toLowerCase();
  let out = list.filter((p) => {
    if (q && ![p.head.name, p.head.p5Id, p.head.division, p.head.status].some((t) => t.toLowerCase().includes(q))) return false;
    if (s.show === "attention") return p.health !== "good";
    if (s.show === "over") return p.result.revisedBudget > 0 && p.result.budgetVariance < 0;
    if (s.show === "limit") return !!p.target?.excess;
    if (s.show === "short") return p.coverage.short;
    return true;
  });
  const by = (pick: (p: ProjectView) => number): ProjectView[] => [...out].sort((a, b) => pick(a) - pick(b));
  if (s.sort === "margin") out = by((p) => p.result.projectedNetPct ?? 999);
  if (s.sort === "variance") out = by((p) => p.result.budgetVariance);
  if (s.sort === "cash") out = by((p) => p.coverage.surplus);
  if (s.sort === "contract") out = by((p) => -p.result.revisedContract);
  return out;
}

export default async function ProjectsPage({ searchParams }: { searchParams: Promise<Search> }) {
  const viewer = await requireFinanceViewer();
  const search = await searchParams;
  const db = await checkDatabase();
  if (!db.ok) {
    return (
      <main className="admin-main app-stack fd-page">
        <h1 className="app-title">Projects</h1>
        <div className="app-banner app-banner-bad">Database unavailable. {db.detail}</div>
      </main>
    );
  }
  await backfillLines().catch(() => 0);
  await ensureProjectsRegistered(5 * 60_000);
  const settings = await loadFinanceSettings();
  const all = await loadPortfolio(settings, { all: search.show === "all" });
  const projects = arrange(all, search);
  const links=new Map((await sourceInfo().catch(()=>[])).map(row=>[Number(row.id),row] as const));
  const status = await projectStatus().catch(() => null);
  const notice=callbackNotice(search.access);
  const verified=all.filter(p=>!budgetIssue(p)).length;
  const sum=(fn:(p:ProjectView)=>number)=>all.reduce((n,p)=>n+fn(p),0);
  const time=(stamp:string|null)=>stamp?new Date(stamp).toLocaleString("en-US",{month:"short",day:"numeric",hour:"numeric",minute:"2-digit",timeZone:"America/Boise"})+" MT":"No check yet";

  const filtered = Boolean(search.q || search.show || search.sort);
  const needLook = all.filter((p) => p.health !== "good").length;

  return (
    <main className="admin-main app-stack fd-page">
      <div>
        <h1 className="app-title">Jobs</h1>
        <p className="app-lede">
          {all.length === 0 ? "Every job, and whether it is making money."
            : needLook === 0 ? `All ${all.length} on track.`
              : `${needLook} of ${all.length} ${needLook === 1 ? "needs" : "need"} a look.`}
        </p>
      </div>

      <LiveBooks budgets/>
      <Link href="/admin/finance/margins" className="fd-link">All job margins, period totals &amp; PDF</Link>
      <section className="app-card jb" data-keep>
        <h2>{search.show==="all"?"All jobs":"Open jobs"}</h2>
        <dl>
          <div><dt>Collected</dt><dd>{usd(sum(p=>p.result.collected),true)}</dd></div>
          <div><dt>Unpaid invoices</dt><dd>{usd(sum(p=>p.result.outstanding),true)}</dd></div>
          <div><dt>Unbilled contracts</dt><dd>{usd(sum(p=>p.result.remainingToBill),true)}</dd></div>
          <div><dt>Cost budgets ready</dt><dd>{verified} of {all.length}</dd></div>
        </dl>
        <p>Internal profit target · 20% or higher after office costs. <Link className="fd-link" href="?show=limit">{all.filter(p=>p.target?.excess).length} over the cost limit</Link></p>
        <a href="/admin/finance/cash-forecast">Run a what-if forecast</a>
        <div id="intuit-access" style={{scrollMarginTop:120}}>
          {notice&&<p role="status" className="jb-neg">{notice}</p>}
          {search.access==="checking"&&status&&!notice&&<p role="status">{status.running?"Checking Projects with Intuit…":status.reason?accessNote(status.reason,status.authorized):status.authorized?"Projects verified with Intuit.":"Approval received. Waiting for the first project list."}</p>}
        </div>
        <details className="jb-connection">
          <summary>{!status?"Check QuickBooks":status.running?"Checking Projects…":status.error?"Review Projects connection":status.authorized?"Projects verified":"Check Projects access"}</summary>
          {status?<><p>Last accounting event · {time(status.event)}<br/>Last full sync · {time(status.sync)}<br/>Project directory · {time(status.directory)}</p>
          <p>{accessNote(status.reason,status.authorized)}</p>
          {viewer.role==="administrator"&&<>
            <CheckAccess/>
            {!status.authorized&&!status.running&&<>
              <p>Only after confirming P5’s app permissions, choose the same QuickBooks company. Intuit includes edit access. This view only reads your books.</p>
              <a href="/api/qbo/connect?projects=1">Authorize Projects with Intuit</a>
            </>}
          </>}
          </>:<a href="/admin/finance/health">Check the connection</a>}
        </details>
      </section>
      <OfficeCoverage views={all}/>
      <details className="app-details">
        <summary><span>Find, filter or sort</span></summary>
        <form method="get" className="fd-filter fd-pad">
          <label className="app-label fd-wide">Search<input className="app-input" name="q" defaultValue={search.q ?? ""} placeholder="Job name or company" /></label>
          <label className="app-label">Show
            <select className="app-input" name="show" defaultValue={search.show ?? ""}>
              <option value="">Open jobs</option><option value="attention">Needing a look</option>
              <option value="limit">Above target cost limit</option><option value="over">Over budget</option><option value="short">Short of cash</option><option value="all">Finished jobs too</option>
            </select>
          </label>
          <label className="app-label">Order
            <select className="app-input" name="sort" defaultValue={search.sort ?? ""}>
              <option value="">Newest first</option><option value="margin">Lowest profit first</option><option value="variance">Most over budget first</option>
              <option value="cash">Shortest of cash first</option><option value="contract">Largest first</option>
            </select>
          </label>
          <button className="app-btn app-btn-quiet" type="submit">Show</button>
        </form>
        {filtered && <p className="fd-pad"><Link className="fd-link" href="/admin/finance/projects">Clear and show every open job</Link></p>}
      </details>

      {projects.length === 0 ? (
        <section className="app-card">
          <h3>No jobs to show</h3>
          <p>Jobs appear here by themselves from QuickBooks projects each time QuickBooks is read. If none appear, no customer in QuickBooks is set up as a project yet.</p>
        </section>
      ) : projects.map(project => {
        const {head:h,result:r,target:t,coverage,health,warnings}=project;
        const ready=!budgetIssue(project);
        const over = r.revisedBudget > 0 && r.budgetVariance < 0;
        return (
          <section className="app-card" key={h.id}>
            <div className="app-row">
              <h3><Link href={`/admin/finance/projects/${h.id}`}>{h.name}</Link></h3>
              <HealthBadge health={health} />
            </div>
            <MarginPair project={project} issue={priceCheck(links.get(h.id))}/>
            <p className="app-muted">{warnings[0]?.text ?? `${h.division}, ${h.status}`}</p>
            <div className="fd-grid fd-grid-3">
              {!ready||projectSourceIssue(project)||r.projectedNetPct===null?<Stat label="Profit expected" value="Needs review"/>:<Stat label="Profit expected" value={usd(r.projectedNetProfit)} note={`${pct(r.projectedNetPct)} of ${usd(r.revisedContract)}`} tone={r.projectedNetPct !== null && r.projectedNetPct < 15 ? "bad" : undefined} />}
              <Stat label="Budget" value={!ready ? "Needs review" : over ? `${usd(-r.budgetVariance)} over` : "On budget"} note={r.revisedBudget ? `${usd(r.estimateAtCompletion)} of ${usd(r.revisedBudget)}` : undefined} tone={over ? "bad" : undefined} />
              <Stat label="Cash to next payment" value={!ready?"Unknown":coverage.short ? `${usd(-coverage.surplus)} short` : "Covered"} note={coverage.next ? `${usd(coverage.next.amount)} coming` : "No payment due"} tone={coverage.short ? "bad" : undefined} />
            </div>
            {t && ready && !projectSourceIssue(project) && <p><Link className="fd-link" href={`/admin/finance/projects/${h.id}?tab=costs#target`}>{t.pct}% internal target</Link> · {t.basis}
              {t.limit!==null && <> · {usd(t.limit,true)} total cost limit{t.excess?" · "+usd(t.excess,true)+" over":t.variance===null?" · Planning only":" · Within target"}</>}</p>}
            {ready&&<Meter value={r.actualCost} of={r.estimateAtCompletion} label={`${Math.round(r.percentComplete * 100)} percent done`} tone={over ? "bad" : "good"} />}
            <p className="app-muted">{usd(r.collected,true)} received · {usd(r.outstanding,true)} open</p>
            <div className="app-btns">
              <Link className="app-btn app-btn-quiet" href={`/admin/finance/projects/${h.id}`}>Open</Link>
              <Link className="app-btn app-btn-quiet" href={`/admin/finance/projects/${h.id}?tab=lines`}>Line items</Link>
              <Link className="app-btn app-btn-quiet" href={"/admin/finance/portal?project="+h.id}>Client setup</Link>
            </div>
          </section>
        );
      })}
    </main>
  );
}
