/**
 * One project, from the contract down to the single QuickBooks line.
 *
 * Contract and change orders, budget and actuals, the payment schedule and
 * whether the job's own cash reaches the next payment, then every cost book
 * division and line with what was charged, budgeted, spent, committed and is
 * projected. Each cost links to its QuickBooks transaction.
 */

import Link from "next/link";
import { notFound } from "next/navigation";

import { checkDatabase, query } from "../../../../lib/db.ts";
import { loadProject, qboLink, type BudgetLineView, type CostRow } from "../../../../lib/finance/dashboard.ts";
import { loadFinanceSettings } from "../../../../lib/finance/settings.ts";
import { DIVISIONS, divisionName } from "../../../../lib/scopes/divisions.ts";
import { day, FlagBadge, HealthBadge, Meter, pct, Stat, usd } from "../../dash-ui.tsx";
import {
  addBudgetLine, assignCost, removeMilestone, saveBudgetLine, saveChangeOrder, saveMilestone, saveProjectBasics,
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
            {c.committed ? ", committed, not billed yet" : c.unpaid ? `, ${usd(c.unpaid, true)} unpaid` : ", paid"}
            <small>{[c.description, c.itemName, c.accountName].filter(Boolean).join(" | ") || "No description"}{c.match.how !== "none" ? ` (matched by ${c.match.how})` : ""}</small>
            {link ? <a className="fd-link" href={link} target="_blank" rel="noreferrer">Open in QuickBooks</a> : null}
          </li>
        );
      })}
    </ul>
  );
}

