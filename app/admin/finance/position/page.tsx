import { budgetIssue, projectSourceIssue } from "../project-review.ts";
import { requireFinanceViewer } from "../../page-access.ts";
/**
 * Where we stand (owner, 3 December 2026).
 *
 * One question to a card, in the owners' words: the answer large, one sentence
 * under it, and the working behind a tap. Nothing on the first screen needs an
 * accounting word. Every figure opens to the QuickBooks accounts or jobs it
 * was added up from.
 */

import Link from "next/link";

import { LiveBooks } from "../projects/LiveBooks.tsx";
import { checkDatabase } from "../../../lib/db.ts";
import { loadCompany, type CompanyView } from "../../../lib/finance/dashboard.ts";
import { ensureProjectsRegistered } from "../../../lib/finance/project-registry.ts";
import { backfillLines } from "../../../lib/finance/qbo/lines.ts";
import { loadFinanceSettings } from "../../../lib/finance/settings.ts";
import { syncNow } from "../actions.ts";
import { Bars, day, HealthBadge, pct, Stat, usd, when } from "../dash-ui.tsx";

export const dynamic = "force-dynamic";

const plural = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;

function recent(v: CompanyView) {
  const t = Date.parse(String(v.lastSync.at ?? ""));
  const age = Date.now() - t;
  return v.lastSync.status === "succeeded" && Number.isFinite(age) && age >= -60000 && age <= 36*3600000;
}
function read(v: CompanyView) {
  // The book ledger includes undeposited receipts. Keep the bank comparison
  // and book-only weekly projections on the same cleared starting basis.
  const bankOnly = (cash:number) => (Math.round(cash*100)-Math.round(v.cash.undeposited*100))/100;
  const availableToOperate=bankOnly(v.position.availableToOperate);
  const p = {...v.position, availableToOperate, totalCash:bankOnly(v.position.totalCash),
    runwayMonths:v.monthlyOwnerPay>0 && v.position.monthlyBurn>0
      ? Math.round(Math.max(0,availableToOperate)/v.position.monthlyBurn*10)/10 : null,
    canPayOwners:v.monthlyOwnerPay>0 && availableToOperate>=v.monthlyOwnerPay};
  const active = v.projects.filter((x) => !projectSourceIssue(x) && !budgetIssue(x) && x.result.projectedNetPct !== null);
  const losing = active.filter((x) => x.result.projectedNetProfit < 0);
  const underFloor = active.filter((x) => x.result.projectedNetPct !== null && x.result.projectedNetPct < 15 && x.result.projectedNetProfit >= 0);
  const over = active.filter((x) => x.result.revisedBudget > 0 && x.result.budgetVariance < 0);
  const overBy = over.reduce((a, x) => a - x.result.budgetVariance, 0);
  const short = v.projects.filter((x) => x.coverage.short && x.result.remainingCost + x.result.unpaidCost > 0);
  const gross = active.reduce((a, x) => a + x.result.projectedGrossProfit, 0);
  const net = active.reduce((a, x) => a + x.result.projectedNetProfit, 0);
  const next = v.outlook.inflows
    .filter((i) => i.amount > 0)
    .sort((a, b) => (a.date ?? "9999").localeCompare(b.date ?? "9999"))[0] ?? null;
  const worst = active.filter(x => !x.liveCost)
    .flatMap((x) => x.lines.filter((l) => l.variance !== null && l.variance < 0).map((l) => ({ id: x.head.id, job: x.head.name, title: l.title, by: -(l.variance as number) })))
    .sort((a, b) => b.by - a.by)
    .slice(0, 3);

  let tone: "good" | "info" | "bad" = "good";
  let verdict = "Review the payment plan before spending money.";
  if (p.availableToOperate < 0 || losing.length) {
    tone = "bad";
    verdict = "Needs action: " + [
      p.availableToOperate < 0 ? "more cash is spoken for than is in the bank" : null,
      losing.length ? `${plural(losing.length, "job is", "jobs are")} set to lose money` : null,
    ].filter(Boolean).join("; ") + ".";
  } else if (underFloor.length || over.length || short.length || (p.runwayMonths !== null && p.runwayMonths < 3)) {
    tone = "info";
    verdict = "Keep an eye on: " + [
      underFloor.length ? `${plural(underFloor.length, "job", "jobs")} under the 15% profit floor` : null,
      over.length ? `${plural(over.length, "job", "jobs")} over budget` : null,
      short.length ? `${plural(short.length, "job", "jobs")} short of cash before the next payment` : null,
      p.runwayMonths !== null && p.runwayMonths < 3 ? `only ${p.runwayMonths} months of overhead covered` : null,
    ].filter(Boolean).join("; ") + ".";
  }

  const pay = v.gaps.length || !v.monthlyOwnerPay || !recent(v)
    ? { ok: null, head: "Check the plan", text: "Review payments already made and upcoming bills before taking money out." }
    : p.canPayOwners
      ? { ok: true, head: "Covered on the books", text: "This compares recorded balances with one month of owner pay. Check planned payments before taking money out." }
      : { ok: false, head: "Too little set aside", text: `The books show ${usd(p.availableToOperate,true)} left after reserves and bills. A month of owner pay is ${usd(v.monthlyOwnerPay)}. Check the full plan before paying.` };

  if(tone==="good"&&active.length<v.projects.length){tone="info";verdict="Check project budgets and prices before relying on margin or cash projections."}
  return { bankOnly, p, active, losing, underFloor, over, overBy, short, gross, net, next, worst, tone, verdict, pay };
}

