import { budgetIssue, projectSourceIssue } from "../../project-review.ts";
import { requireFinanceViewer } from "../../../page-access.ts";
/**
 * One project, from the contract down to the single QuickBooks line.
 *
 * Contract and change orders, budget and actuals, the payment schedule and
 * whether the job's own cash reaches the next payment, then every cost book
 * division and line with what was charged, budgeted, spent, committed and is
 * projected. Each cost links to its QuickBooks transaction.
 */

import {MarginPair} from "../../margins/MarginPair.tsx";
import {priceCheck,sourceInfo} from "../../margins/evidence.ts";
import {LiveBooks} from "../LiveBooks.tsx";
import JobBooks from "../JobBooks.tsx";
import Link from "next/link";
import { notFound } from "next/navigation";

import { checkDatabase, query } from "../../../../lib/db.ts";
import { loadProject, qboLink, type BudgetLineView, type CostRow } from "../../../../lib/finance/dashboard.ts";
import { tradeReview, tradeText } from "../../../../lib/finance/trade-plan.ts";
import { rateFor, officeRoles } from "../../../../lib/finance/office-budget.ts";
import { loadFinanceSettings } from "../../../../lib/finance/settings.ts";
import { DIVISIONS, divisionName } from "../../../../lib/scopes/divisions.ts";
import { day, FlagBadge, HealthBadge, Meter, pct, Stat, usd } from "../../dash-ui.tsx";
import {
  correctJobTitle, saveTradeDraft, saveOfficePlan, saveLabor, addBudgetLine, assignCost, removeMilestone, saveBudgetLine, saveChangeOrder, saveMilestone, saveProjectBasics,
} from "../actions.ts";

export const dynamic = "force-dynamic";

const STATUSES = ["Draft", "Proposal", "Contract Pending", "Deposit Pending", "Ready to Start", "Active", "On Hold",
  "Substantial Completion", "Closeout", "Warranty", "Closed", "Cancelled"];
const BRANDS = ["P5 Corporate / Shared", "Boise Construction Co", "Boise Remodeling Co", "Boise ADU Co", "Boise Handyman Co", "Boise Cabinet Co"];

function Field({ label, name, value, type = "text", wide, hint }: {
  label: string; name: string; value?: string | number | null; type?: string; wide?: boolean; hint?: string;
}) {
  return (
    <label className={`app-label${wide ? " fd-wide" : ""}`}>
      {label}
      <input className="app-input" name={name} type={type} defaultValue={value ?? ""} inputMode={type === "text" && /cost|amount|price|budget|contract|labor|expenses|etc|pct/i.test(name) ? "decimal" : undefined} />
      {hint ? <small className="app-muted">{hint}</small> : null}
    </label>
  );
}

function CostList({ costs }: { costs: CostRow[] }) {
  return (
    <ul className="app-list">
      {costs.map((c) => {
        const link = qboLink(c.txnType, c.qboId);
        const what = c.txnType === "PurchaseOrder" ? "Purchase order" : c.txnType === "TimeActivity" ? "Time" : c.txnType === "Purchase" ? "Expense" : c.txnType === "VendorCredit" ? "Vendor credit" : c.txnType === "JournalEntry" ? "Journal entry" : "Bill";
        return (
          <li key={c.key}>
            <b>{usd(c.amount, true)} {c.vendor ?? ""}</b>
            {what}{c.docNumber ? ` ${c.docNumber}` : ""}, {day(c.date)}
            {c.committed ? ", ordered, not billed yet" : c.unpaid ? `, ${usd(c.unpaid, true)} unpaid` : ", paid"}
            <small>{[c.description, c.itemName].filter(Boolean).join(", ") || c.accountName || "No description"}</small>
            {link ? <a className="fd-link" href={link} target="_blank" rel="noreferrer">Open in QuickBooks</a> : null}
          </li>
        );
      })}
    </ul>
  );
}

type Search = { q?: string; show?: string; sort?: string; tab?: string };

function visible(lines: BudgetLineView[], s: Search): BudgetLineView[] {
  const q = (s.q ?? "").trim().toLowerCase();
  let out = lines.filter((l) => {
    if (q && ![l.title, l.scope, l.costCode, l.vendorName].some((t) => (t ?? "").toLowerCase().includes(q))) return false;
    if (s.show === "over") return l.flags.includes("over budget");
    if (s.show === "risk") return l.flags.includes("at risk") || l.flags.includes("over budget");
    if (s.show === "open") return !l.flags.includes("complete");
    if (s.show === "done") return l.flags.includes("complete");
    if (s.show === "internal") return l.internal;
    return true;
  });
  if (s.sort === "variance") out = [...out].sort((a, b) => (a.variance ?? 0) - (b.variance ?? 0));
  if (s.sort === "cost") out = [...out].sort((a, b) => b.projected - a.projected);
  if (s.sort === "profit") out = [...out].sort((a, b) => a.projectedProfit - b.projectedProfit);
  if (s.sort === "start") out = [...out].sort((a, b) => (a.startsOn ?? "9999").localeCompare(b.startsOn ?? "9999"));
  return out;
}

