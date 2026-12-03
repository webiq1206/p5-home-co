/**
 * Where we stand (owner, 3 December 2026).
 *
 * One page that answers the owners' questions in words first and figures
 * second: how much money there is, how much of it is spoken for, what is free
 * to run the business, and whether every job can reach its next payment.
 * Every figure opens to the QuickBooks accounts or jobs it was added up from.
 */

import Link from "next/link";

import { checkDatabase } from "../../../lib/db.ts";
import { loadCompany, type CompanyView } from "../../../lib/finance/dashboard.ts";
import { ensureProjectsRegistered } from "../../../lib/finance/project-registry.ts";
import { backfillLines } from "../../../lib/finance/qbo/lines.ts";
import { loadFinanceSettings } from "../../../lib/finance/settings.ts";
import { syncNow } from "../actions.ts";
import { Bars, day, HealthBadge, pct, Stat, usd, when } from "../dash-ui.tsx";

export const dynamic = "force-dynamic";

function nextPayment(v: CompanyView): { label: string; amount: number; date: string | null } | null {
  const upcoming = v.outlook.inflows
    .filter((i) => i.amount > 0)
    .sort((a, b) => (a.date ?? "9999").localeCompare(b.date ?? "9999"));
  const first = upcoming[0];
  return first ? { label: first.label, amount: first.amount, date: first.date } : null;
}

function answers(v: CompanyView): { q: string; a: string }[] {
  const p = v.position;
  const spoken = p.totalCash - p.availableToOperate;
  const active = v.projects.filter((x) => x.result.revisedContract > 0);
  const losing = active.filter((x) => x.result.projectedGrossProfit < 0);
  const underFloor = active.filter((x) => x.result.projectedNetPct !== null && x.result.projectedNetPct < 15 && x.result.projectedGrossProfit >= 0);
  const over = active.filter((x) => x.result.revisedBudget > 0 && x.result.budgetVariance < 0);
  const overBy = over.reduce((a, x) => a - x.result.budgetVariance, 0);
  const short = v.projects.filter((x) => x.coverage.short && x.result.remainingCost + x.result.unpaidCost > 0);
  const gross = active.reduce((a, x) => a + x.result.projectedGrossProfit, 0);
  const net = active.reduce((a, x) => a + x.result.projectedNetProfit, 0);
  const next = nextPayment(v);
  const worst = v.projects
    .flatMap((x) => x.lines.filter((l) => l.variance !== null && l.variance < 0).map((l) => ({ job: x.head.name, title: l.title, by: -(l.variance as number) })))
    .sort((a, b) => b.by - a.by)
    .slice(0, 3);

  const pay = p.monthlyBurn > 0 || v.monthlyOwnerPay > 0
    ? p.canPayOwners
      ? `Yes. ${usd(p.availableToOperate)} is free and owner pay is ${usd(v.monthlyOwnerPay)} a month${p.runwayMonths !== null ? `; that covers ${p.runwayMonths} months of overhead and owner pay` : ""}.`
      : `Not from free cash. ${usd(p.availableToOperate)} is free against ${usd(v.monthlyOwnerPay)} a month of owner pay.`
    : "Owner pay and overhead are not set up yet, so this cannot be answered.";

  let health = "Healthy: cash is free, every job is on track and the next 13 weeks stay above zero.";
  if (p.availableToOperate < 0 || losing.length || v.outlook.lowest.closing < 0) {
    health = "Needs action: " + [
      p.availableToOperate < 0 ? "more cash is spoken for than is in the bank" : null,
      losing.length ? `${losing.length} job${losing.length === 1 ? " is" : "s are"} projected to lose money` : null,
      v.outlook.lowest.closing < 0 ? `the forecast goes below zero the week of ${day(v.outlook.lowest.weekStart)}` : null,
    ].filter(Boolean).join("; ") + ".";
  } else if (underFloor.length || over.length || short.length || (p.runwayMonths !== null && p.runwayMonths < 3)) {
    health = "Watch: " + [
      underFloor.length ? `${underFloor.length} job${underFloor.length === 1 ? "" : "s"} under the 15% net floor` : null,
      over.length ? `${over.length} over budget` : null,
      short.length ? `${short.length} short of the next payment` : null,
      p.runwayMonths !== null && p.runwayMonths < 3 ? `${p.runwayMonths} months of runway` : null,
    ].filter(Boolean).join("; ") + ".";
  }

  return [
    { q: "How much money do we actually have?", a: `${usd(p.totalCash)} across the bank accounts and undeposited funds.` },
    { q: "How much is already committed?", a: `${usd(spoken)}: ${usd(p.heldForCustomers)} held for customers' unfinished work, ${usd(p.billsOwed + p.cardsOwed + p.payrollAndTaxesOwed)} already owed, ${usd(p.taxSetAside + p.reserves)} set aside for tax and reserves.` },
    { q: "How much is available to operate the business?", a: `${usd(p.availableToOperate)}.` },
    { q: "Can we afford to pay ourselves?", a: pay },
    {
      q: "Can we cover upcoming project expenses?",
      a: !v.projects.length ? "No open projects to measure."
        : !short.length ? "Yes. Every open job reaches its next customer payment on its own cash."
          : `${short.length} job${short.length === 1 ? " is" : "s are"} short of the next payment by ${usd(p.jobShortfalls)} in all. ${p.canCoverJobShortfalls ? "Company cash covers it." : "Company cash does not cover it."}`,
    },
    { q: "When is the next payment coming in?", a: next ? `${usd(next.amount)} on ${day(next.date)}: ${next.label}.` : "Nothing is invoiced or scheduled." },
    {
      q: "Are we making money on every project?",
      a: !active.length ? "No projects with a contract yet."
        : !losing.length && !underFloor.length ? `Yes. All ${active.length} open job${active.length === 1 ? "" : "s"} are projected above the 15% net floor.`
          : `No. ${losing.length} projected to lose money, ${underFloor.length} under the 15% net floor, of ${active.length} open.`,
    },
    { q: "Where are we losing money?", a: worst.length ? worst.map((w) => `${w.job}, ${w.title}: ${usd(w.by)} over`).join("; ") + "." : "No budget line is projected over its budget." },
    { q: "Are we within budget?", a: !over.length ? "Yes, on every job with a budget." : `${over.length} job${over.length === 1 ? " is" : "s are"} projected over budget by ${usd(overBy)} in all.` },
    { q: "What will our actual profit likely be at completion?", a: active.length ? `${usd(gross)} gross and ${usd(net)} net across the ${active.length} open job${active.length === 1 ? "" : "s"}.` : "No projects with a contract yet." },
    { q: "How healthy is P5 overall?", a: health },
  ];
}

