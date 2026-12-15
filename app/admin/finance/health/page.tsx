/**
 * Automation health (S176): integration states, sync history, the QuickBooks
 * connection itself. No silent failures - if it broke, it shows here and in
 * the attention queue.
 */

import Link from "next/link";

import { getSessionUser } from "../../../lib/auth.ts";
import { checkDatabase } from "../../../lib/db.ts";
import { isQboConfigured, isQboConnected } from "../../../lib/finance/qbo/oauth.ts";
import { syncNow } from "../actions.ts";
import { healthBoard } from "../queries.ts";
import { driveStatus } from "../../../lib/scopes/drive.ts";
import HubSpotArchiveReview from "./HubSpotArchiveReview.tsx";
import HubSpotLeadReview from "./HubSpotLeadReview.tsx";
import InboxDiagnostics from "./InboxDiagnostics.tsx";
import AppTabs, { pickTab } from "../../AppTabs.tsx";

export const dynamic = "force-dynamic";

type Search = { tab?: string; drive?:string };
const driveFeedback:Record<string,string>={
  connected:"Connection saved. Set up each project in Portal access.",
  expired:"The sign-in expired or started in another browser. Start again here in the same browser.",
  denied:"Google Drive access was not granted. Choose Connect Google Drive and allow the requested file access.",
  "no-folder":"That account cannot access the private P5 Client Portal folder. Connect with hello@p5homeco.com and check folder sharing.",
  failed:"P5 couldn’t verify the connection. Choose Connect Google Drive and approve file access with hello@p5homeco.com."
};

