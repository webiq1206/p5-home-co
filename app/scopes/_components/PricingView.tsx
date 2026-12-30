"use client";

/**
 * Internal pricing review. Shows every line's link to its phase, division,
 * task, QuickBooks item, quantity, unit, rate and total, with internal cost
 * and margin kept on this screen only. The customer estimate in QuickBooks
 * carries descriptions, quantities and selling prices, never costs.
 */

import { divisionLabel, groupByPhaseDivision, phaseName } from "../../lib/scopes/divisions.ts";
import JobPricingTerms from "./JobPricingTerms.tsx";
import EstimatePdfs from "./EstimatePdfs.tsx";
import Link from "next/link";

import { internalMarginLabel } from "../../lib/scopes/lineCost.ts";
import { api, money, type Workspace } from "./client.ts";

const BASIS: Record<string, string> = {
  "project-service": "Project service",
  "project-service-credit": "Credit",
  "cost-book": "Cost book",
  "written-quote": "Written quote",
  "internal-labor": "P5 labor",
  allowance: "Allowance",
  percentage: "Percentage",
  "trip-charge": "Trip charge",
  "site-estimate": "Website estimate",
};

export default function PricingView({ ws, onDetails, onWorkspace }: { ws: Workspace; onWorkspace:(value:Workspace)=>void; onDetails: () => void }) {
  const p = ws.pricing;
  // Scopes-only accounts see customer prices, never internal cost, margin or markup.
  const internal = ws.viewer.internal;
  const base = p.lines.filter((l) => !l.optional);
  const optional = p.lines.filter((l) => l.optional);
  const blocking = p.issues.filter((i) => i.blocking);
  const taskTitle = (id: string) => ws.doc.tasks.find((t) => t.id === id)?.title ?? id;

  return (
    <div className="sc-pricing">
      <section className="sc-card">
        <h2 className="sc-h2">Pricing summary</h2>
        {ws.priceLock?.needsReprice && (
          <div className="sc-alert sc-alert-warn">
            <b>Saved price kept.</b> {ws.priceLock.message}
            {ws.viewer.canManagePricing ? (
              <p>
                <button
                  type="button"
                  className="sc-btn sc-btn-primary"
                  onClick={async () => {
                    const { workspace } = await api<{ workspace: Workspace }>(`/api/scopes/${ws.project.id}/scope`, {
                      method: "POST",
                      json: { action: "reprice" },
                    });
                    onWorkspace(workspace);
                  }}
                >
                  Reprice this scope
                </button>
              </p>
            ) : (
              <p>An administrator or owner must reprice it.</p>
            )}
          </div>
        )}
        <dl className="sc-totals">
          <div><dt>Base estimate</dt><dd>{money(p.totals.basePrice)}</dd></div>
          <div><dt>Optional upgrades (separate)</dt><dd>{money(p.totals.optionalPrice)}</dd></div>
          <div><dt>P5 labor hours</dt><dd>{p.totals.laborHours}</dd></div>
        </dl>
        <EstimatePdfs ws={ws} />
        {internal && <ProfitPanel ws={ws} />}
        {ws.viewer.canManagePricing && ws.doc.pricingVersion && !ws.estimate && <JobPricingTerms key={ws.version?.id} ws={ws} onSave={onWorkspace}/>}
        {internal && <ClassPolicy ws={ws} />}
        {blocking.length > 0 && (
          <div className="sc-alert sc-alert-warn">
            <b>{blocking.length} pricing item{blocking.length === 1 ? "" : "s"} still open.</b>{" "}
            <button type="button" className="sc-link" onClick={onDetails}>Complete details</button>
            <ul className="sc-plain">{blocking.slice(0, 8).map((i) => (
              <li key={i.key}>
                {i.message}
                {internal && i.lineIds?.length ? (
                  <span>{" "}{i.lineIds.map((id) => {
                    const line = p.lines.find((l) => l.id === id);
                    return <a key={id} className="sc-link" href={`#cost-line-${id}`}>{(line?.title || line?.description || "Open the cost")}</a>;
                  })}</span>
                ) : null}
              </li>
            ))}</ul>
          </div>
        )}
      </section>

      {[["Base estimate", base], ["Optional upgrades, not in the base total", optional]].map(([title, lines]) =>
        (lines as typeof base).length ? (
          <section key={title as string} className="sc-card">
            <h2 className="sc-h2">{title as string}</h2>
            {groupByPhaseDivision(lines as typeof base).map((g) => (
              <div key={g.phase} className="sc-phase">
                <h3 className="sc-h3">{phaseName(g.phase)}</h3>
                {g.divisions.map((d) => (
                  <div key={d.code} className="sc-division">
                    <h4 className="sc-h4">Division {divisionLabel(d.code)}</h4>
                    <ul className="sc-lines">
                      {d.items.map((l) => {
                        const code = l.bookCode || l.sku || ws.doc.tasks.find((t) => t.id === l.taskId)?.costCode || null;
                        const supplied = l.id.endsWith(":fixture") && ws.doc.tasks.find((t) => t.id === l.taskId)?.clientSuppliedFixture === true;
                        const costLabel = !internal ? "" : internalMarginLabel(l) === "in overhead"
                          ? `${money(l.cost ?? 0)} (cost in overhead)`
                          : l.cost === null ? "unknown" : money(l.cost);
                        const costHref = l.basis === "internal-labor" || (l.cost === null && l.basis === "cost-book") ? "/scopes/settings#p5-labor-cost" : null;
                        return (
                        <li key={l.id} id={`cost-line-${l.id}`}>
                          <details>
                            <summary>
                              <span className="sc-line-main">
                                <span className="sc-line-name">{l.description}</span>
                                <span className="sc-line-meta">{l.quantity} {l.unit} × {money(l.unitPrice)}{l.allowance ? " · allowance" : ""}</span>
                              </span>
                              <span className="sc-line-price">{money(l.price)}</span>
                            </summary>
                            <div className="sc-line-body">
                              <p className="sc-small sc-muted">{BASIS[l.basis]} · task: {taskTitle(l.taskId)}</p>
                              <p className="sc-small sc-muted">{l.source}</p>
                              {l.notes.map((n, i) => <p key={i} className="sc-small sc-muted">{n}</p>)}
                              {internal && code && <p className="sc-small sc-muted">Cost book code: {code}</p>}
                              <p className="sc-small sc-muted">QuickBooks item: {l.item}{internal ? ` · P5 cost: ${costLabel}` : ""}</p>
                              {internal && l.cost === null && (
                                <p className="sc-small">{costHref ? <a className="sc-link" href={costHref}>Enter this cost</a> : "Enter this cost in Details."}</p>
                              )}
                              {internal && l.id.endsWith(":fixture") && (
                                <label className="sc-check">
                                  <input
                                    type="checkbox"
                                    checked={supplied}
                                    onChange={async (event) => {
                                      const { workspace } = await api<{ workspace: Workspace }>(`/api/scopes/${ws.project.id}/scope`, {
                                        method: "POST",
                                        json: { action: "edit", ops: [{ op: "fixture-supplied", taskId: l.taskId, supplied: event.target.checked }] },
                                      });
                                      onWorkspace(workspace);
                                    }}
                                  />
                                  Owner/client-supplied fixture
                                </label>
                              )}
                            </div>
                          </details>
                        </li>
                        );
                      })}
                    </ul>
                  </div>
                ))}
              </div>
            ))}
          </section>
        ) : null,
      )}

      {!p.lines.length && (
        <section className="sc-card">
          <p className="sc-muted">No priced lines yet. Confirmed, approved work with a cost book match, a quote or P5 labor hours appears here.</p>
        </section>
      )}
    </div>
  );
}