export default async function ProjectPage({ params, searchParams }: {
  params: Promise<{ id: string }>; searchParams: Promise<Search>;
}) {
  const viewer = await requireFinanceViewer();
  const { id } = await params;
  const search = await searchParams;
  const db = await checkDatabase();
  if (!db.ok) {
    return <main className="admin-main app-stack fd-page"><div className="app-banner app-banner-bad">Database unavailable. {db.detail}</div></main>;
  }
  const settings = await loadFinanceSettings();
  const v = Number.isInteger(Number(id)) ? await loadProject(Number(id), settings) : null;
  if (!v) notFound();
  const vendors = await query<{ qbo_id: string; display_name: string }>(
    `SELECT qbo_id, display_name FROM qbo_vendor WHERE active ORDER BY display_name`,
  );
  const r = v.result;
  const h = v.head;
  const pid = h.id;
  const t=v.target;
  const officeRate=rateFor(h.office);
  const officeMonth=new Intl.DateTimeFormat("en-CA",{timeZone:"America/Boise",year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date()).slice(0,7);
  const monthly=h.office?.monthPlan?.month===officeMonth?h.office.monthPlan:null;
  const review=h.tradeDraft?tradeReview(h.tradeDraft):null;
  const filtered = Boolean(search.q || search.show || search.sort);
  const shown = visible(v.lines, search);
  const shownIds = new Set(shown.map((l) => l.id));
  const lineOptions = v.lines.map((l) => ({ id: l.id, label: `${l.division} ${l.title}`.slice(0, 80) }));

  const tab = ["lines", "payments", "costs", "setup"].includes(search.tab ?? "") ? (search.tab as string) : "summary";
  const here = `/admin/finance/projects/${pid}`;
  const linkInfo=(await sourceInfo().catch(()=>[])).find(row=>Number(row.id)===pid);
  const tabs = [
    { id: "summary", label: "Summary", href: here },
    { id: "lines", label: "Line items", href: `${here}?tab=lines` },
    { id: "payments", label: "Payments", href: `${here}?tab=payments` },
    { id: "costs", label: "Costs", href: `${here}?tab=costs` },
    { id: "setup", label: "Setup", href: `${here}?tab=setup` },
  ];
  const hasBudget = !budgetIssue(v);
  const marginReady = hasBudget && !projectSourceIssue(v) && r.projectedNetPct!==null && !!v.allocation;
  const overBudget = hasBudget && r.budgetVariance < 0;
  const paidCount = v.milestones.filter((m) => m.invoiceStatus === "paid").length;
  const provisional = v.costs.filter(c => c.match.how === "QuickBooks division (review)");
  const unassignedTotal = v.unassigned.reduce((a, c) => a + c.paid + c.unpaid + c.committed, 0);

  return (
    <main className="admin-main app-stack fd-page">
      <div>
        <Link className="fd-link" href="/admin/finance/projects">All jobs</Link>
        <div className="app-row">
          <h1 className="app-title">{h.name}</h1>
          <HealthBadge health={v.health} />
        </div>
        <p className="app-lede">{h.division}, {h.status}</p>
      </div>

      <LiveBooks budgets/>
      <nav className="fd-tabs jb-tabs" aria-label="Sections of this job">
        {tabs.map((t) => (
          <Link key={t.id} href={t.href} className={t.id === tab ? "fd-tab fd-tab-on" : "fd-tab"} aria-current={t.id === tab ? "page" : undefined}>{t.label}</Link>
        ))}
      </nav>

      {(tab==="setup"||tab==="costs"||tab==="payments")&&<section className="app-card" data-keep>
        <h2>Current forecast</h2>
        <div className="fd-grid fd-grid-3">
          <Stat label="Client price" value={usd(r.revisedContract || null, true)} note="Includes approved changes"/>
          <Stat label="Cost budget" value={usd(r.revisedBudget || null, true)} note={v.liveCost?"QuickBooks":"Before remaining cost adjustments"}/>
          <Stat label="Expected final cost" value={hasBudget ? usd(r.estimateAtCompletion, true) : "Needs review"}
            note={v.liveCost?"QuickBooks with recorded costs":r.hasBudgetLines?"P5 cost lines":h.etc!==null?"Manual estimate of remaining work":"Based on the job budget"}/>
        </div>
        {(projectSourceIssue(v)||budgetIssue(v))&&<p role="status">{projectSourceIssue(v)||budgetIssue(v)}</p>}
      </section>}
      {(tab==="summary"||tab==="costs")&&<section className="app-card" data-keep><MarginPair project={v} issue={priceCheck(linkInfo)}/></section>}
      {t && (tab==="lines"||tab==="summary"||tab==="costs") && <section className="app-card" id="target" data-keep>
        <h2>Internal target · {t.pct}% after office costs</h2>
        {t.price===null?<p>{t.basis}. Set a fixed scope and price before applying a dollar limit. Deposits and spending caps stay out of profit.</p>:<>
          <p className="app-muted">{t.basis} · {usd(t.price,true)}. This spending limit leaves client pricing and the approved budget intact.</p>
          <div className="fd-grid fd-grid-3">
            <Stat label="Target profit" value={usd(t.profit,true)}/>
            <Stat label="Total cost limit" value={usd(t.limit,true)}/>
            <Stat label={t.draft?"Draft office recovery":"Internal office labor"} value={usd(t.office,true)} note="Payroll and overhead included once"/>
            <Stat label="Limit for all other work" value={usd(t.other,true)} note={t.fixed?usd(t.fixed,true)+" in fixed costs also reserved":"Includes field labor at its own cost"}/>
            <Stat label="Posted and committed" value={usd(t.booked,true)}/>
            <Stat label={t.variance===null?"Room after known costs":"Room after forecast"} value={usd(t.variance??t.remaining,true)} tone={t.excess?"bad":undefined}/>
          </div>
          {t.conflict&&<p>Check the difference between the signed contract and the worksheet before using this target.</p>}
          {t.forecast!==null && marginReady?<p>All-in forecast {usd(t.forecast,true)}. {t.excess?usd(t.excess,true)+" in cost savings needed.":"Forecast meets target."} Room against the current budget including office costs {usd(t.baseRoom,true)}.</p>:
            <p>Planning only. {t.missing!=null?t.missing+" unpriced trade lines. ":""}The larger of worksheet costs and booked costs ({usd(t.used,true)}) is counted once. Check for separate charges before committing funds. Remaining room is an upper bound.</p>}
        </>}
        {h.office?.locked&&<p><strong>Office labor is already included.</strong> {usd(h.office.locked.total,true)} total at {usd(officeRate,true)} per hour. No additional overhead.</p>}
        <Link className="fd-link" href={here+"?tab=costs#office"}>Review hours and trade costs</Link> · <Link className="fd-link" href="/admin/finance/projects#office-coverage">Shared office costs</Link>
      </section>}
      {tab === "lines" && <JobBooks view={v} filter={search.show}/>}
      {tab === "summary" && (
        <>
          {v.warnings.length > 0 ? (
            <div className={`app-banner ${v.warnings.some((w) => w.level === "bad") ? "app-banner-bad" : "app-banner-info"}`} role="status">
              <ul className="fd-plain">{v.warnings.map((w) => <li key={w.text}>{w.text}</li>)}</ul>
            </div>
          ) : marginReady ? (
            <div className="app-banner app-banner-good" role="status">This job is on track: on budget, above its profit target and able to reach its next payment.</div>
          ) : null}

          <Link className="app-btn app-btn-quiet" href={here+"?tab=lines"}>QuickBooks line items and collections</Link>
          {marginReady?<section className="app-card" data-keep>
            <h2>Projected profit</h2>
            <p className={`fd-hero${r.projectedNetProfit < 0 || (r.projectedNetPct !== null && r.projectedNetPct < 15) ? " fd-hero-bad" : ""}`}>{usd(r.projectedNetProfit,true)}</p>
            <p className="app-muted">
              Expected after office payroll and overhead, {r.projectedNetPct?.toFixed(2)}% of the price.
              {r.targetNetPct === null ? " The floor is 15%." : ` The internal target is ${pct(r.targetNetPct)}. The floor is 15%.`}
            </p>
            <ul className="fd-fall">
              <li><span>Price to the customer<small>{r.approvedChanges ? `Includes ${usd(r.approvedChanges)} of approved changes` : "The contract"}</small></span><b>{usd(r.revisedContract)}</b></li>
              <li><span>Other job costs<small>Includes field work at its own cost. Excludes the {usd(v.allocation?.credit??0,true)} office allowance inside the budget.</small></span><b>-{usd(r.estimateAtCompletion-(v.allocation?.credit??0),true)}</b></li>
              <li><span>Before office payroll and overhead<small>Available for P5 office costs and profit</small></span><b>{usd(r.projectedGrossProfit+(v.allocation?.credit??0),true)}</b></li>
              <li><span>Internal office labor<small>{v.allocation?.hours} hours × ${officeRate}. Payroll and overhead included once.</small></span><b>-{usd(v.allocation?.total??0,true)}</b></li>
              {!!h.otherCostAmount && <li><span>Other fixed costs</span><b>-{usd(h.otherCostAmount,true)}</b></li>}
              <li className="fd-fall-total"><span>Forecast job profit</span><b>{usd(r.projectedNetProfit, true)}</b></li>
            </ul>
            {v.plan && <div className="fd-grid fd-grid-3">
              <Stat label="Budgeted gross profit" value={usd(v.plan.gross, true)} note={v.plan.grossPct.toFixed(2)+"%"}/>
              <Stat label="Budgeted net profit" value={usd(v.plan.net, true)} note={v.plan.netPct.toFixed(2)+"%"}/>
              <Stat label="Cost budget" value={usd(r.revisedBudget, true)} note="Before forecast adjustments"/>
            </div>}
            <p className="app-muted">This estimate includes payroll and overhead once. Check actual hours and operating costs separately. Total modeled cost {usd(r.estimateAtCompletion+r.companyCost,true)}. {h.office?.basis}</p>
            {v.lines.length > 0 && v.unassigned.length > 0 && <p>Forecast includes {usd(unassignedTotal, true)} on top of line estimates. Review unmatched costs.</p>}
          </section>:<section data-keep className="app-card">
            <h2>Job financials</h2>
            <p>Job margin needs a price, a cost budget and a reviewed office plan. <Link href={here+"?tab=costs#office"}>Review internal hours</Link></p>
            <div className="fd-grid fd-grid-3"><Stat label="Contract" value={usd(r.revisedContract||null,true)}/><Stat label="Billed" value={usd(r.invoiced,true)}/><Stat label="Open balance" value={usd(r.outstanding,true)}/><Stat label="Recorded costs" value={usd(r.actualCost,true)}/><Stat label="Collected" value={usd(r.collected,true)}/><Stat label="Cost budget" value={usd(hasBudget?r.revisedBudget:null,true)}/></div>
          </section>}

          {hasBudget&&r.revisedContract>0&&<section className="app-card" data-keep>
            <h2>How far along is it?</h2>
            <p className="fd-answer">{Math.round(r.percentComplete * 100)}% done</p>
            <Meter value={r.actualCost} of={r.estimateAtCompletion} label={`${Math.round(r.percentComplete * 100)} percent done by cost`} tone={overBudget ? "bad" : "good"} />
            <p className="app-muted">{usd(r.actualCost)} spent of {usd(hasBudget?r.estimateAtCompletion:null)} expected{h.plannedCompletion ? `. Planned finish ${day(h.plannedCompletion)}.` : ". No finish date set."}</p>
            <p className="fd-sub">Paid by the customer</p>
            <Meter value={r.collected} of={r.revisedContract} label={`${usd(r.collected)} received of ${usd(r.revisedContract)}`} />
            <p className="app-muted">{usd(r.collected)} received of {usd(r.revisedContract)}{r.outstanding > 0 ? `. ${usd(r.outstanding)} is invoiced and unpaid.` : "."}</p>
          </section>}

          <section className="app-card" data-keep>
            <h2>Can it reach the next payment?</h2>
            <p className={`fd-answer${v.coverage.short ? " fd-hero-bad" : ""}`}>{!hasBudget?"Cost forecast incomplete":v.coverage.short ? `No: short by ${usd(-v.coverage.surplus)}` : `Yes: ${usd(v.coverage.surplus)} to spare`}</p>
            <p className="app-muted">
              {v.coverage.next ? `Next payment: ${usd(v.coverage.next.amount)}, expected ${day(v.coverage.next.expectedOn)}. ` : "No further payment is due. "}
              {v.coverage.short ? "Company cash carries the gap until the customer pays." : ""}
            </p>
            <details className="app-details">
              <summary><span>See how this is worked out</span></summary>
              <ul className="fd-fall fd-pad">
                <li><span>Cash on the job<small>Customer payments less costs already paid</small></span><b>{usd(v.coverage.jobCash)}</b></li>
                <li><span>Bills waiting to be paid</span><b>-{usd(v.coverage.billsOwed)}</b></li>
                <li><span>Work to do before the next payment<small>{v.coverage.basis === "entered" ? "As entered on the payment" : v.coverage.basis === "schedule" ? "Lines scheduled to start by then" : v.coverage.basis === "all remaining work" ? "All the work that is left" : "An estimate. Enter the real figure on the payment to make it exact."}</small></span><b>-{usd(v.coverage.workToReach)}</b></li>
                <li className="fd-fall-total"><span>{v.coverage.short ? "Short by" : "To spare"}</span><b>{usd(Math.abs(v.coverage.surplus))}</b></li>
              </ul>
            </details>
          </section>

          <section className="app-card">
            <details className="app-details">
              <summary><span>All the numbers</span></summary>
              <ul className="fd-fall fd-pad">
                <li><span>Original contract</span><b>{usd(r.originalContract, true)}</b></li>
                <li><span>Approved changes</span><b>{usd(r.approvedChanges, true)}</b></li>
                <li><span>Changes waiting for approval</span><b>{usd(r.pendingChanges, true)}</b></li>
                <li><span>Invoiced</span><b>{usd(r.invoiced, true)}</b></li>
                <li><span>Received</span><b>{usd(r.collected, true)}</b></li>
                <li><span>Still to invoice</span><b>{usd(r.remainingToBill, true)}</b></li>
                <li><span>Original budget</span><b>{usd(hasBudget?r.originalBudget:null, true)}</b></li>
                <li><span>Current budget</span><b>{usd(hasBudget?r.revisedBudget:null, true)}</b></li>
                <li><span>Spent so far<small>{usd(r.paidCost, true)} paid, {usd(r.unpaidCost, true)} billed and unpaid</small></span><b>{usd(r.actualCost, true)}</b></li>
                <li><span>Ordered, not billed yet</span><b>{usd(r.committed, true)}</b></li>
                <li><span>Remaining costs, including open orders</span><b>{usd(hasBudget?r.remainingCost:null, true)}</b></li>
                <li><span>Profit before office adjustment<small>{pct(hasBudget?r.projectedGrossPct:null)}{r.targetGrossPct === null ? "" : `, target ${pct(r.targetGrossPct)}`}</small></span><b>{usd(hasBudget?r.projectedGrossProfit:null, true)}</b></li>
                <li><span>Work done, at contract value</span><b>{usd(hasBudget?r.earned:null, true)}</b></li>
                <li><span>{r.overbilled > 0 ? "Paid for ahead of the work" : "Work done ahead of billing"}</span><b>{usd(!hasBudget?null:r.overbilled > 0 ? r.overbilled : r.underbilled, true)}</b></li>
                <li><span>P5 hours logged<small>{settings.internalLabor.costRatePerHour ? `Costed at ${usd(settings.internalLabor.costRatePerHour)} an hour` : "No hourly cost set on Setup, so they cost nothing here"}</small></span><b>{v.laborHours}</b></li>
              </ul>
            </details>
          </section>
        </>
      )}

      {tab === "payments" && (
        <>
          <section className="app-card" data-keep>
            <h2>Payments from the customer</h2>
            <p className="fd-answer">{usd(r.collected)} collected{r.revisedContract?" of "+usd(r.revisedContract):""}</p>
            <Meter value={r.collected} of={r.revisedContract} label={`${usd(r.collected)} received of ${usd(r.revisedContract)}`} />
            <p className="app-muted">
              {v.milestones.length === 0 ? "No payments planned or invoiced yet." : `${paidCount} of ${v.milestones.length} milestones paid in full.`} Invoices appear here by themselves from QuickBooks. Add the ones still to come so the forecast knows about them.
            </p>
            {v.milestones.map((m) => (
              <details className="app-details" key={m.id}>
                <summary>
                  <span>{m.name}<br /><small>{usd(m.amount)}{m.invoiceStatus === "paid" ? "" : m.invoiceStatus === "not invoiced" ? `, expected ${day(m.expectedOn)}` : `, due ${day(m.expectedOn)}`}</small></span>
                  <span className={`app-badge ${m.invoiceStatus === "paid" ? "app-badge-good" : m.invoiceStatus === "not invoiced" ? "" : "app-badge-wait"}`}>{m.invoiceStatus === "paid" ? "Paid" : m.invoiceStatus === "not invoiced" ? "To come" : "Invoiced"}</span>
                </summary>
                <ul className="app-list">
                  <li><b>{usd(m.received, true)} received</b>{usd(m.open, true)} still to come<small>{m.requirements ?? "Nothing written about what must be done first"}</small></li>
                  {m.expensesToReach !== null && <li><b>{usd(m.expensesToReach)} of costs to reach it</b><small>{m.projectedProfit === null ? "" : `Leaves ${usd(m.projectedProfit)} from this payment`}</small></li>}
                  {m.qboInvoiceId ? <li><a className="fd-link" href={qboLink("Invoice", m.qboInvoiceId) ?? "#"} target="_blank" rel="noreferrer">Open the invoice in QuickBooks</a></li> : null}
                </ul>
                <details className="app-details">
                  <summary><span>Change this payment</span></summary>
                  <form action={saveMilestone} className="fd-form">
                    <input type="hidden" name="projectId" value={pid} /><input type="hidden" name="id" value={m.id} />
                    <Field label="Name" name="name" value={m.name} wide />
                    <Field label="Amount" name="amount" value={m.amount} hint={m.qboInvoiceId ? "Set by the QuickBooks invoice" : undefined} />
                    <Field label="Payment expected" name="expectedOn" type="date" value={m.expectedOn} />
                    <Field label="Invoice date" name="invoiceOn" type="date" value={m.invoiceOn} />
                    <Field label="Costs to reach it" name="expensesToReach" value={m.expensesToReach} hint="What we must spend before this is paid" />
                    <Field label="Of that, P5 labor" name="internalLabor" value={m.internalLabor} />
                    <Field label="What must be done first" name="requirements" value={m.requirements} wide />
                    <button className="app-btn app-btn-primary" type="submit">Save</button>
                  </form>
                  {!m.qboInvoiceId && (
                    <form action={removeMilestone} className="fd-form">
                      <input type="hidden" name="projectId" value={pid} /><input type="hidden" name="id" value={m.id} />
                      <button className="app-btn app-btn-quiet" type="submit">Remove this payment</button>
                    </form>
                  )}
                </details>
              </details>
            ))}
            <details className="app-details">
              <summary><span>Add a payment still to come</span></summary>
              <form action={saveMilestone} className="fd-form">
                <input type="hidden" name="projectId" value={pid} />
                <Field label="Name" name="name" wide hint="For example: Draw 3, cabinets set" />
                <Field label="Amount" name="amount" />
                <Field label="Payment expected" name="expectedOn" type="date" />
                <Field label="Costs to reach it" name="expensesToReach" hint="What we must spend before this is paid" />
                <Field label="What must be done first" name="requirements" wide />
                <button className="app-btn app-btn-primary" type="submit">Add payment</button>
              </form>
            </details>
          </section>

          <section className="app-card">
            <h2>Changes to the contract</h2>
            {v.changeOrders.length === 0 && <p className="app-muted">None. A change added to this job as an estimate in QuickBooks appears here by itself.</p>}
            {v.changeOrders.map((c) => (
              <details className="app-details" key={c.id}>
                <summary>
                  <span>{c.title}<br /><small>{usd(c.price)} to the customer, costs us {usd(c.cost)}</small></span>
                  <span className={`app-badge ${c.status === "approved" ? "app-badge-good" : c.status === "rejected" ? "app-badge-bad" : "app-badge-wait"}`}>{c.status === "pending" ? "Waiting" : c.status[0].toUpperCase() + c.status.slice(1)}</span>
                </summary>
                <form action={saveChangeOrder} className="fd-form">
                  <input type="hidden" name="projectId" value={pid} /><input type="hidden" name="id" value={c.id} />
                  <Field label="What changed" name="title" value={c.title} wide />
                  <Field label="Price to the customer" name="price" value={c.price} />
                  <Field label="Our cost" name="cost" value={c.cost} />
                  <label className="app-label">Status
                    <select className="app-input" name="status" defaultValue={c.status}>
                      <option value="pending">Waiting for approval</option><option value="approved">Approved</option><option value="rejected">Rejected</option>
                    </select>
                  </label>
                  <label className="app-label">Division
                    <select className="app-input" name="division" defaultValue="01">{DIVISIONS.map((d) => <option key={d.code} value={d.code}>{d.code} {d.name}</option>)}</select>
                  </label>
                  <Field label="Note" name="note" value={c.note} wide />
                  <button className="app-btn app-btn-primary" type="submit">Save</button>
                </form>
              </details>
            ))}
            <details className="app-details">
              <summary><span>Add a change</span></summary>
              <form action={saveChangeOrder} className="fd-form">
                <input type="hidden" name="projectId" value={pid} />
                <Field label="What changed" name="title" wide />
                <Field label="Price to the customer" name="price" />
                <Field label="Our cost" name="cost" />
                <label className="app-label">Status
                  <select className="app-input" name="status" defaultValue="pending"><option value="pending">Waiting for approval</option><option value="approved">Approved</option></select>
                </label>
                <label className="app-label">Division
                  <select className="app-input" name="division" defaultValue="01">{DIVISIONS.map((d) => <option key={d.code} value={d.code}>{d.code} {d.name}</option>)}</select>
                </label>
                <Field label="Note" name="note" wide />
                <button className="app-btn app-btn-primary" type="submit">Add change</button>
              </form>
            </details>
          </section>
        </>
      )}

      {tab === "costs" && (
        <>
          <section className="app-card" data-keep>
            <h2>Are we on budget?</h2>
            <Link className="fd-link" href={here+"?tab=lines"}>Review QuickBooks lines</Link>
            <p className={`fd-answer${overBudget ? " fd-hero-bad" : ""}`}>
              {!hasBudget ? "Budget needs review" : overBudget ? `No: ${usd(-r.budgetVariance)} over` : r.budgetVariance===0?"On budget":`${usd(r.budgetVariance)} under`}
            </p>
            <ul className="fd-fall">
              <li><span>Budget</span><b>{usd(hasBudget?r.revisedBudget:null)}</b></li>
              <li><span>Spent so far</span><b>{usd(r.actualCost)}</b></li>
              <li><span>Open orders<small>Included in the remaining costs below</small></span><b>{usd(r.committed)}</b></li>
              <li><span>Remaining costs, including open orders</span><b>{usd(hasBudget?r.remainingCost:null)}</b></li>
              <li className="fd-fall-total"><span>Expected final cost</span><b>{usd(hasBudget?r.estimateAtCompletion:null)}</b></li>
            </ul>
            {v.linesWithoutBudget > 0 && (
              <p className="app-muted">{v.linesWithoutBudget} line{v.linesWithoutBudget === 1 ? " has" : "s have"} no budget yet. Open {v.linesWithoutBudget === 1 ? "it" : "each"} below and enter one.</p>
            )}
          </section>

          {(v.unassigned.length > 0 || provisional.length > 0) && (
            <section className="app-card">
              <h2>Review cost assignments</h2>
              {v.unassigned.length > 0 && <p>{usd(unassignedTotal,true)} in unmatched costs is included in job totals.</p>}
              {provisional.length > 0 && <p>Provisional matches follow the QuickBooks item division. Confirm the trade or correct mixed bills at the source.</p>}
              {[...v.unassigned, ...provisional].map((c) => (
                <details className="app-details" key={c.key}>
                  <summary><span>{usd(c.amount, true)} {c.vendor ?? ""}<br /><small>{day(c.date)}, {c.description ?? c.itemName ?? c.accountName ?? "No description"}</small></span></summary>
                  {c.match.lineId && <p>Provisional · {v.lines.find(l => l.id === c.match.lineId)?.title}</p>}
                  <CostList costs={[c]} />
                  {lineOptions.length > 0 && (
                    <form action={assignCost} className="fd-form">
                      <input type="hidden" name="projectId" value={pid} /><input type="hidden" name="key" value={c.key} />
                      <label className="app-label fd-wide">Which line is this for?
                        <select className="app-input" name="budgetLineId" defaultValue="">
                          <option value="">Choose a line</option>
                          {lineOptions.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
                        </select>
                      </label>
                      <button className="app-btn app-btn-primary" type="submit">Put it on this line</button>
                    </form>
                  )}
                </details>
              ))}
            </section>
          )}

          <section className="app-card">
            <h2 id="office">Internal labor · office</h2>
            <p>{!h.office?"Hours needed":h.office.draft?"Draft · excluded from margin":v.allocation?"Forecast":"Review included payroll"} · ${officeRate} per hour for payroll and overhead together. Keep field work at its own cost.</p>
            <form action={saveOfficePlan} className="fd-form" key={officeMonth+"-"+(h.office?.version??0)}>
              <input type="hidden" name="projectId" value={pid}/>
              <input type="hidden" name="officeVersion" value={h.office?.version??0}/>
              {officeRoles.map(([role,label,code])=><label key={role} className="app-label">{label} hours
                <input className="app-input" type="number" aria-label={label+" hours"} name={role} step=".01" min="0" required defaultValue={h.office?.[role]??""}/>
                <small>{code} · {h.office?usd(h.office[role]*officeRate,true):"Pending"}</small></label>)}
              <label className="app-label">Office cost already budgeted
                <input className="app-input" aria-label="Office cost already budgeted" type="number" name="included" readOnly={!!h.office?.locked} min="0" max={Math.max(0,v.labor.salary)} step=".01" required defaultValue={h.office?.included??""}/>
                <small>Only the office portion of {usd(v.labor.salary,true)} identified payroll. Enter 0 if separate.</small></label>
              {h.office?.locked?<p className="fd-wide"><strong>Original office allowance locked at {usd(h.office.locked.total,true)}.</strong> Already in the budget. Moving hours between roles must keep the same total.</p>:
                !!h.office?.included&&<label className="app-label fd-wide"><input type="checkbox" name="preserveOffice"/> Lock the original included amount and hourly rate for this job</label>}
              <label className="app-label fd-wide">Basis for hours
                <textarea className="app-input" aria-label="Basis for hours" name="basis" maxLength={600} rows={3} required defaultValue={h.office?.basis??""}/></label>
              <details className="fd-wide">
                <summary>Office hours this month · {officeMonth} · {monthly?monthly.hours+" h planned":"Automatic"}</summary>
                <p>Use the portion of the total planned for this month. This affects company coverage only. Leave blank to spread reviewed hours over the job dates. Use zero for no planned work.</p>
                <input type="hidden" name="officeMonth" value={officeMonth}/>
                <label className="app-label">Office hours in this month<input className="app-input" aria-label="Office hours in this month" type="number" step=".01" min="0" name="monthlyHours" defaultValue={monthly?.hours??""}/></label>
                <label className="app-label">Monthly planning source<input className="app-input" aria-label="Monthly planning source" maxLength={350} name="monthlySource" defaultValue={monthly?.source??""}/></label>
              </details>
              {h.office && <p className="fd-wide">Saved · {usd((h.office.management+h.office.admin+h.office.accounting)*officeRate,true)} for office work. {v.allocation?usd(v.allocation.adjustment,true)+" beyond the cost budget.":"Review the plan before relying on profit."}</p>}
              <p className="fd-wide">Estimate total hours through completion. Use a draft for unverified time. Saving as draft pauses the job profit forecast. These planning lines never post time, bill a client or change the approved cost budget.</p>
              <button className="app-btn app-btn-quiet" type="submit" name="officeMode" value="draft">Save draft hours</button>
              <button className="app-btn app-btn-primary" type="submit" name="officeMode" value="forecast">Use hours in forecast</button>
            </form>
          </section>
          <section className="app-card">
            <h2 id="trade-draft">Private trade worksheet</h2>
            <p>Review only. These rows stay separate from approved costs, purchases, cash forecasts and client pricing. Blank costs are unknown. Include field costs here and keep office hours above.</p>
            {h.tradeDraft && review && <>
              <p>{h.tradeDraft.purpose}</p>
              <div className="fd-grid fd-grid-3">
                <Stat label="Draft rows" value={String(h.tradeDraft.lines.length)}/>
                <Stat label="Costs to confirm" value={String(review.missing)}/>
                <Stat label="Entered costs" value={usd(review.known,true)} note={review.missing?"Partial only":"Draft only"}/>
              </div>
              <details className="app-details">
                <summary><span>Review trade lines · {h.tradeDraft.lines.length}</span></summary>
                <ul className="fd-plain">{h.tradeDraft.lines.map((item,i)=><li key={i} style={{paddingBlock:"0.6rem",overflowWrap:"anywhere"}}>
                  <strong>{item.code} · {item.title}</strong>
                  <div>{item.sale!==null?"Price reference "+usd(item.sale,true)+" · ":""}{item.cost!==null?"Cost "+usd(item.cost,true):"Cost pending"}</div>
                  {item.note && <small>{item.note}</small>}
                </li>)}</ul>
              </details>
            </>}
            <details className="app-details">
              <summary><span>{h.tradeDraft?"Edit trade worksheet":"Start trade worksheet"}</span></summary>
              <form action={saveTradeDraft} className="fd-form" key={h.tradeDraft?.version??0}>
                <input type="hidden" name="projectId" value={pid}/>
                <input type="hidden" name="tradeVersion" value={h.tradeDraft?.version??0}/>
                <label className="app-label fd-wide">Source and status
                  <textarea aria-label="Source and status" className="app-input" name="purpose" required rows={3} maxLength={500} defaultValue={h.tradeDraft?.purpose??""}/></label>
                <label className="app-label fd-wide">Trade lines
                  <small>One line per item. Use code | scope | price | cost | note. Enter plain numbers. Leave unknown amounts blank between separators.</small>
                  <textarea aria-label="Trade lines" className="app-input" name="draftLines" required maxLength={40000} style={{minHeight:"12rem"}} rows={9} placeholder="17 | Supply | 8000 | | Awaiting quote" defaultValue={h.tradeDraft?tradeText(h.tradeDraft):""}/></label>
                <button className="app-btn app-btn-quiet" type="submit">Save private worksheet</button>
              </form>
            </details>
          </section>
          <section className="app-card">
            <h2>P5 budget lines</h2>
            {!!v.lines.length && <details className="app-details">
              <summary><span>Allocate P5 labor · {usd(v.labor.amount,true)}{v.labor.review ? " · "+v.labor.review+" to review" : ""}</span></summary>
              <p>P5 keeps all internal work. Management, administration and accounting default to P5 payroll. Enter only the P5 portion of mixed costs. Include salaries already in overhead in the second box. Leave both blank for automatic allocation.</p>
              <p>Inside the cost budget · {usd(v.labor.amount,true)} P5 labor, including {usd(v.labor.covered,true)} already in payroll. No additional payment or customer charge.</p>
              {v.labor.salary>v.labor.covered && <p>Setup includes {usd(v.labor.salary,true)} of salary for the entire job. The larger of the job total and the line total applies once.</p>}
              <form action={saveLabor} className="fd-form">
                <input type="hidden" name="projectId" value={pid}/>
                {v.lines.filter(l=>(l.budget??0)>0||l.p5Labor?.saved).map(l=>{
                  const p=l.p5Labor!, saved=p.saved;
                  return <fieldset key={l.id} className="fd-wide fd-form" style={{minWidth:0}}>
                    <legend>{l.title} · {usd(l.budget,true)}</legend>
                    <input type="hidden" name={"prior"+l.id} value={[l.budget??"",saved?.amount??"",saved?.covered??""].join("|")}/>
                    <Field label="P5 labor, $" name={"labor"+l.id} value={saved?.amount} hint={saved?"Saved split":"Automatic · "+usd(p.amount,true)}/>
                    <Field label="Already in payroll, $" name={"salary"+l.id} value={saved?.covered} hint={saved?"Included in P5 labor":"Automatic · "+usd(p.covered,true)}/>
                    {p.review && <small className="fd-wide">Review the split against posted costs, orders and the latest budget. No posted costs were changed.</small>}
                  </fieldset>;
                })}
                <button className="app-btn app-btn-primary" type="submit">Save P5 labor</button>
              </form>
            </details>}
            {v.liveCost && <p className="app-muted">The saved P5 worksheet below can differ from the current QuickBooks forecast. <Link className="fd-link" href={here+"?tab=lines"}>See current QuickBooks amounts</Link>.</p>}
            <p className="app-muted">Grouped the way the cost book is. Tap a group, then a line, to see what was charged, budgeted and spent, and the QuickBooks bills behind it.</p>
            <details className="app-details">
              <summary><span>Find a line</span></summary>
              <form method="get" className="fd-filter fd-pad">
                <input type="hidden" name="tab" value="costs" />
                <label className="app-label fd-wide">Search<input className="app-input" name="q" defaultValue={search.q ?? ""} placeholder="Line, cost code or vendor" /></label>
                <label className="app-label">Show
                  <select className="app-input" name="show" defaultValue={search.show ?? ""}>
                    <option value="">Every line</option><option value="over">Over budget</option><option value="risk">At risk or over</option>
                    <option value="open">Not finished</option><option value="done">Finished</option><option value="internal">P5 labor and services</option>
                  </select>
                </label>
                <label className="app-label">Order
                  <select className="app-input" name="sort" defaultValue={search.sort ?? ""}>
                    <option value="">Cost book order</option><option value="variance">Most over budget first</option><option value="cost">Largest cost first</option>
                    <option value="profit">Lowest profit first</option><option value="start">Start date</option>
                  </select>
                </label>
                <button className="app-btn app-btn-quiet" type="submit">Show</button>
              </form>
              {filtered && <p className="fd-pad"><Link className="fd-link" href={`${here}?tab=costs`}>Clear and show every line</Link></p>}
            </details>
            {v.lines.length === 0 && (
              <p className="app-muted">No P5 scope lines yet. The Line items tab shows QuickBooks pricing and costs. Add P5 lines here only if you need separate cost assignments.</p>
            )}
            {(filtered ? [{ code: "", lines: shown, loose: [], price: 0, budget: 0, actual: 0, committed: 0, projected: 0, variance: 0 }] : v.divisions).map((d) => (
              <details className="app-details" key={d.code || "filtered"}>
                <summary>
                  <span>{d.code ? divisionName(d.code) : `${shown.length} matching line${shown.length === 1 ? "" : "s"}`}{d.code ? <><br /><small>{usd(d.actual)} spent of {usd(d.budget)}</small></> : null}</span>
                  {d.code ? <span className={`app-badge ${d.variance < 0 ? "app-badge-bad" : "app-badge-good"}`}>{d.variance < 0 ? `${usd(-d.variance)} over` : d.variance > 0 ? `${usd(d.variance)} under` : "On budget"}</span> : null}
                </summary>
                {d.lines.filter((l) => !filtered || shownIds.has(l.id)).map((l) => (
                  <details className="app-details" key={l.id}>
                    <summary>
                      <span>{l.title}<br /><small>{usd(l.actual)} spent of {usd(l.budget)}{l.vendorName ? `, ${l.vendorName}` : ""}{l.p5Labor?.amount ? " · P5 labor "+usd(l.p5Labor.amount,true) : ""}{l.p5Labor?.review ? " · Check labor" : ""}</small></span>
                      <FlagBadge flag={l.flags.find((f) => f === "over budget") ?? l.flags.find((f) => f === "at risk") ?? l.flags[0] ?? "upcoming"} />
                    </summary>
                    <div className="fd-grid">
                      <Stat label="Charged to the customer" value={usd(l.price)} />
                      <Stat label="Budget" value={usd(l.budget)} />
                      <Stat label="Spent so far" value={usd(l.actual)} note={l.committed + l.unpaid > 0 ? `${usd(l.committed + l.unpaid)} more ordered or unpaid` : undefined} />
                      <Stat label="Expected final cost" value={usd(l.projected)} note={l.variance === null ? undefined : l.variance < 0 ? `${usd(-l.variance)} over budget` : l.variance > 0 ? `${usd(l.variance)} under budget` : "On budget"} tone={l.variance !== null && l.variance < 0 ? "bad" : l.variance !== null && l.variance > 0 ? "good" : undefined} />
                    </div>
                    {l.scope ? <p className="app-muted fd-pad">{l.scope}</p> : null}
                    {l.costs.length > 0 && (
                      <details className="app-details">
                        <summary><span>QuickBooks bills and costs</span><span>{l.costs.length}</span></summary>
                        <CostList costs={l.costs} />
                      </details>
                    )}
                    <details className="app-details">
                      <summary><span>More figures</span></summary>
                      <ul className="fd-fall fd-pad">
                        <li><span>Cost code</span><b>{l.costCode ?? `Division ${l.division}`}</b></li>
                        <li><span>Quantity</span><b>{l.quantity !== null ? `${l.quantity} ${l.unit ?? ""}` : "Not set"}</b></li>
                        <li><span>Original budget</span><b>{usd(l.originalCost, true)}</b></li>
                        <li><span>Paid</span><b>{usd(l.paid, true)}</b></li>
                        <li><span>Billed, not paid</span><b>{usd(l.unpaid, true)}</b></li>
                        <li><span>Ordered, not billed</span><b>{usd(l.committed, true)}</b></li>
                        <li><span>Remaining costs, including open orders</span><b>{usd(l.remaining, true)}</b></li>
                        <li><span>Profit expected<small>{pct(l.projectedMarginPct)}</small></span><b>{usd(l.projectedProfit, true)}</b></li>
                        <li><span>Profit made</span><b>{l.actualProfit === null ? "When finished" : usd(l.actualProfit, true)}</b></li>
                        <li><span>Scheduled</span><b>{l.startsOn ? `${day(l.startsOn)}${l.endsOn ? ` to ${day(l.endsOn)}` : ""}` : "No dates"}</b></li>
                      </ul>
                    </details>
                    <details className="app-details">
                      <summary><span>Change this line</span></summary>
                      <form action={saveBudgetLine} className="fd-form">
                        <input type="hidden" name="projectId" value={pid} /><input type="hidden" name="id" value={l.id} />
                        <label className="app-label">Status
                          <select className="app-input" name="progress" defaultValue={l.progress}>
                            <option value="upcoming">Not started</option><option value="in_progress">In progress</option><option value="complete">Finished</option>
                          </select>
                        </label>
                        <label className="app-label">Who is doing it
                          <select className="app-input" name="vendorId" defaultValue={l.vendorId ?? ""}>
                            <option value="">Not assigned</option>
                            {vendors.map((x) => <option key={x.qbo_id} value={x.qbo_id}>{x.display_name}</option>)}
                          </select>
                        </label>
                        <Field label="New budget" name="revisedCost" value={l.revisedCost} hint="Blank keeps the original" />
                        <Field label="Expected final cost" name="projectedCost" value={l.projectedEntry} hint="Blank works it out" />
                        <Field label="Start" name="startsOn" type="date" value={l.startsOn} />
                        <Field label="Finish" name="endsOn" type="date" value={l.endsOn} />
                        <button className="app-btn app-btn-primary" type="submit">Save</button>
                      </form>
                    </details>
                  </details>
                ))}
                {d.loose.length > 0 && (
                  <details className="app-details">
                    <summary><span>In this group, not on a line yet</span><span>{d.loose.length}</span></summary>
                    <CostList costs={d.loose} />
                  </details>
                )}
              </details>
            ))}
            <details className="app-details">
              <summary><span>Add a line</span></summary>
              <form action={addBudgetLine} className="fd-form">
                <input type="hidden" name="projectId" value={pid} />
                <Field label="Name" name="title" wide />
                <label className="app-label">Division
                  <select className="app-input" name="division" defaultValue="01">{DIVISIONS.map((x) => <option key={x.code} value={x.code}>{x.code} {x.name}</option>)}</select>
                </label>
                <Field label="Cost code" name="costCode" hint="For example 06-20-26" />
                <Field label="Charged to the customer" name="price" />
                <Field label="Budget" name="originalCost" />
                <Field label="Quantity" name="quantity" />
                <Field label="Unit" name="unit" />
                <label className="app-label fd-wide"><input type="checkbox" name="internal" /> This is P5&apos;s own labor, management or office work</label>
                <button className="app-btn app-btn-primary" type="submit">Add line</button>
              </form>
            </details>
          </section>

          <p className="fd-foot"><a className="fd-link" href={`/api/admin/finance/export?report=project&id=${pid}`}>Download every line as a spreadsheet</a></p>
        </>
      )}

      {tab === "setup" && (
        <>
          <section className="app-card">
            <h2>Where this job comes from</h2>
            <ul className="fd-checks">
              <li className={h.qboCustomerId ? "fd-yes" : "fd-no"}>{h.qboCustomerId ? "Linked to its QuickBooks project. Invoices, payments and bills arrive by themselves." : "Not linked to a QuickBooks project, so no invoices or costs arrive."}</li>
              <li className={h.scopeProjectId ? "fd-yes" : "fd-todo"}>{h.scopeProjectId ? "Linked to its scope. The budget lines came from it." : "No P5 scope linked. QuickBooks details appear on Line items. Add P5 cost lines on Costs."}</li>
            </ul>
            <p className="app-muted">{h.p5Id}{h.jobClass ? `, priced as ${h.jobClass.replace(/-/g, " ")}` : ""}</p>
            {h.scopeProjectId ? <div className="app-btns"><Link className="app-btn app-btn-quiet" href={`/scopes/${h.scopeProjectId}`}>Open the scope</Link></div> : null}
          </section>

          <section className="app-card">
            <h2>Job details</h2>
            {viewer.role==="administrator" && <details className="app-details">
              <summary><span>Correct job title</span></summary>
              <p>This name appears in P5 and the client portal. QuickBooks and the linked record IDs stay unchanged.</p>
              <form action={correctJobTitle} className="fd-form" key={h.name}>
                <input type="hidden" name="projectId" value={pid}/>
                <input type="hidden" name="originalName" value={h.name}/>
                <label className="app-label fd-wide">P5 job title<input className="app-input" aria-label="P5 job title" name="newName" required maxLength={200} defaultValue={h.name}/></label>
                <button className="app-btn app-btn-quiet" type="submit">Save corrected title</button>
              </form>
            </details>}
            <p className="app-muted">Most of this fills itself in. Change it only when it is wrong.</p>
            <form action={saveProjectBasics} className="fd-form fd-form-flat">
              <input type="hidden" name="projectId" value={pid} />
              <label className="app-label">Status
                <select className="app-input" name="status" defaultValue={h.status}>{STATUSES.map((s) => <option key={s}>{s}</option>)}</select>
              </label>
              <label className="app-label">Company
                <select className="app-input" name="division" defaultValue={h.division}>{BRANDS.map((s) => <option key={s}>{s}</option>)}</select>
              </label>
              <Field label="Planned start" name="plannedStart" type="date" value={h.plannedStart} />
              <Field label="Planned finish" name="plannedCompletion" type="date" value={h.plannedCompletion} />
              <Field label="Saved P5 contract" name="contract" value={h.contract} hint="Base price before changes. A matched QuickBooks price takes priority." />
              <Field label="Saved P5 budget" name="originalBudget" value={h.currentBudget || h.originalBudget} hint="Backup amount when no verified QuickBooks budget or P5 cost lines apply." />
              <Field label="Type of job" name="projectType" value={h.projectType} />
              <Field label="Cost still to come" name="etc" value={h.etc} hint="With no P5 cost lines, a manual amount here controls remaining costs even when QuickBooks changes." />
              <Field label="Historical gross target, %" name="targetGrossPct" value={h.targetGrossPct} />
              <Field label="Higher internal target, % (minimum 20%)" name="targetNetPct" value={t?.pct??h.targetNetPct} />
              <input type="hidden" name="otherCostPct" value={h.otherCostRate===null?"":Math.round(h.otherCostRate*10000)/100}/>
              <p className="fd-wide">Use <Link href={here+"?tab=costs#office"}>office hours on Costs</Link> to plan payroll and overhead. Legacy percentages are excluded.</p>
              <Field label="Total salary already in direct costs, $" name="ownerLabor" value={h.ownerLaborBudget || null}
                hint="Use Costs for individual lines. The office plan specifies how much is already in the cost budget." />
              <button className="app-btn app-btn-primary" type="submit">Save</button>
            </form>
          </section>
        </>
      )}
    </main>
  );
}
