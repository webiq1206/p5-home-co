/**
 * Projects: every job with its contract, budget, profit and whether its own
 * cash reaches the next customer payment. Tap one for every division, line,
 * milestone and transaction. The list builds itself from QuickBooks projects.
 */

import Link from "next/link";

import { checkDatabase } from "../../../lib/db.ts";
import { loadPnl, loadPortfolio, type ProjectView } from "../../../lib/finance/dashboard.ts";
import { ensureProjectsRegistered } from "../../../lib/finance/project-registry.ts";
import { backfillLines } from "../../../lib/finance/qbo/lines.ts";
import { loadFinanceSettings } from "../../../lib/finance/settings.ts";
import { HealthBadge, Meter, pct, Stat, usd } from "../dash-ui.tsx";

export const dynamic = "force-dynamic";

type Search = { q?: string; show?: string; sort?: string };

function arrange(list: ProjectView[], s: Search): ProjectView[] {
  const q = (s.q ?? "").trim().toLowerCase();
  let out = list.filter((p) => {
    if (q && ![p.head.name, p.head.p5Id, p.head.division, p.head.status].some((t) => t.toLowerCase().includes(q))) return false;
    if (s.show === "attention") return p.health !== "good";
    if (s.show === "over") return p.result.revisedBudget > 0 && p.result.budgetVariance < 0;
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
  const search = await searchParams;
  const db = await checkDatabase();
  if (!db.ok) {
    return (
      <main className="admin-main app-stack">
        <h1 className="app-title">Projects</h1>
        <div className="app-banner app-banner-bad">Database unavailable. {db.detail}</div>
      </main>
    );
  }
  await backfillLines().catch(() => 0);
  await ensureProjectsRegistered(5 * 60_000);
  const settings = await loadFinanceSettings();
  const pnl = await loadPnl();
  const all = await loadPortfolio(settings, pnl?.summary.overheadRate ?? 0, { all: search.show === "all" });
  const projects = arrange(all, search);

  return (
    <main className="admin-main app-stack">
      <div>
        <h1 className="app-title">Projects</h1>
        <p className="app-lede">Contract, budget, profit and cash for every job. Actuals come from QuickBooks; budgets from the scope each job was sold on.</p>
      </div>

      <section className="app-card">
        <form method="get" className="fd-filter">
          <label className="app-label fd-wide">Search<input className="app-input" name="q" defaultValue={search.q ?? ""} placeholder="Name, number or company" /></label>
          <label className="app-label">Show
            <select className="app-input" name="show" defaultValue={search.show ?? ""}>
              <option value="">Open projects</option><option value="attention">Needing attention</option>
              <option value="over">Over budget</option><option value="short">Short of next payment</option><option value="all">Closed too</option>
            </select>
          </label>
          <label className="app-label">Sort
            <select className="app-input" name="sort" defaultValue={search.sort ?? ""}>
              <option value="">Newest first</option><option value="margin">Lowest net margin</option><option value="variance">Most over budget</option>
              <option value="cash">Shortest of cash</option><option value="contract">Largest contract</option>
            </select>
          </label>
          <button className="app-btn app-btn-quiet" type="submit">Apply</button>
        </form>
      </section>

      {projects.length === 0 ? (
        <section className="app-card">
          <h3>No projects to show</h3>
          <p>Projects are created here from QuickBooks projects each time QuickBooks syncs. If none appear after a sync, no customer in QuickBooks is set up as a project yet.</p>
        </section>
      ) : projects.map(({ head: h, result: r, coverage, health, warnings }) => (
        <section className="app-card" key={h.id}>
          <div className="app-row">
            <h3><Link href={`/admin/finance/projects/${h.id}`}>{h.name}</Link></h3>
            <HealthBadge health={health} />
          </div>
          <p className="app-muted">{h.p5Id}, {h.division}, {h.status}</p>
          {warnings.slice(0, 2).map((w) => <p key={w.text} className="app-muted">{w.text}</p>)}
          <div className="fd-grid">
            <Stat label="Revised contract" value={usd(r.revisedContract)} note={r.pendingChanges ? `${usd(r.pendingChanges)} pending` : undefined} />
            <Stat label="Cost at completion" value={usd(r.estimateAtCompletion)} note={r.revisedBudget ? `Budget ${usd(r.revisedBudget)}` : "No budget set"} tone={r.revisedBudget > 0 && r.budgetVariance < 0 ? "bad" : undefined} />
            <Stat label="Projected net" value={pct(r.projectedNetPct)} note={`${usd(r.projectedNetProfit)}, gross ${pct(r.projectedGrossPct)}`} tone={r.projectedNetPct !== null && r.projectedNetPct < 15 ? "bad" : undefined} />
            <Stat label="Cash to next payment" value={usd(coverage.surplus)} note={coverage.next ? `Next: ${usd(coverage.next.amount)}` : "No payment due"} tone={coverage.short ? "bad" : undefined} />
          </div>
          <p className="app-muted">{Math.round(r.percentComplete * 100)}% complete by cost, {Math.round(r.percentBilled * 100)}% billed, {usd(r.collected)} received</p>
          <Meter value={r.actualCost} of={r.estimateAtCompletion} label={`${Math.round(r.percentComplete * 100)} percent complete`} tone={r.revisedBudget > 0 && r.budgetVariance < 0 ? "bad" : "good"} />
          <div className="app-btns">
            <Link className="app-btn app-btn-quiet" href={`/admin/finance/projects/${h.id}`}>Open project</Link>
          </div>
        </section>
      ))}
    </main>
  );
}