export default async function HealthPage({ searchParams }: { searchParams: Promise<Search> }) {
  const search = await searchParams;
  const db = await checkDatabase();
  if (!db.ok) {
    return (
      <main className="admin-main">
        <h1 className="admin-h1">Automation health</h1>
        <div className="admin-notice admin-notice-error">
          <strong>Database unavailable</strong>
          {db.detail}
        </div>
      </main>
    );
  }

  const user = await getSessionUser();
  const [{ integrations, syncRuns, connection, writeConflicts }, configured, connected] =
    await Promise.all([healthBoard(), isQboConfigured(), isQboConnected()]);
  const drive = await driveStatus().catch(() => null);
  const failing = integrations.filter((i) => i.state === "degraded" || i.state === "failed").length + writeConflicts.length;
  const tabs = [{ id: "connections", label: "Connections" }, { id: "activity", label: "Activity", count: failing }, { id: "checks", label: "Checks" }];
  const tab = pickTab(tabs, search.tab);

  return (
    <main className="admin-main">
      <h1 className="admin-h1">System health</h1>
      <p className="admin-sub">
        Is everything connected and running? What is connected, what ran last, and the checks an administrator can make.
      </p>

      <AppTabs base="/admin/finance/health" tabs={tabs} current={tab} label="Sections of system health" />

      {tab === "checks" && <>
      {user?.role === "administrator" && <InboxDiagnostics />}

      <HubSpotArchiveReview />
      <HubSpotLeadReview canCorrect={user?.role === "administrator"} />
      </>}

      {tab === "connections" && <>
      <section className="fin-section">
        <h2>QuickBooks connection</h2>
        {connected ? (
          <div className="lead-ok">
            Connected to realm {connection?.realm_id}. Refresh token valid until{" "}
            {connection && new Date(connection.refresh_expires_at).toLocaleDateString()}.
          </div>
        ) : (
          <div className="admin-notice">
            <strong>Not connected</strong>
            {configured
              ? "Credentials are configured. An administrator can connect QuickBooks now."
              : "Set QBO_CLIENT_ID, QBO_CLIENT_SECRET and QBO_TOKEN_KEY in the environment first."}
          </div>
        )}
        <div className="lead-actions">
          {user?.role === "administrator" && configured && (
            /* Full-page navigation; the route redirects to Intuit's consent screen. */
            <a className="lead-action lead-action-primary" href="/api/qbo/connect">
              {connected ? "Reconnect QuickBooks" : "Connect QuickBooks"}
            </a>
          )}
          {connected && (
            <form action={syncNow}>
              <button className="lead-action" type="submit">Sync now</button>
            </form>
          )}
        </div>
        {/* Disconnecting is deliberately a link to the public instructions
            rather than a button here: it is done from inside QuickBooks, and
            what happens to already-synced records is worth reading first. */}
        <p className="fin-footnote">
          <Link href="/legal/quickbooks-disconnect">How to disconnect QuickBooks</Link>{" "}
          - both routes out, and what happens to records already synced.
        </p>
      </section>

      {drive?.on && (
        <section className="fin-section">
          <h2>Google Drive client folders</h2>
          {search.drive && Object.hasOwn(driveFeedback,search.drive) && (search.drive!=="connected"||drive.mode) &&
           <p role="status" className="admin-notice">{driveFeedback[search.drive]}</p>}
          {drive.mode ? (
            <div className="lead-ok">
              Connected{drive.account ? ` as ${drive.account}` : ""}. Use Portal access to set up private photo and document folders. Files with public link access are excluded.
            </div>
          ) : (
            <div className="admin-notice">
              <strong>Not connected</strong>
              {drive.canConnect
                ? "Use hello@p5homeco.com to connect the private P5 Client Portal folder. Files stay on the site until then."
                : "Google sign-in is not set up on this site yet, so Drive cannot be connected."}
            </div>
          )}
          <div className="lead-actions">
            {user?.role === "administrator" && drive.canConnect && (
              /* Full-page navigation; the route redirects to Google's consent screen. */
              <a className="lead-action lead-action-primary" href="/api/drive/connect">
                {drive.mode === "account" ? "Reconnect Google Drive" : "Connect Google Drive"}
              </a>
            )}
            <a className="lead-action" href={drive.parentUrl} target="_blank" rel="noreferrer">Open internal project archive</a>
            <Link className="lead-action" href="/admin/finance/portal">Portal access</Link>
          </div>
        </section>
      )}

      </>}

      {tab === "activity" && <>
      <section className="fin-section">
        <h2>Integrations</h2>
        <div className="fin-table-wrap">
          <table className="fin-table">
            <thead>
              <tr><th>Integration</th><th>State</th><th>Last success</th><th>Records</th><th>Last error</th></tr>
            </thead>
            <tbody>
              {integrations.map((i) => (
                <tr key={i.name}>
                  <td>{i.name}</td>
                  <td>
                    <span
                      className={`fin-chip ${
                        i.state === "connected"
                          ? "fin-chip-green"
                          : i.state === "degraded" || i.state === "failed"
                            ? "fin-chip-critical"
                            : "fin-chip-info"
                      }`}
                    >
                      {i.state}
                    </span>
                  </td>
                  <td>{i.last_success_at ? new Date(i.last_success_at).toLocaleString() : "-"}</td>
                  <td>{i.records_processed}</td>
                  <td>{i.last_error ?? "-"}</td>
                </tr>
              ))}
              {integrations.length === 0 && (
                <tr><td colSpan={5}>No integrations registered yet.</td></tr>
              )}
            </tbody>
          </table>
        </div>
      </section>

      <section className="fin-section">
        <h2>Recent sync runs</h2>
        <div className="fin-table-wrap">
          <table className="fin-table">
            <thead>
              <tr><th>Started</th><th>Status</th><th>Trigger</th><th>Error</th></tr>
            </thead>
            <tbody>
              {syncRuns.map((r) => (
                <tr key={r.id}>
                  <td>{new Date(r.started_at).toLocaleString()}</td>
                  <td>
                    <span className={`fin-chip ${r.status === "succeeded" ? "fin-chip-green" : r.status === "failed" ? "fin-chip-critical" : "fin-chip-info"}`}>
                      {r.status}
                    </span>
                  </td>
                  <td>{r.trigger}</td>
                  <td>{r.error ?? "-"}</td>
                </tr>
              ))}
              {syncRuns.length === 0 && <tr><td colSpan={4}>No sync runs yet.</td></tr>}
            </tbody>
          </table>
        </div>
      </section>

      <section className="fin-section">
        <h2>QuickBooks write conflicts</h2>
        {writeConflicts.length === 0 ? (
          <p className="fin-footnote">
            Every write to QuickBooks has resolved. Nothing is stuck.
          </p>
        ) : (
          <>
            <div className="admin-notice admin-notice-error">
              <strong>
                {writeConflicts.length} write{writeConflicts.length === 1 ? "" : "s"} did not
                resolve
              </strong>
              A write marked <em>needs review</em> may or may not have reached QuickBooks.
              Check the company file before retrying. Retrying blindly is how one bill
              becomes two payments.
            </div>
            <div className="fin-table-wrap">
              <table className="fin-table">
                <thead>
                  <tr>
                    <th>Raised</th><th>Record</th><th>Status</th><th>Tries</th><th>Error</th>
                  </tr>
                </thead>
                <tbody>
                  {writeConflicts.map((w) => (
                    <tr key={w.id}>
                      <td>{new Date(w.created_at).toLocaleString()}</td>
                      <td>{w.entity} ({w.operation})</td>
                      <td>
                        <span
                          className={`fin-chip ${
                            w.status === "needs_review"
                              ? "fin-chip-critical"
                              : "fin-chip-warning"
                          }`}
                        >
                          {w.status === "needs_review" ? "needs review" : w.status}
                        </span>
                      </td>
                      <td>{w.attempts}</td>
                      <td>{w.last_error ?? "-"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </section>
      </>}
    </main>
  );
}