export default async function PositionPage() {
  const db = await checkDatabase();
  if (!db.ok) {
    return (
      <main className="admin-main app-stack">
        <h1 className="app-title">Where we stand</h1>
        <div className="app-banner app-banner-bad">Database unavailable. {db.detail}</div>
      </main>
    );
  }
  // Both only ever add, and both skip themselves when there is nothing to do.
  await backfillLines().catch(() => 0);
  await ensureProjectsRegistered(5 * 60_000);
  const settings = await loadFinanceSettings();
  const v = await loadCompany(settings);
  const p = v.position;
  const pnl = v.pnl?.summary ?? null;

  return (
    <main className="admin-main app-stack">
      <div>
        <h1 className="app-title">Where we stand</h1>
        <p className="app-lede">
          Cash, what it is committed to, and what is free. Read from QuickBooks; nothing is entered twice.
        </p>
      </div>

      <section className="app-card">
        <div className="app-row">
          <h2>QuickBooks</h2>
          {v.lastSync.status === "succeeded"
            ? <span className="app-badge app-badge-good">In sync</span>
            : <span className="app-badge app-badge-bad">{v.lastSync.status ? "Last sync failed" : "Not synced yet"}</span>}
        </div>
        <p>Last full sync {when(v.lastSync.at)}. Changes made in QuickBooks arrive within moments by webhook; balances as of {when(v.cash.asOf)}.</p>
        <div className="app-btns">
          <form action={syncNow}><button className="app-btn app-btn-quiet" type="submit">Sync now</button></form>
          <a className="app-btn app-btn-quiet" href="/api/admin/finance/export?report=position">Download this page (CSV)</a>
        </div>
      </section>

      {v.gaps.length > 0 && (
        <section className="app-banner app-banner-info" role="status">
          <div>
            <b>What these figures cannot yet be trusted on</b>
            <ul>{v.gaps.map((g) => <li key={g}>{g}</li>)}</ul>
          </div>
        </section>
      )}

      <section className="app-card" data-keep>
        <h2>Available to operate</h2>
        <p className={`fd-hero${p.availableToOperate < 0 ? " fd-hero-bad" : ""}`}>{usd(p.availableToOperate)}</p>
        <p className="app-muted">Cash in the bank, less everything already spoken for.</p>
        <ul className="fd-fall">
          <li><span>Cash on hand<small>Operating {usd(v.cash.operating)}, tax reserve account {usd(v.cash.taxReserve)}, operating reserve account {usd(v.cash.operatingReserve)}, undeposited {usd(v.cash.undeposited)}</small></span><b>{usd(p.totalCash)}</b></li>
          <li><span>Held for customers<small>Paid for work not done yet. {p.heldBasis === "projects" ? `Worked out job by job (the books carry ${usd(p.heldOnBooks)} as deposits).` : `From the deposit accounts on the books (job by job comes to ${usd(p.heldFromProjects)}).`}</small></span><b>-{usd(p.heldForCustomers)}</b></li>
          <li><span>Bills we owe<small>Open vendor and subcontractor bills</small></span><b>-{usd(p.billsOwed)}</b></li>
          <li><span>Credit cards<small>Owed on company cards today</small></span><b>-{usd(p.cardsOwed)}</b></li>
          <li><span>Payroll and taxes owed<small>Recorded as payable in QuickBooks</small></span><b>-{usd(p.payrollAndTaxesOwed)}</b></li>
          <li><span>Set aside for income tax<small>{Math.round(settings.taxReserve.rate * 100)}% of {usd(v.ytdNetIncome)} net income this year{v.taxBasis === "report" ? "" : " (cash approximation)"}</small></span><b>-{usd(p.taxSetAside)}</b></li>
          <li><span>Operating reserve<small>The minimum the owners keep untouched</small></span><b>-{usd(p.reserves)}</b></li>
          <li className="fd-fall-total"><span>Available to operate</span><b>{usd(p.availableToOperate)}</b></li>
        </ul>
        <div className="fd-grid">
          <Stat label="Runway" value={p.runwayMonths === null ? "Not known" : `${p.runwayMonths} months`} note={`At ${usd(p.monthlyBurn)} a month of overhead and owner pay`} tone={p.runwayMonths !== null && p.runwayMonths < 3 ? "bad" : undefined} />
          <Stat label="Customers owe us" value={usd(v.openInvoices)} note={v.overdueInvoices > 0 ? `${usd(v.overdueInvoices)} overdue` : "None overdue"} tone={v.overdueInvoices > 0 ? "bad" : undefined} />
          <Stat label="We owe vendors" value={usd(v.openBills)} note={v.overdueBills > 0 ? `${usd(v.overdueBills)} overdue` : "None overdue"} tone={v.overdueBills > 0 ? "bad" : undefined} />
          <Stat label="Tax reserve" value={usd(v.cash.taxReserve)} note={`${usd(v.taxReserveRequired)} needed`} tone={v.cash.taxReserve < v.taxReserveRequired ? "bad" : "good"} />
        </div>
      </section>

      <section className="app-card" data-keep>
        <h2>The short answers</h2>
        <ul className="fd-answers">
          {answers(v).map((x) => <li key={x.q}><span>{x.q}</span><b>{x.a}</b></li>)}
        </ul>
      </section>

      <section className="app-card">
        <h2>What the liabilities are</h2>
        <p>{usd(v.liabilities.total)} in all on the balance sheet. Each group says what it is; open one for its QuickBooks accounts.</p>
        {v.liabilities.groups.length === 0 && <p className="app-muted">No liability balances have been read from QuickBooks yet.</p>}
        {v.liabilities.groups.map((g) => (
          <details className="app-details" key={g.group}>
            <summary><span>{g.label}</span><span>{usd(g.total)}</span></summary>
            <ul className="app-list">
              <li><small>{g.meaning}</small></li>
              {g.accounts.map((a) => (
                <li key={a.qboId}><b>{a.name}</b><small>{a.accountType}{a.subType ? `, ${a.subType}` : ""}</small>{usd(a.balance, true)}</li>
              ))}
            </ul>
          </details>
        ))}
      </section>

      <section className="app-card">
        <h2>Money on the jobs</h2>
        <div className="fd-grid">
          <Stat label="Held for customers" value={usd(p.heldFromProjects)} note="Collected ahead of work done" />
          <Stat label="Project cost to come" value={usd(p.projectCostToCome)} note="Unpaid bills plus work remaining" />
          <Stat label="Customers still to pay" value={usd(p.projectCollectionsToCome)} note="Contract value not yet received" />
          <Stat label="Short of next payment" value={usd(p.jobShortfalls)} note={p.jobShortfalls > 0 ? (p.canCoverJobShortfalls ? "Covered by company cash" : "Not covered") : "Every job covers itself"} tone={p.jobShortfalls > 0 ? "bad" : "good"} />
        </div>
        {v.projects.length === 0 ? (
          <p className="app-muted">No open projects yet. They are created from QuickBooks projects on the next sync.</p>
        ) : (
          <table className="fd-table">
            <thead>
              <tr>
                <th>Project</th><th className="fd-num">Contract</th><th className="fd-num">Complete</th>
                <th className="fd-num">Cost at completion</th><th className="fd-num">Budget</th>
                <th className="fd-num">Gross</th><th className="fd-num">Net</th>
                <th className="fd-num">Held for the job</th><th className="fd-num">Cash to next payment</th><th>Health</th>
              </tr>
            </thead>
            <tbody>
              {v.projects.map((x) => (
                <tr key={x.head.id}>
                  <td><Link href={`/admin/finance/projects/${x.head.id}`}><b>{x.head.name}</b></Link><br /><small>{x.head.p5Id}, {x.head.status}</small></td>
                  <td className="fd-num">{usd(x.result.revisedContract)}</td>
                  <td className="fd-num">{Math.round(x.result.percentComplete * 100)}%</td>
                  <td className="fd-num">{usd(x.result.estimateAtCompletion)}</td>
                  <td className="fd-num">{x.result.revisedBudget ? usd(x.result.revisedBudget) : "Not set"}</td>
                  <td className="fd-num">{pct(x.result.projectedGrossPct)}</td>
                  <td className="fd-num">{pct(x.result.projectedNetPct)}</td>
                  <td className="fd-num">{usd(x.result.customerMoneyHeld)}</td>
                  <td className="fd-num">{usd(x.coverage.surplus)}</td>
                  <td><HealthBadge health={x.health} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      <section className="app-card">
        <h2>Cash over the next 13 weeks</h2>
        <div className="fd-grid">
          <Stat label="In 30 days" value={usd(v.outlook.at30)} tone={v.outlook.at30 < 0 ? "bad" : undefined} />
          <Stat label="In 60 days" value={usd(v.outlook.at60)} tone={v.outlook.at60 < 0 ? "bad" : undefined} />
          <Stat label="In 90 days" value={usd(v.outlook.at90)} tone={v.outlook.at90 < 0 ? "bad" : undefined} />
          <Stat label="Lowest point" value={usd(v.outlook.lowest.closing)} note={`Week of ${day(v.outlook.lowest.weekStart)}`} tone={v.outlook.lowest.closing < 0 ? "bad" : undefined} />
        </div>
        <Bars values={v.outlook.weeks.map((w) => w.closing)} label="Projected cash at the end of each of the next 13 weeks" first={`Week of ${day(v.outlook.weeks[0]?.weekStart)}`} last={`Week of ${day(v.outlook.weeks[12]?.weekStart)}`} />
        {v.outlook.assumptions.length > 0 && (
          <ul className="app-list">{v.outlook.assumptions.map((a) => <li key={a}><small>{a}</small></li>)}</ul>
        )}
        <details className="app-details">
          <summary><span>Week by week</span></summary>
          <table className="fd-table">
            <thead><tr><th>Week of</th><th className="fd-num">In</th><th className="fd-num">Out</th><th className="fd-num">Cash at week end</th></tr></thead>
            <tbody>
              {v.outlook.weeks.map((w) => (
                <tr key={w.weekStart}><td>{day(w.weekStart)}</td><td className="fd-num">{usd(w.inflow)}</td><td className="fd-num">{usd(w.outflow)}</td><td className="fd-num">{usd(w.closing)}</td></tr>
              ))}
            </tbody>
          </table>
        </details>
        <details className="app-details">
          <summary><span>Money expected in ({v.outlook.inflows.length})</span></summary>
          <ul className="app-list">
            {[...v.outlook.inflows].sort((a, b) => (a.date ?? "").localeCompare(b.date ?? "")).map((i, k) => (
              <li key={k}><b>{usd(i.amount)} on {day(i.date)}</b>{i.label}<small>{i.source}</small></li>
            ))}
          </ul>
        </details>
      </section>

      <section className="app-card">
        <h2>Profit</h2>
        {!pnl ? (
          <p className="app-muted">The profit and loss report is read from QuickBooks on the next sync. Tap Sync now above.</p>
        ) : (
          <>
            <p>The last {pnl.trailing.months} full months, accrual basis, as QuickBooks reports it (read {when(v.pnl?.syncedAt)}).</p>
            <div className="fd-grid">
              <Stat label="Revenue" value={usd(pnl.trailing.income)} />
              <Stat label="Gross profit" value={usd(pnl.trailing.grossProfit)} note={`${pct(pnl.trailing.grossPct)} of revenue`} />
              <Stat label="Overhead" value={usd(pnl.trailing.overhead)} note={`${usd(pnl.monthlyOverhead)} a month, ${pnl.overheadRate === null ? "rate not known" : `${(pnl.overheadRate * 100).toFixed(1)}% of revenue`}`} />
              <Stat label="Net profit" value={usd(pnl.trailing.netIncome)} note={`${pct(pnl.trailing.netPct)} of revenue`} tone={pnl.trailing.netIncome < 0 ? "bad" : "good"} />
              <Stat label="Owner pay in overhead" value={usd(pnl.monthlyOwnerPayInOverhead)} note="A month, from the owner pay accounts" />
              <Stat label="Payroll" value={usd(pnl.monthlyPayroll)} note="A month, from the payroll accounts" />
              <Stat label="Owner pay on record" value={usd(v.monthlyOwnerPay)} note={`${usd(v.ownerWeeklyPay)} a week (Company, Owners)`} />
              <Stat label={pnl.thisMonth ? `${pnl.thisMonth.label} so far` : "This month"} value={usd(pnl.thisMonth?.netIncome ?? 0)} note={pnl.thisMonth ? `${usd(pnl.thisMonth.income)} revenue` : undefined} />
            </div>
            <Bars values={pnl.months.map((m) => m.netIncome)} label="Net profit by month" first={pnl.months[0]?.label ?? ""} last={pnl.months[pnl.months.length - 1]?.label ?? ""} />
            <details className="app-details">
              <summary><span>Month by month</span></summary>
              <table className="fd-table">
                <thead><tr><th>Month</th><th className="fd-num">Revenue</th><th className="fd-num">Direct cost</th><th className="fd-num">Gross profit</th><th className="fd-num">Overhead</th><th className="fd-num">Net profit</th></tr></thead>
                <tbody>
                  {pnl.months.map((m) => (
                    <tr key={m.label}><td>{m.label}</td><td className="fd-num">{usd(m.income)}</td><td className="fd-num">{usd(m.cogs)}</td><td className="fd-num">{usd(m.grossProfit)}</td><td className="fd-num">{usd(m.overhead)}</td><td className="fd-num">{usd(m.netIncome)}</td></tr>
                  ))}
                </tbody>
              </table>
            </details>
            <details className="app-details">
              <summary><span>Where overhead goes</span></summary>
              <ul className="app-list">
                {(v.pnl?.accounts ?? []).filter((a) => a.group === "Expenses").slice(0, 25).map((a) => (
                  <li key={`${a.id}-${a.name}`}><b>{a.name}</b>{usd(a.monthly)} a month<small>{usd(a.total)} over the period</small></li>
                ))}
              </ul>
            </details>
          </>
        )}
      </section>
    </main>
  );
}