type Search = { q?: string; show?: string; sort?: string };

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
  const { id } = await params;
  const search = await searchParams;
  const db = await checkDatabase();
  if (!db.ok) {
    return <main className="admin-main app-stack"><div className="app-banner app-banner-bad">Database unavailable. {db.detail}</div></main>;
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
  const filtered = Boolean(search.q || search.show || search.sort);
  const shown = visible(v.lines, search);
  const shownIds = new Set(shown.map((l) => l.id));
  const lineOptions = v.lines.map((l) => ({ id: l.id, label: `${l.division} ${l.title}`.slice(0, 80) }));

  return (
    <main className="admin-main app-stack">
      <div>
        <Link className="fd-link" href="/admin/finance/projects">All projects</Link>
        <h1 className="app-title">{h.name}</h1>
        <p className="app-lede">{h.p5Id}, {h.division}, {h.status}{h.jobClass ? `, priced as ${h.jobClass.replace(/-/g, " ")}` : ""}</p>
        <div className="fd-flags">
          <HealthBadge health={v.health} />
          {h.qboCustomerId ? <span className="app-badge app-badge-good">Linked to QuickBooks</span> : <span className="app-badge app-badge-bad">No QuickBooks project</span>}
          {h.scopeProjectId ? <Link className="app-badge" href={`/scopes/${h.scopeProjectId}`}>Open the scope</Link> : null}
        </div>
      </div>

      {v.warnings.map((w) => (
        <div key={w.text} className={`app-banner ${w.level === "bad" ? "app-banner-bad" : "app-banner-info"}`} role="status">{w.text}</div>
      ))}
      {v.linesWithoutBudget > 0 && (
        <div className="app-banner app-banner-info" role="status">
          {v.linesWithoutBudget} line{v.linesWithoutBudget === 1 ? " has" : "s have"} no internal cost from the scope, so {v.linesWithoutBudget === 1 ? "its" : "their"} budget is not known. Enter a revised budget on each.
        </div>
      )}

      <div className="fd-two">
        <section className="app-card" data-keep>
          <h2>Contract</h2>
          <ul className="fd-fall">
            <li><span>Original contract</span><b>{usd(r.originalContract, true)}</b></li>
            <li><span>Approved change orders</span><b>{usd(r.approvedChanges, true)}</b></li>
            <li className="fd-fall-total"><span>Revised contract</span><b>{usd(r.revisedContract, true)}</b></li>
            <li><span>Pending change orders<small>Not in the contract until approved</small></span><b>{usd(r.pendingChanges, true)}</b></li>
            <li><span>Invoiced</span><b>{usd(r.invoiced, true)}</b></li>
            <li><span>Payments received</span><b>{usd(r.collected, true)}</b></li>
            <li><span>Outstanding<small>Invoiced and not paid</small></span><b>{usd(r.outstanding, true)}</b></li>
            <li><span>Still to invoice</span><b>{usd(r.remainingToBill, true)}</b></li>
          </ul>
          <p className="app-muted">Billed {Math.round(r.percentBilled * 100)}% of the contract</p>
          <Meter value={r.invoiced} of={r.revisedContract} label={`Billed ${Math.round(r.percentBilled * 100)} percent of the contract`} />
        </section>

        <section className="app-card" data-keep>
          <h2>Budget</h2>
          <ul className="fd-fall">
            <li><span>Original budget</span><b>{usd(r.originalBudget, true)}</b></li>
            <li><span>Revised budget</span><b>{usd(r.revisedBudget, true)}</b></li>
            <li><span>Actual cost to date<small>{usd(r.paidCost, true)} paid, {usd(r.unpaidCost, true)} billed and unpaid</small></span><b>{usd(r.actualCost, true)}</b></li>
            <li><span>Committed, not billed yet<small>Open purchase orders</small></span><b>{usd(r.committed, true)}</b></li>
            <li><span>Remaining projected expenses</span><b>{usd(r.remainingCost, true)}</b></li>
            <li className="fd-fall-total"><span>Estimated cost at completion</span><b>{usd(r.estimateAtCompletion, true)}</b></li>
            <li><span>Budget remaining<small>Revised budget less actual cost</small></span><b>{usd(r.budgetRemaining, true)}</b></li>
            <li><span>Budget variance<small>{r.budgetVariance >= 0 ? "Under" : "Over"} budget at completion{r.budgetVariancePct === null ? "" : `, ${Math.abs(r.budgetVariancePct).toFixed(1)}%`}</small></span><b>{usd(r.budgetVariance, true)}</b></li>
          </ul>
          <p className="app-muted">{Math.round(r.percentComplete * 100)}% complete by cost{h.plannedCompletion ? `, planned completion ${day(h.plannedCompletion)}` : ", no planned completion date"}</p>
          <Meter value={r.actualCost} of={r.estimateAtCompletion} label={`${Math.round(r.percentComplete * 100)} percent complete by cost`} tone={r.budgetVariance < 0 ? "bad" : "good"} />
        </section>
      </div>

      <section className="app-card">
        <h2>Profit</h2>
        <div className="fd-grid">
          <Stat label="Projected gross profit" value={usd(r.projectedGrossProfit)} note={`${pct(r.projectedGrossPct)}${r.targetGrossPct === null ? "" : `, target ${pct(r.targetGrossPct)}`}`} tone={r.projectedGrossProfit < 0 ? "bad" : undefined} />
          <Stat label="Projected net profit" value={usd(r.projectedNetProfit)} note={`${pct(r.projectedNetPct)}${r.targetNetPct === null ? "" : `, priced to ${pct(r.targetNetPct)}`}, floor 15%`} tone={r.projectedNetPct !== null && r.projectedNetPct < 15 ? "bad" : "good"} />
          <Stat label="Company cost carried" value={usd(r.companyCost)} note={`${(v.companyOverheadRateUsed * 100).toFixed(1)}% of the price${h.otherCostRate === null ? " (company overhead rate)" : " (as priced)"}`} />
          <Stat label="Gross profit so far" value={usd(r.grossToDate)} note={`${usd(r.earned)} earned, ${pct(r.grossToDatePct)}`} />
          <Stat label="Earned" value={usd(r.earned)} note={`${Math.round(r.percentComplete * 100)}% of the contract`} />
          <Stat label={r.overbilled > 0 ? "Billed ahead of work" : "Work ahead of billing"} value={usd(r.overbilled > 0 ? r.overbilled : r.underbilled)} note={r.overbilled > 0 ? "A liability until earned" : "We are carrying it"} />
          <Stat label="Held for this job" value={usd(r.customerMoneyHeld)} note="Collected ahead of work done" />
          <Stat label="Internal hours logged" value={`${v.laborHours}`} note={settings.internalLabor.costRatePerHour ? `At ${usd(settings.internalLabor.costRatePerHour)} an hour unless the entry says otherwise` : "No cost rate set, so they cost nothing here"} />
        </div>
      </section>

      <section className="app-card" data-keep>
        <div className="app-row">
          <h2>Cash to the next payment</h2>
          {v.coverage.short ? <span className="app-badge app-badge-bad">Short</span> : <span className="app-badge app-badge-good">Covered</span>}
        </div>
        <p className={`fd-hero${v.coverage.short ? " fd-hero-bad" : ""}`}>{usd(v.coverage.surplus)}</p>
        <p className="app-muted">{v.coverage.short ? "The company carries this until the customer pays." : "Left on the job after everything needed to reach the next payment."}</p>
        <ul className="fd-fall">
          <li><span>Cash on the job<small>Payments received less costs paid</small></span><b>{usd(v.coverage.jobCash, true)}</b></li>
          <li><span>Bills already owed</span><b>-{usd(v.coverage.billsOwed, true)}</b></li>
          <li><span>Work to reach the next payment<small>{v.coverage.basis === "entered" ? "As entered on the milestone" : v.coverage.basis === "schedule" ? "Lines scheduled to start by then" : v.coverage.basis === "all remaining work" ? "No further payment is due, so all remaining work" : "Estimated: the same share of remaining work as this payment is of what is left to collect"}</small></span><b>-{usd(v.coverage.workToReach, true)}</b></li>
          <li className="fd-fall-total"><span>{v.coverage.short ? "Shortfall" : "Surplus"}</span><b>{usd(v.coverage.surplus, true)}</b></li>
          <li><span>Next payment</span><b>{v.coverage.next ? `${usd(v.coverage.next.amount, true)}, ${day(v.coverage.next.expectedOn)}` : "None due"}</b></li>
        </ul>
      </section>

      <section className="app-card">
        <h2>Payment schedule</h2>
        <p>Deposit, draws and final payment. Invoices from QuickBooks appear by themselves and fill the planned payment of the same amount.</p>
        {v.milestones.length === 0 && <p className="app-muted">No payments planned or invoiced yet.</p>}
        {v.milestones.map((m) => (
          <details className="app-details" key={m.id}>
            <summary>
              <span>{m.name}<br /><small>{usd(m.amount, true)}, {m.invoiceStatus === "not invoiced" ? `expected ${day(m.expectedOn)}` : `${m.invoiceStatus}${m.docNumber ? `, invoice ${m.docNumber}` : ""}`}</small></span>
              <span className={`app-badge ${m.invoiceStatus === "paid" ? "app-badge-good" : m.invoiceStatus === "not invoiced" ? "" : "app-badge-wait"}`}>{m.invoiceStatus[0].toUpperCase() + m.invoiceStatus.slice(1)}</span>
            </summary>
            <ul className="app-list">
              <li><b>Received {usd(m.received, true)}</b>Still to come {usd(m.open, true)}<small>{m.requirements ?? "No requirements written"}</small></li>
              <li><b>Expenses to reach it: {usd(m.expensesToReach)}</b>Internal labor: {usd(m.internalLabor)}<small>Projected profit for the phase: {m.projectedProfit === null ? "enter the expenses to see it" : usd(m.projectedProfit)}</small></li>
              {m.qboInvoiceId ? <li><a className="fd-link" href={qboLink("Invoice", m.qboInvoiceId) ?? "#"} target="_blank" rel="noreferrer">Open the invoice in QuickBooks</a></li> : null}
            </ul>
            <form action={saveMilestone} className="fd-form">
              <input type="hidden" name="projectId" value={pid} /><input type="hidden" name="id" value={m.id} />
              <Field label="Name" name="name" value={m.name} wide />
              <Field label="Amount" name="amount" value={m.amount} hint={m.qboInvoiceId ? "Set by the QuickBooks invoice" : undefined} />
              <Field label="Invoice date" name="invoiceOn" type="date" value={m.invoiceOn} />
              <Field label="Payment expected" name="expectedOn" type="date" value={m.expectedOn} />
              <Field label="Expenses to reach it" name="expensesToReach" value={m.expensesToReach} />
              <Field label="Internal labor" name="internalLabor" value={m.internalLabor} />
              <Field label="What must be done first" name="requirements" value={m.requirements} wide />
              <button className="app-btn app-btn-primary" type="submit">Save payment</button>
            </form>
            {!m.qboInvoiceId && (
              <form action={removeMilestone} className="fd-form">
                <input type="hidden" name="projectId" value={pid} /><input type="hidden" name="id" value={m.id} />
                <button className="app-btn app-btn-quiet" type="submit">Remove this planned payment</button>
              </form>
            )}
          </details>
        ))}
        <details className="app-details">
          <summary><span>Add a planned payment</span></summary>
          <form action={saveMilestone} className="fd-form">
            <input type="hidden" name="projectId" value={pid} />
            <Field label="Name" name="name" wide />
            <Field label="Amount" name="amount" />
            <Field label="Invoice date" name="invoiceOn" type="date" />
            <Field label="Payment expected" name="expectedOn" type="date" />
            <Field label="Expenses to reach it" name="expensesToReach" />
            <Field label="Internal labor" name="internalLabor" />
            <Field label="What must be done first" name="requirements" wide />
            <button className="app-btn app-btn-primary" type="submit">Add payment</button>
          </form>
        </details>
      </section>

      <section className="app-card">
        <h2>Change orders</h2>
        {v.changeOrders.length === 0 && <p className="app-muted">None. An accepted or pending estimate added to this project in QuickBooks appears here by itself.</p>}
        {v.changeOrders.map((c) => (
          <details className="app-details" key={c.id}>
            <summary>
              <span>{c.number} {c.title}<br /><small>{usd(c.price, true)} to the customer, {usd(c.cost, true)} cost</small></span>
              <span className={`app-badge ${c.status === "approved" ? "app-badge-good" : c.status === "rejected" ? "app-badge-bad" : "app-badge-wait"}`}>{c.status[0].toUpperCase() + c.status.slice(1)}</span>
            </summary>
            <form action={saveChangeOrder} className="fd-form">
              <input type="hidden" name="projectId" value={pid} /><input type="hidden" name="id" value={c.id} />
              <Field label="Title" name="title" value={c.title} wide />
              <Field label="Price to the customer" name="price" value={c.price} />
              <Field label="Our cost" name="cost" value={c.cost} />
              <label className="app-label">Status
                <select className="app-input" name="status" defaultValue={c.status}>
                  <option value="pending">Pending</option><option value="approved">Approved</option><option value="rejected">Rejected</option>
                </select>
              </label>
              <label className="app-label">Division
                <select className="app-input" name="division" defaultValue="01">{DIVISIONS.map((d) => <option key={d.code} value={d.code}>{d.code} {d.name}</option>)}</select>
              </label>
              <Field label="Note" name="note" value={c.note} wide />
              <button className="app-btn app-btn-primary" type="submit">Save change order</button>
            </form>
          </details>
        ))}
        <details className="app-details">
          <summary><span>Add a change order</span></summary>
          <form action={saveChangeOrder} className="fd-form">
            <input type="hidden" name="projectId" value={pid} />
            <Field label="Title" name="title" wide />
            <Field label="Price to the customer" name="price" />
            <Field label="Our cost" name="cost" />
            <label className="app-label">Status
              <select className="app-input" name="status" defaultValue="pending"><option value="pending">Pending</option><option value="approved">Approved</option></select>
            </label>
            <label className="app-label">Division
              <select className="app-input" name="division" defaultValue="01">{DIVISIONS.map((d) => <option key={d.code} value={d.code}>{d.code} {d.name}</option>)}</select>
            </label>
            <Field label="Note" name="note" wide />
            <button className="app-btn app-btn-primary" type="submit">Add change order</button>
          </form>
        </details>
      </section>

      <section className="app-card">
        <h2>Cost by division and line</h2>
        <p>What was charged, budgeted, spent, committed and is projected, for every line of the scope this job was sold on.</p>
        <form method="get" className="fd-filter">
          <label className="app-label fd-wide">Search<input className="app-input" name="q" defaultValue={search.q ?? ""} placeholder="Line, cost code or vendor" /></label>
          <label className="app-label">Show
            <select className="app-input" name="show" defaultValue={search.show ?? ""}>
              <option value="">Every line</option><option value="over">Over budget</option><option value="risk">At risk or over</option>
              <option value="open">Not finished</option><option value="done">Finished</option><option value="internal">P5 labor and services</option>
            </select>
          </label>
          <label className="app-label">Sort
            <select className="app-input" name="sort" defaultValue={search.sort ?? ""}>
              <option value="">Cost book order</option><option value="variance">Worst variance first</option><option value="cost">Largest cost first</option>
              <option value="profit">Lowest profit first</option><option value="start">Start date</option>
            </select>
          </label>
          <button className="app-btn app-btn-quiet" type="submit">Apply</button>
        </form>
        <div className="app-btns">
          <a className="app-btn app-btn-quiet" href={`/api/admin/finance/export?report=project&id=${pid}`}>Download every line (CSV)</a>
        </div>
        {v.lines.length === 0 && (
          <p className="app-muted">This project has no budget lines. They are created from the accepted scope estimate; a job estimated by hand in QuickBooks can have lines added below, or a total budget set under Project details.</p>
        )}
        {(filtered ? [{ code: "", lines: shown, loose: [], price: 0, budget: 0, actual: 0, committed: 0, projected: 0, variance: 0 }] : v.divisions).map((d) => (
          <details className="app-details" key={d.code || "filtered"} open={filtered}>
            <summary>
              <span>{d.code ? `${d.code} ${divisionName(d.code)}` : `${shown.length} matching line${shown.length === 1 ? "" : "s"}`}{d.code ? <><br /><small>{usd(d.actual)} spent of {usd(d.budget)} budget, {usd(d.projected)} projected</small></> : null}</span>
              {d.code ? <span className={`app-badge ${d.variance < 0 ? "app-badge-bad" : "app-badge-good"}`}>{d.variance < 0 ? `${usd(-d.variance)} over` : `${usd(d.variance)} under`}</span> : null}
            </summary>
            {d.lines.filter((l) => !filtered || shownIds.has(l.id)).map((l) => (
              <details className="app-details" key={l.id}>
                <summary>
                  <span>{l.title}<br /><small>{l.costCode ?? `Division ${l.division}`}{l.quantity !== null ? `, ${l.quantity} ${l.unit ?? ""}` : ""}{l.vendorName ? `, ${l.vendorName}` : ""}</small></span>
                  <span className="fd-flags">{l.flags.map((f) => <FlagBadge key={f} flag={f} />)}</span>
                </summary>
                <div className="fd-grid">
                  <Stat label="Charged to client" value={usd(l.price, true)} />
                  <Stat label="Original budget" value={usd(l.originalCost, true)} />
                  <Stat label="Revised budget" value={usd(l.budget, true)} />
                  <Stat label="Projected cost" value={usd(l.projected, true)} note={l.projectedEntry === null ? "Worked out" : "As entered"} />
                  <Stat label="Actual cost" value={usd(l.actual, true)} note={`${usd(l.paid, true)} paid`} />
                  <Stat label="Committed, unpaid" value={usd(l.committed + l.unpaid, true)} note={`${usd(l.unpaid, true)} billed, ${usd(l.committed, true)} on order`} />
                  <Stat label="Estimated remaining" value={usd(l.remaining, true)} />
                  <Stat label="Budget variance" value={usd(l.variance, true)} note={l.variancePct === null ? undefined : `${l.variancePct.toFixed(1)}%`} tone={l.variance !== null && l.variance < 0 ? "bad" : l.variance !== null && l.variance > 0 ? "good" : undefined} />
                  <Stat label="Projected profit" value={usd(l.projectedProfit, true)} note={pct(l.projectedMarginPct)} tone={l.projectedProfit < 0 ? "bad" : undefined} />
                  <Stat label="Actual profit" value={l.actualProfit === null ? "When complete" : usd(l.actualProfit, true)} note={l.actualProfit === null ? undefined : pct(l.actualMarginPct)} />
                  <Stat label="Scheduled" value={l.startsOn ? day(l.startsOn) : "No start date"} note={l.endsOn ? `to ${day(l.endsOn)}` : undefined} />
                  <Stat label="Payment status" value={l.actual === 0 && l.committed === 0 ? "Nothing billed" : l.unpaid > 0 ? "Bills unpaid" : l.committed > 0 ? "On order" : "Paid"} />
                </div>
                {l.scope ? <p className="app-muted">{l.scope}</p> : null}
                {l.costs.length > 0 && <CostList costs={l.costs} />}
                <form action={saveBudgetLine} className="fd-form">
                  <input type="hidden" name="projectId" value={pid} /><input type="hidden" name="id" value={l.id} />
                  <Field label="Revised budget" name="revisedCost" value={l.revisedCost} hint="Blank keeps the original" />
                  <Field label="Projected cost" name="projectedCost" value={l.projectedEntry} hint="Blank works it out" />
                  <label className="app-label">Contractor or vendor
                    <select className="app-input" name="vendorId" defaultValue={l.vendorId ?? ""}>
                      <option value="">Not assigned</option>
                      {vendors.map((x) => <option key={x.qbo_id} value={x.qbo_id}>{x.display_name}</option>)}
                    </select>
                  </label>
                  <label className="app-label">Status
                    <select className="app-input" name="progress" defaultValue={l.progress}>
                      <option value="upcoming">Upcoming</option><option value="in_progress">In progress</option><option value="complete">Complete</option>
                    </select>
                  </label>
                  <Field label="Start" name="startsOn" type="date" value={l.startsOn} />
                  <Field label="Finish" name="endsOn" type="date" value={l.endsOn} />
                  <button className="app-btn app-btn-primary" type="submit">Save line</button>
                </form>
              </details>
            ))}
            {d.loose.length > 0 && (
              <>
                <p className="app-muted">In this division, not on one line yet:</p>
                <CostList costs={d.loose} />
              </>
            )}
          </details>
        ))}
        <details className="app-details">
          <summary><span>Add a budget line</span></summary>
          <form action={addBudgetLine} className="fd-form">
            <input type="hidden" name="projectId" value={pid} />
            <Field label="Name" name="title" wide />
            <label className="app-label">Division
              <select className="app-input" name="division" defaultValue="01">{DIVISIONS.map((x) => <option key={x.code} value={x.code}>{x.code} {x.name}</option>)}</select>
            </label>
            <Field label="Cost code" name="costCode" hint="For example 06-20-26" />
            <Field label="Quantity" name="quantity" />
            <Field label="Unit" name="unit" />
            <Field label="Charged to client" name="price" />
            <Field label="Budgeted cost" name="originalCost" />
            <label className="app-label fd-wide"><input type="checkbox" name="internal" /> P5&apos;s own labor, management, administration or accounting</label>
            <button className="app-btn app-btn-primary" type="submit">Add line</button>
          </form>
        </details>
      </section>

      <section className="app-card">
        <h2>Costs not on a budget line</h2>
        {v.unassigned.length === 0 ? (
          <p className="app-muted">Every cost QuickBooks holds for this project is on a line.</p>
        ) : (
          <>
            <p>{usd(v.unassigned.reduce((a, c) => a + c.paid + c.unpaid + c.committed, 0), true)} is on this project in QuickBooks and no line claims it. It counts in the project totals; choose its line to see it there.</p>
            {v.unassigned.map((c) => (
              <details className="app-details" key={c.key}>
                <summary><span>{usd(c.amount, true)} {c.vendor ?? ""}<br /><small>{day(c.date)}, {c.description ?? c.itemName ?? c.accountName ?? "No description"}</small></span></summary>
                <CostList costs={[c]} />
                {lineOptions.length > 0 && (
                  <form action={assignCost} className="fd-form">
                    <input type="hidden" name="projectId" value={pid} /><input type="hidden" name="key" value={c.key} />
                    <label className="app-label fd-wide">Budget line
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
          </>
        )}
      </section>

      <section className="app-card">
        <h2>Project details</h2>
        <details className="app-details">
          <summary><span>Contract, targets and dates</span></summary>
          <form action={saveProjectBasics} className="fd-form">
            <input type="hidden" name="projectId" value={pid} />
            <Field label="Original contract" name="contract" value={h.contract} hint="Set from the accepted estimate" />
            <Field label="Total budget" name="originalBudget" value={h.currentBudget || h.originalBudget} hint="Used when there are no budget lines" />
            <label className="app-label">Status
              <select className="app-input" name="status" defaultValue={h.status}>{STATUSES.map((s) => <option key={s}>{s}</option>)}</select>
            </label>
            <label className="app-label">Company
              <select className="app-input" name="division" defaultValue={h.division}>{BRANDS.map((s) => <option key={s}>{s}</option>)}</select>
            </label>
            <Field label="Project type" name="projectType" value={h.projectType} />
            <Field label="Cost still to come" name="etc" value={h.etc} hint="Only used with no budget lines" />
            <Field label="Planned start" name="plannedStart" type="date" value={h.plannedStart} />
            <Field label="Planned completion" name="plannedCompletion" type="date" value={h.plannedCompletion} />
            <Field label="Gross target %" name="targetGrossPct" value={h.targetGrossPct} />
            <Field label="Net target %" name="targetNetPct" value={h.targetNetPct} />
            <Field label="Company cost % of price" name="otherCostPct" value={h.otherCostRate === null ? null : Math.round(h.otherCostRate * 10000) / 100} hint="Blank uses the company overhead rate" />
            <button className="app-btn app-btn-primary" type="submit">Save project</button>
          </form>
        </details>
      </section>
    </main>
  );
}
