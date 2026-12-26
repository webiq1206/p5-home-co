import { requireFinanceViewer } from "../../page-access.ts";
/**
 * Needs Your Attention: the finance home screen (S149, S213).
 *
 * Every item states what happened, why it matters, the amount, the due date
 * and a recommended action. Notes stay in the audit log. Only a source check
 * can clear a financial alert.
 */

import Link from "next/link";
import { checkDatabase } from "../../../lib/db.ts";
import { isQboConnected } from "../../../lib/finance/qbo/oauth.ts";
import { noteAttentionItem, runDailyNow, refreshJobAlerts } from "../actions.ts";
import RefreshAlerts from "../RefreshAlerts.tsx";
import { getInboxCounts } from "../../../lib/finance/qbo/review.ts";
import { money, openAttention, type AttentionRow } from "../queries.ts";

export const dynamic = "force-dynamic";

function Item({ item }: { item: AttentionRow }) {
  const billId=item.subjectKey?.match(/^bill:(\d{1,30})$/)?.[1];
  const cardClass =
    item.severity === "critical"
      ? "lead-card lead-card-critical"
      : item.severity === "urgent" || item.severity === "warning"
        ? "lead-card lead-card-warn"
        : "lead-card";
  return (
    <article className={cardClass}>
      <div className="lead-top">
        <h3 className="lead-name">{item.title}</h3>
        <span className={`fin-chip fin-chip-${item.severity}`}>{item.severity}</span>
      </div>
      <p className={item.severity === "critical" ? "lead-why lead-why-critical" : "lead-why"}>
        {item.detail}
      </p>
      <div className="lead-meta">
        {item.amount !== null && (
          <div>
            <b>Amount</b>
            {money(item.amount)}
          </div>
        )}
        {item.dueOn && (
          <div>
            <b>Due</b>
            {item.dueOn}
          </div>
        )}
        {item.recommendedAction && (
          <div>
            <b>Recommended</b>
            {item.recommendedAction}
          </div>
        )}
      </div>
      {billId?<a className="lead-action" href={"/admin/finance/cash-forecast?bill="+billId+"#book-review"}>Review this bill</a>:
       item.kind==="ar_overdue"?<a className="lead-action" href="/admin/finance/customers">Check collections</a>:
       item.kind==="write_needs_review"||item.kind==="sync_stale"||item.kind==="integration_failure"?
        <a className="lead-action" href="/admin/finance/health">Check QuickBooks connection and updates</a>:null}
      {item.lastNote&&<p style={{overflowWrap:"anywhere"}}><b>Latest P5 note</b> · {item.lastNote}</p>}
      <details style={{marginTop:12}}><summary style={{minHeight:44,cursor:"pointer"}}>Leave a note for Finance</summary>
      <form action={noteAttentionItem} className="fin-inline-form" style={{ marginTop: 12 }}>
        <input type="hidden" name="id" value={item.id} />
        <label className="lead-field" style={{ flex: 1 }}>
          <span>This keeps the alert open until the next check confirms a fix.</span>
          <input name="note" maxLength={500} required placeholder="What did you check?" />
        </label>
        <button className="lead-action" type="submit">
          Save note in P5
        </button>
      </form></details>
    </article>
  );
}