function ClassPolicy({ ws }: { ws: Workspace }) {
  const policy = ws.pricing.policy;
  if (!policy.jobClassLabel) return null;
  const pct = (n: number) => `${Math.round(n * 1000) / 10}%`;
  const release = policy.pricingRelease?.version ?? policy.costBookVersion;
  return (
    <p className="sc-small">
      Release {release}. Job class {policy.jobClassLabel}: overhead {pct(policy.overheadRate)}, profit target {pct(policy.profitRate)}, reserve {pct(policy.contingencyRate)}
      {policy.grossTarget != null ? `, gross target ${pct(policy.grossTarget)}` : ""}.
      The price is the highest of the net minimum, the category gross-margin price, the visit minimum and a protected price.
      {policy.minimumNet != null ? ` Net does not go below ${pct(policy.minimumNet)}.` : ""}
      {policy.policyApplied === false ? " The line prices are not the class price yet, because a cost is still unknown." : ""}
    </p>
  );
}

const STATUS: Record<string, { label: string; tone: string; line: string }> = {
  "on-target": { label: "On target", tone: "good", line: "This estimate meets the profit target." },
  high: { label: "Above target", tone: "good", line: "This estimate is well above the profit target." },
  thin: { label: "Thin", tone: "warn", line: "This estimate makes money but less than the profit target." },
  below: { label: "Below target", tone: "bad", line: "This estimate does not return enough profit." },
};
const pct = (n: number) => `${Math.round(n * 1000) / 10}%`;