export default async function PositionPage() {
  await requireFinanceViewer();
  const db = await checkDatabase();
  if (!db.ok) {
    return (
      <main className="admin-main app-stack fd-page">
        <h1 className="app-title">Where we stand</h1>
        <p>These are the amounts on the books. For planned draws, owner payments and future cash, <Link href="/admin/finance/cash-forecast">open the financial dashboard</Link>.</p>
        <div className="app-banner app-banner-bad">Database unavailable. {db.detail}</div>
      </main>
    );
  }
  // Both only ever add, and both skip themselves when there is nothing to do.
  await backfillLines().catch(() => 0);
  await ensureProjectsRegistered(5 * 60_000);
  const settings = await loadFinanceSettings();
  const v = await loadCompany(settings);
  const pnl = v.pnl?.summary ?? null;
  const { bankOnly, p, active, losing, underFloor, over, overBy, short, gross, net, next, worst, tone, verdict, pay } = read(v);
  const spoken = p.totalCash - p.availableToOperate;
  const synced = recent(v);
  const flagged = new Set([...losing, ...underFloor, ...over, ...short,...v.projects.filter(x=>!active.includes(x))].map((x) => x.head.id)).size;

  return (
    <main className="admin-main app-stack fd-page">
      <LiveBooks budgets />
      <div>
        <h1 className="app-title">Where we stand</h1>
        <p>These are the amounts on the books. For planned draws, owner payments and future cash, <Link href="/admin/finance/cash-forecast">open the financial dashboard</Link>.</p>
        <form action={syncNow} className="fd-sync">
          <span className={synced ? undefined : "fd-sync-bad"}>
            {synced ? `From QuickBooks, updated ${when(v.lastSync.at)}` : v.lastSync.status === "succeeded" ? "QuickBooks data needs a fresh check" : v.lastSync.status === "running" ? "QuickBooks is updating. Check back when it finishes." : v.lastSync.status ? "The last QuickBooks update did not finish." : "QuickBooks has not been read yet"}
          </span>
          <button className="fd-sync-btn" type="submit">Update now</button>
        </form>
      </div>

      <div className={`app-banner app-banner-${synced&&(!v.gaps.length||tone==="bad")?tone:"info"}`} role="status">{!synced?"Refresh QuickBooks before relying on these balances.":v.gaps.length&&tone==="good"?"Check the missing data before spending.":verdict}</div>
      <p><Link href="/admin/finance/cash-forecast#cfo-now">Check spending limits</Link> · <Link href="/admin/finance/cash-forecast#cfo-pay">Check upcoming owner pay</Link></p>

      <section className="app-card" data-keep>
        <h2>Bank balance after recorded holds</h2>
        <p className={`fd-hero${p.availableToOperate < 0 ? " fd-hero-bad" : ""}`}>{usd(p.availableToOperate,true)}</p>
        <p className="app-muted">
          {p.availableToOperate < 0
            ? "More is already spoken for than is in the bank. Spending now uses customers' money or money owed to others."
            : "Recorded balances only. Unposted payments, future job costs and upcoming tax holds can reduce what is available."}
        </p>
        <ul className="fd-fall">
          <li><span>In the bank</span><b>{usd(p.totalCash,true)}</b></li>
          <li><span>Already spoken for</span><b>-{usd(spoken,true)}</b></li>
          <li className="fd-fall-total"><span>Left on the books</span><b>{usd(p.availableToOperate,true)}</b></li>
        </ul>
        <details className="app-details">
          <summary><span>See what is spoken for</span></summary>
          <ul className="fd-fall fd-pad">
            <li><span>Customers&apos; money for work not done yet<small>{p.heldBasis === "projects" ? `Worked out job by job. QuickBooks shows ${usd(p.heldOnBooks)} as deposits.` : `From the deposit accounts in QuickBooks. Job by job comes to ${usd(p.heldFromProjects)}.`}</small></span><b>{usd(p.heldForCustomers)}</b></li>
            <li><span>Bills we owe<small>Vendors and subcontractors</small></span><b>{usd(p.billsOwed)}</b></li>
            <li><span>Credit cards</span><b>{usd(p.cardsOwed)}</b></li>
            <li><span>Payroll and payroll taxes owed</span><b>{usd(p.payrollAndTaxesOwed)}</b></li>
            <li><span>Set aside for income tax<small>{Math.round(settings.taxReserve.rate * 100)}% of {usd(v.ytdNetIncome)} profit this year</small></span><b>{usd(p.taxSetAside)}</b></li>
            <li><span>Safety cushion<small>The minimum the owners keep untouched</small></span><b>{usd(p.reserves)}</b></li>
            <li className="fd-fall-total"><span>Spoken for</span><b>{usd(spoken,true)}</b></li>
          </ul>
          <p className="app-muted fd-pad">Bank accounts include {usd(v.cash.operating,true)} operating, {usd(v.cash.taxReserve,true)} for tax and {usd(v.cash.operatingReserve,true)} in reserve. We exclude {usd(v.cash.undeposited,true)} waiting for deposit. The CFO also protects savings and payments that have not posted.</p>
        </details>
      </section>

      <section className="app-card" data-keep>
        <h2>Owner pay on the books</h2>
        <p className={`fd-answer${pay.ok === false ? " fd-hero-bad" : ""}`}>{pay.head}</p>
        <p className="app-muted">{pay.text}</p>
        {p.runwayMonths===null ? <p>Book records alone cannot show how long cash will last. <Link href="/admin/finance/cash-forecast#cfo-pay">Check the owner pay schedule</Link>.</p> : <div className="fd-grid">
          <Stat label="Months we can run" value={p.runwayMonths === null ? "Not known" : `${p.runwayMonths}`} note={`On free cash, at ${usd(p.monthlyBurn)} a month of overhead and owner pay`} tone={p.runwayMonths !== null && p.runwayMonths < 3 ? "bad" : undefined} />
          <Stat label="Owner pay" value={usd(v.monthlyOwnerPay)} note="A month" />
        </div>}
      </section>

      <section className="app-card" data-keep>
        <h2>Open invoices and bills</h2>
        <p><Link href="/admin/finance/cash-forecast">See the full progress payment plan</Link> for upcoming deposits, including work we have yet to bill.</p>
        <details className="app-details">
          <summary>See the estimate based on job records only</summary>
          <p className="app-muted">This separate estimate uses dates from job records and average costs. It leaves out changes made in the operating plan. Use the financial dashboard for spending decisions.</p>
        {next ? (
          <>
            <p className="fd-answer">{usd(next.amount)} on {day(next.date)}</p>
            <p className="app-muted">{next.label}</p>
          </>
        ) : (
          <>
            <p className="fd-answer">No dates on file</p>
            <p className="app-muted">Check the progress payment plan for estimated dates.</p>
          </>
        )}
        <p className="fd-sub">Estimate from job records</p>
        <div className="fd-grid fd-grid-3">
          <Stat label="In 30 days" value={usd(bankOnly(v.outlook.at30))} tone={bankOnly(v.outlook.at30) < 0 ? "bad" : undefined} />
          <Stat label="In 60 days" value={usd(bankOnly(v.outlook.at60))} tone={bankOnly(v.outlook.at60) < 0 ? "bad" : undefined} />
          <Stat label="In 90 days" value={usd(bankOnly(v.outlook.at90))} tone={bankOnly(v.outlook.at90) < 0 ? "bad" : undefined} />
        </div>
        <details className="app-details">
          <summary><span>See the next 13 weeks</span></summary>
          <p className="app-muted fd-pad">The least left at the end of a week is {usd(bankOnly(v.outlook.lowest.closing))} for the week of {day(v.outlook.lowest.weekStart)}.</p>
          <div className="fd-pad">
            <Bars values={v.outlook.weeks.map((w) => bankOnly(w.closing))} label="Cash expected at the end of each of the next 13 weeks" first={`Week of ${day(v.outlook.weeks[0]?.weekStart)}`} last={`Week of ${day(v.outlook.weeks[12]?.weekStart)}`} />
          </div>
          <table className="fd-table">
            <thead><tr><th>Week of</th><th className="fd-num">In</th><th className="fd-num">Out</th><th className="fd-num">Cash at week end</th></tr></thead>
            <tbody>
              {v.outlook.weeks.map((w) => (
                <tr key={w.weekStart}><td>{day(w.weekStart)}</td><td className="fd-num">{usd(w.inflow)}</td><td className="fd-num">{usd(w.outflow)}</td><td className="fd-num">{usd(bankOnly(w.closing))}</td></tr>
              ))}
            </tbody>
          </table>
          {v.outlook.assumptions.length > 0 && (
            <ul className="app-list">{v.outlook.assumptions.map((a) => <li key={a}><small>{a}</small></li>)}</ul>
          )}
        </details>
        <details className="app-details">
          <summary><span>Payments on file</span><span>{v.outlook.inflows.length}</span></summary>
          <ul className="app-list">
            {[...v.outlook.inflows].sort((a, b) => (a.date ?? "").localeCompare(b.date ?? "")).map((i, k) => (
              <li key={k}><b>{usd(i.amount)} on {day(i.date)}</b>{i.label}<small>{i.source}</small></li>
            ))}
          </ul>
        </details>
        </details>
        <div className="fd-grid">
          <Stat label="Customers owe us" value={usd(v.openInvoices)} note={v.overdueInvoices > 0 ? `${usd(v.overdueInvoices)} is late` : "None late"} tone={v.overdueInvoices > 0 ? "bad" : undefined} />
          <Stat label="We owe vendors" value={usd(v.openBills)} note={v.overdueBills > 0 ? `${usd(v.overdueBills)} is late` : "None late"} tone={v.overdueBills > 0 ? "bad" : undefined} />
        </div>
      </section>

      <section className="app-card" data-keep>
        <h2>Are the jobs OK?</h2>
        {v.projects.length === 0 ? (
          <p className="app-muted">No open jobs yet. They appear here by themselves from QuickBooks projects.</p>
        ) : (
          <>
            <p className={`fd-answer${flagged ? " fd-hero-bad" : ""}`}>
              {flagged ? `${plural(flagged, "job needs", "jobs need")} a look` : `Yes, all ${v.projects.length}`}
            </p>
            <ul className="fd-checks">
              <li className={losing.length || underFloor.length ? "fd-no" : "fd-yes"}>
                {active.length<v.projects.length ? "Margin checks require verified contracts, budgets and overhead."
                  : !losing.length && !underFloor.length ? "Every job is set to make at least the 15% profit floor."
                    : `${losing.length ? `${plural(losing.length, "job is", "jobs are")} set to lose money. ` : ""}${underFloor.length ? `${plural(underFloor.length, "job is", "jobs are")} under the 15% profit floor.` : ""}`}
              </li>
              <li className={over.length ? "fd-no" : "fd-yes"}>
                {!over.length ? active.length<v.projects.length?"Review incomplete budgets.":"Every job is within its budget." : `${plural(over.length, "job is", "jobs are")} heading over budget, by ${usd(overBy)} in all.`}
              </li>
              <li className={short.length ? "fd-no" : "fd-yes"}>
                {!short.length ? active.length<v.projects.length?"Cash coverage is provisional.":"No shortage appears in the job records. Check payment dates before committing funds."
                  : `${plural(short.length, "job is", "jobs are")} short of cash before the next payment, by ${usd(p.jobShortfalls)}.`}
                {short.length>0&&<> <Link href="/admin/finance/cash-forecast#cfo-months">Check funding before scheduling more work</Link>.</>}
              </li>
            </ul>
            <ul className="fd-jobs">
              {v.projects.map((x) => (
                <li key={x.head.id}>
                  <Link href={`/admin/finance/projects/${x.head.id}`}>
                    <span>
                      <b>{x.head.name}</b>
                      <small>
                        {active.includes(x)
                          ? `${usd(x.result.projectedNetProfit)} profit expected (${pct(x.result.projectedNetPct)}), ${Math.round(x.result.percentComplete * 100)}% done`
                          : "Review contract and costs"}
                      </small>
                    </span>
                    <HealthBadge health={x.health} />
                  </Link>
                </li>
              ))}
            </ul>
            {worst.length > 0 && (
              <>
                <p className="fd-sub">Where we are losing money</p>
                <ul className="app-list">
                  {worst.map((w) => (
                    <li key={`${w.id}-${w.title}`}><b>{usd(w.by)} over: {w.title}</b><small>{w.job}</small></li>
                  ))}
                </ul>
              </>
            )}
            <p className="app-muted">Profit expected on jobs with complete inputs ({active.length} of {v.projects.length}): {usd(net)} after overhead ({usd(gross)} before it).</p>
            <div className="app-btns">
              <Link className="app-btn app-btn-quiet" href="/admin/finance/projects">See every job</Link>
            </div>
          </>
        )}
      </section>

      <section className="app-card">
        <h2>Are we making money?</h2>
        {!pnl ? (
          <p className="app-muted">The profit report is read from QuickBooks on the next update. Tap Update now at the top.</p>
        ) : (
          <>
            <p className={`fd-answer${pnl.trailing.netIncome < 0 ? " fd-hero-bad" : ""}`}>
              {pnl.trailing.netIncome < 0 ? `No: ${usd(-pnl.trailing.netIncome)} lost` : `Yes: ${usd(pnl.trailing.netIncome)} profit`}
            </p>
            <p className="app-muted">Over the last {pnl.trailing.months} full months, {pct(pnl.trailing.netPct)} of sales, as QuickBooks reports it.</p>
            <ul className="fd-fall">
              <li><span>Sales</span><b>{usd(pnl.trailing.income)}</b></li>
              <li><span>Cost of the jobs</span><b>-{usd(pnl.trailing.income - pnl.trailing.grossProfit)}</b></li>
              <li><span>Left after job costs<small>{pct(pnl.trailing.grossPct)} of sales</small></span><b>{usd(pnl.trailing.grossProfit)}</b></li>
              <li><span>Overhead<small>{usd(pnl.monthlyOverhead)} a month to keep the doors open</small></span><b>-{usd(pnl.trailing.overhead)}</b></li>
              <li className="fd-fall-total"><span>Profit</span><b>{usd(pnl.trailing.netIncome)}</b></li>
            </ul>
            <details className="app-details">
              <summary><span>Month by month</span></summary>
              <div className="fd-pad">
                <Bars values={pnl.months.map((m) => m.netIncome)} label="Profit by month" first={pnl.months[0]?.label ?? ""} last={pnl.months[pnl.months.length - 1]?.label ?? ""} />
              </div>
              <table className="fd-table">
                <thead><tr><th>Month</th><th className="fd-num">Sales</th><th className="fd-num">Job costs</th><th className="fd-num">Overhead</th><th className="fd-num">Profit</th></tr></thead>
                <tbody>
                  {pnl.months.map((m) => (
                    <tr key={m.label}><td>{m.label}</td><td className="fd-num">{usd(m.income)}</td><td className="fd-num">{usd(m.cogs)}</td><td className="fd-num">{usd(m.overhead)}</td><td className="fd-num">{usd(m.netIncome)}</td></tr>
                  ))}
                </tbody>
              </table>
            </details>
            <details className="app-details">
              <summary><span>Where overhead goes</span><span>{usd(pnl.monthlyOverhead)} a month</span></summary>
              <ul className="app-list">
                <li><b>Owner pay</b>{usd(pnl.monthlyOwnerPayInOverhead)} a month</li>
                <li><b>Payroll</b>{usd(pnl.monthlyPayroll)} a month</li>
                {(v.pnl?.accounts ?? []).filter((a) => a.group === "Expenses").slice(0, 25).map((a) => (
                  <li key={`${a.id}-${a.name}`}><b>{a.name}</b>{usd(a.monthly)} a month</li>
                ))}
              </ul>
            </details>
          </>
        )}
      </section>

      <section className="app-card">
        <h2>What do we owe?</h2>
        <p className="fd-answer">{usd(v.liabilities.total)}</p>
        <p className="app-muted">Everything QuickBooks lists as owed, sorted by what it is. Tap one to see its accounts.</p>
        {v.liabilities.groups.length === 0 && <p className="app-muted">Nothing has been read from QuickBooks yet.</p>}
        {v.liabilities.groups.map((g) => (
          <details className="app-details" key={g.group}>
            <summary><span>{g.label}</span><span>{usd(g.total)}</span></summary>
            <ul className="app-list">
              <li><small>{g.meaning}</small></li>
              {g.accounts.map((a) => (
                <li key={a.qboId}><b>{a.name}</b>{usd(a.balance, true)}</li>
              ))}
            </ul>
          </details>
        ))}
      </section>

      {v.gaps.length > 0 && (
        <section className="app-card">
          <h2>To make these numbers exact</h2>
          <ul className="fd-checks">{v.gaps.map((g) => <li key={g} className="fd-todo">{g}</li>)}</ul>
          <div className="app-btns">
            <Link className="app-btn app-btn-quiet" href="/admin/finance/settings">Open Setup</Link>
          </div>
        </section>
      )}

      <p className="fd-foot">
        <a className="fd-link" href="/api/admin/finance/export?report=position">Download the book report including undeposited funds</a>
      </p>
    </main>
  );
}