export default async function AttentionPage() {
  const user = await requireFinanceViewer();
  const db = await checkDatabase();
  if (!db.ok) {
    return (
      <main className="admin-main">
        <h1 className="admin-h1">Needs your attention</h1>
        <div className="admin-notice admin-notice-error">
          <strong>Database unavailable</strong>
          {db.detail}
        </div>
      </main>
    );
  }

  const [items, qboConnected, inbox] = await Promise.all([openAttention(),isQboConnected(),getInboxCounts().catch(()=>null)]);
  const counts = {
    critical: items.filter((i) => i.severity === "critical").length,
    urgent: items.filter((i) => i.severity === "urgent").length,
    warning: items.filter((i) => i.severity === "warning").length,
    info: items.filter((i) => i.severity === "info").length,
  };

  return (
    <main className="admin-main">
      <h1 className="admin-h1">Finance alerts</h1>
      <p className="admin-sub">
        Check your cash and paydays in the CFO dashboard. Review exceptions here by urgency.
      </p>

      <nav className="staff-quick" aria-label="Finance shortcuts">
        <a className="lead-action-primary" href="/admin/finance/cash-forecast">Money Map</a>
        <a href="/admin/finance/cash-forecast#book-review">Review payments{qboConnected&&inbox?" · "+inbox.questions+" quick questions · "+inbox.finance+" with Finance":" · Check sync"}</a>
        <a href="/admin/finance/cash-forecast#cfo-pay">Check owner pay</a>
        <a href="/admin/finance/cash-forecast#advisor">Ask the CFO</a>
        <Link href="/admin/finance/projects" prefetch={false}>Jobs</Link>
        <a href="/admin/finance/customers">Collections</a>
        <a href="/admin/finance/bills">Bills</a>
      </nav>
      {!qboConnected && (
        <div className="admin-notice">
          <strong>QuickBooks is not connected</strong>
          Financial figures cannot sync until an administrator connects
          QuickBooks from the Health page.
        </div>
      )}

      <h2 className="admin-h2">{items.length} open {items.length === 1 ? "alert" : "alerts"}</h2>
      <div className="admin-stats">
        <div className={counts.critical ? "admin-stat admin-stat-alarm" : "admin-stat"}>
          <b>{counts.critical}</b>
          <span>Critical</span>
        </div>
        <div className="admin-stat">
          <b>{counts.urgent}</b>
          <span>Urgent</span>
        </div>
        <div className="admin-stat">
          <b>{counts.warning}</b>
          <span>Warnings</span>
        </div>
        <div className="admin-stat">
          <b>{counts.info}</b>
          <span>Info</span>
        </div>
      </div>

      {qboConnected && (user.role === "administrator" ? <RefreshAlerts /> :
        <p className="admin-sub">The daily check looks for fixes. An administrator can refresh this list sooner.</p>)}
      <details style={{ margin: "16px 0 22px" }}>
        <summary>Other checks and email options</summary>
        <form action={refreshJobAlerts} style={{margin: "12px 0"}}>
          <button type="submit" className="lead-action">Check jobs only</button>
          <p className="fin-footnote">Uses saved figures. Skips QuickBooks sync and email.</p>
        </form>
        <form action={runDailyNow}>
          <p>Runs the full daily workflow. It can send vendor reminders and reports.</p>
          <button className="lead-action" type="submit">Run daily sync and notifications</button>
        </form>
      </details>

      {items.length === 0 ? (
        <div className="admin-empty">
          <h2>No open alerts from the last checks</h2>
          <p>Check the inbox and bank feed separately before relying on balances.</p>
        </div>
      ) : (
        <div className="admin-cards">
          <p className="admin-sub">
            One record can have several alerts. A note never closes an alert. Fix the source and run the checks again.
          </p>
          {(["critical","urgent","warning","info"] as const).map(level=>{
            const group=items.filter(item=>item.severity===level);
            if(!group.length)return null;
            const kinds=Array.from(new Set(group.map(item=>item.kind)));
            return <details key={level} open={level==="critical"||undefined}>
              <summary style={{minHeight:48,cursor:"pointer",padding:"12px 0",fontWeight:650}}>
               {{critical:"Critical",urgent:"Urgent",warning:"Warnings",info:"Information"}[level]} · {group.length}
              </summary>
              {kinds.map(kind=>{
                const rows=group.filter(item=>item.kind===kind);
                return <details key={kind} open={level==="critical"||undefined}>
                 <summary style={{padding:"14px 10px",cursor:"pointer"}}>{kind.replaceAll("_"," ")} · {rows.length}{rows[0].dueOn?" · Earliest due "+rows[0].dueOn:""}</summary>
                 {rows.map(item=><Item key={item.id} item={item}/>)}
                </details>;
              })}
            </details>;
          })}
        </div>
      )}
    </main>
  );
}