/** Cost, margin and profit for employees: what the job costs, what the business keeps, and whether that meets the target. */
function ProfitPanel({ ws }: { ws: Workspace }) {
  const t = ws.pricing.totals;
  const policy = ws.pricing.policy;
  if (!ws.pricing.lines.length) return null;

  if (!t.profit || t.baseCost === null) {
    const gaps = t.costGaps;
    const reasons = [
      gaps?.laborHours ? `P5's own cost per labor hour is not set, so ${gaps.laborHours} labor hours have no cost` : "",
      gaps?.lines ? `${gaps.lines} line${gaps.lines === 1 ? " has" : "s have"} no cost yet` : "",
    ].filter(Boolean);
    return (
      <div className="sc-profit sc-profit-warn">
        <h3 className="sc-h4">Cost and margin cannot be worked out yet</h3>
        <p>{reasons.length ? `${reasons.join(", and ")}.` : "Some costs are not known yet."}</p>
        {gaps?.laborHours ? (
          <p>
            {ws.viewer.canManagePricing ? (
              <Link className="sc-btn sc-btn-primary" href="/scopes/settings">Enter P5&apos;s cost per labor hour</Link>
            ) : (
              "An administrator can enter it under Pricing setup."
            )}
          </p>
        ) : null}
        <p className="sc-small sc-muted">
          This is what an hour of P5 crew time costs the company: wages, payroll taxes, workers&apos; compensation and benefits. It is entered once and used on every estimate.
        </p>
      </div>
    );
  }

  const s = STATUS[t.profit.status];
  return (
    <div className={`sc-profit sc-profit-${s.tone}`}>
      <div className="sc-row-between">
        <h3 className="sc-h4">Profit check</h3>
        <span className={`sc-pill sc-pill-${s.tone === "good" ? "ready" : s.tone === "warn" ? "needs_information" : "est-declined"}`}>{s.label}</span>
      </div>
      <p>
        {t.profit.ownerLabor?.netAfterAllOwnerPay !== undefined
          ? <>{s.line} After every cost, all owner pay included, this job leaves <b>{money(t.profit.ownerLabor.netAfterAllOwnerPay)}</b> ({pct(t.profit.ownerLabor.marginAfterAllOwnerPay ?? 0)} of the price) against a target of {pct(t.profit.targetNetMargin)}. Counting owner pay only for our hours on this job, it leaves {money(t.profit.netProfit)} ({pct(t.profit.netMargin)}).</>
          : <>{s.line} Expected profit is <b>{money(t.profit.netProfit)}</b> ({pct(t.profit.netMargin)} of the price) against a target of {pct(t.profit.targetNetMargin)}.</>}
      </p>
      <dl className="sc-ledger">
        <div><dt>Base estimate</dt><dd>{money(t.basePrice)}</dd></div>
        <div><dt>Direct cost (materials, trades, P5 labor{t.profit.ownerLabor ? `, and our own ${t.profit.ownerLabor.hours} hours at ${money(t.profit.ownerLabor.cost)}` : ""})</dt><dd>− {money(t.baseCost)}</dd></div>
        <div className="sc-ledger-sum"><dt>Gross profit ({t.margin === null ? "" : pct(t.margin)} gross margin)</dt><dd>{money(t.profit.grossProfit)}</dd></div>
        <div><dt>{t.profit.overheadRate === undefined ? `Overhead (${pct(policy.overheadRate)} of the price)` : `Overhead without owner salaries (${pct(t.profit.overheadRate)} of the price)`}</dt><dd>− {money(t.profit.overhead)}</dd></div>
        <div><dt>Reserve for surprises ({pct(policy.contingencyRate)} of marked-up cost)</dt><dd>− {money(t.profit.reserve)}</dd></div>
        <div className="sc-ledger-sum"><dt>{t.profit.ownerLabor?.netAfterAllOwnerPay !== undefined ? "Profit on this job" : "Expected profit"}</dt><dd>{money(t.profit.netProfit)}</dd></div>
        {t.profit.ownerLabor?.netAfterAllOwnerPay !== undefined && <>
          <div><dt>Owner pay these hours do not carry (rest of this job&apos;s share)</dt><dd>− {money(t.profit.ownerLabor.notOnJob ?? 0)}</dd></div>
          <div className="sc-ledger-sum"><dt>Left after all owner pay ({pct(t.profit.ownerLabor.marginAfterAllOwnerPay ?? 0)})</dt><dd>{money(t.profit.ownerLabor.netAfterAllOwnerPay)}</dd></div>
        </>}
      </dl>
      {t.profit.notes.length > 0 && <ul className="sc-plain">{t.profit.notes.map((n, i) => <li key={i}>{n}</li>)}</ul>}
      <p className="sc-small sc-muted">
        Marked-up lines: price = direct cost × (1 + {Math.round(policy.contingencyRate * 100)}% reserve) ÷ (1 − {Math.round(policy.overheadRate * 100)}% overhead − {Math.round(policy.profitRate * 100)}% profit). Cost book: {policy.costBookSource}, {policy.finishTier} tier. P5 labor is billed at ${policy.laborRate}/hour as is, with no markup. The reserve is kept as extra profit when nothing goes wrong.
      </p>
    </div>
  );
}
