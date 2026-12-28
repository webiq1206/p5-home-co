import { requireFinanceViewer } from "../../page-access.ts";
/**
 * Client Funding (S55, S56): whether each project is paying for itself.
 *
 * The governing rule is that P5 should not finance a client's project with
 * unrestricted company cash. Red means it currently is.
 */

import Link from "next/link";
import { LiveBooks } from "../projects/LiveBooks.tsx";
import { checkDatabase } from "../../../lib/db.ts";
import { fundingBoard } from "../modules.ts";
import { money } from "../queries.ts";

export const dynamic = "force-dynamic";

export default async function FundingPage() {
  await requireFinanceViewer();
  const db = await checkDatabase();
  if (!db.ok) {
    return (
      <main className="admin-main">
        <h1 className="admin-h1">Client Funding</h1>
        <div className="admin-notice admin-notice-error">
          <strong>Database unavailable</strong>
          {db.detail}
        </div>
      </main>
    );
  }

  const projects = await fundingBoard();
  const red = projects.filter((p) => p.status === "red");
  const totalDraw = projects.reduce((sum, p) => sum + Math.round((p.recommendedDraw ?? 0) * 100), 0) / 100;
  const review = projects.filter(p => p.issue);

  return (
    <main className="admin-main">
      <LiveBooks budgets />
      <h1 className="admin-h1">Client Funding</h1>
      <p className="admin-sub">
        Open contracts only. Job cash equals customer payments received less job costs paid.
        Draw estimates cover unpaid bills, open orders and any cash buffer. Future work may need more funding.
      </p>

      <div className="fin-hero">
        <div className={`admin-stat ${red.length ? "fin-negative" : ""}`}>
          <span>Underfunded</span>
          <b>{red.length}</b>
        </div>
        <div className="admin-stat">
          <span>Estimated draws</span>
          <b>{review.length && review.length === projects.length ? "Needs review" : money(totalDraw)}</b>
          {review.length > 0 && <small>Excludes {review.length} awaiting review</small>}
        </div>
        <div className="admin-stat">
          <span>Active projects</span>
          <b>{projects.length}</b>
        </div>
      </div>

      {red.length > 0 && (
        <div className="admin-notice admin-notice-error">
          <strong>{red.length} project{red.length === 1 ? "" : "s"} need client funding</strong>
          Company cash is currently carrying work that the client has not yet paid for.
        </div>
      )}

      <section className="fin-section">
        {projects.length === 0 ? (
          <div className="admin-empty">
            <h2>No active projects</h2>
            <p>Funding status appears here once projects exist and are linked to QuickBooks.</p>
          </div>
        ) : (
          projects.map((p) => (
            <article
              key={p.id}
              className={
                p.status === "red"
                  ? "lead-card lead-card-critical"
                  : p.status === "yellow" || p.status === "review"
                    ? "lead-card lead-card-warn"
                    : "lead-card"
              }
            >
              <div className="lead-top">
                <h3 className="lead-name">
                  <Link href={"/admin/finance/projects/" + p.id}>{p.p5Id} · {p.name}</Link>
                </h3>
                <span
                  className={`fin-chip ${
                    p.status === "red"
                      ? "fin-chip-critical"
                      : p.status === "yellow" || p.status === "review"
                        ? "fin-chip-warning"
                        : "fin-chip-green"
                  }`}
                >
                  {p.status === "review" ? "CHECK JOB" : p.status === "red"
                    ? "FUNDING REQUIRED"
                    : p.status === "yellow"
                      ? "SHORTAGE APPROACHING"
                      : "RECORDED NEEDS COVERED"}
                </span>
              </div>

              <div className="fin-hero">
                <div className="admin-stat">
                  <span>Collected</span>
                  <b>{money(p.collected)}</b>
                </div>
                <div className="admin-stat">
                  <span>Spent</span>
                  <b>{money(p.consumed)}</b>
                </div>
                <div className={`admin-stat ${p.available < 0 ? "fin-negative" : ""}`}>
                  <span>Project cash held</span>
                  <b>{money(p.available)}</b>
                </div>
                <div className="admin-stat">
                  <span>Bills, orders and buffer</span>
                  <b>{money(p.nearTermRequirement)}</b>
                </div>
                <div className="admin-stat">
                  <span>Estimated draw</span>
                  <b>{p.recommendedDraw === null ? "Needs review" : money(p.recommendedDraw)}</b>
                </div>
                <div className="admin-stat">
                  <span>All job costs still to pay</span>
                  <b>{p.remainingCost === null ? "Needs review" : money(p.remainingCost)}</b>
                </div>
              </div>

              <p className="lead-why">
                Remaining costs include unpaid bills, orders and future work in the job budget. They may include internal labor covered by payroll.
              </p>
              {p.issue && <p className="lead-why">{p.issue}</p>}
              {p.unrecorded.length > 0 && <p className="lead-why">{p.unrecorded.join(" ")}</p>}

              {p.contractStructureReview && (
                <p className="lead-why lead-why-critical">
                  Recorded needs exceed the amount left to bill. Check unpaid invoices and approved changes before requesting another payment.
                </p>
              )}
            </article>
          ))
        )}
      </section>
    </main>
  );
}
