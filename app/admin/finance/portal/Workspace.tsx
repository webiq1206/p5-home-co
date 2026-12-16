import ViewLinks, { type ClientOption } from "./ViewLinks.tsx";
import ProjectList from "./ProjectList.tsx";
import { finishFolders } from "../health/drive-actions.ts";
import { randomUUID } from "node:crypto";
import { query } from "../../../lib/db.ts";
import {
  contactSource,
  projectInfo,
  cabinet,
} from "../../../lib/portal/project.ts";
import { confirmed, displayDate } from "../../../lib/portal/policy.ts";
import { portalRoot } from "../../../lib/portal/files.ts";
import { driveStatus } from "../../../lib/scopes/drive.ts";
import { driveFolderUrl } from "../../../lib/integrations/google-drive.ts";
import { manageProject, invitePortalContact } from "./actions.ts";
const usd = (n: number) =>
  n.toLocaleString("en-US", { style: "currency", currency: "USD" });
const results: Record<string, string> = {
  inactive: "Client preview is unavailable. Check the active contacts for this project.",
  linked:
    "Empty private folders linked. Review any jobs still marked No folder.",
  check:
    "Some folders need review. Check the project number, access and folder contents.",
  nothing: "No new empty project folders qualified for automatic setup.",
  saved: "Saved.",
  notice:
    "Posted to the portal. Check active recipients and mail delivery. One or more notifications could not be sent.",
  drive:
    "Drive connection failed. Check the P5 Drive account, sharing settings and duplicate folders. Use named users only.",
  pair: "Pairing failed. Verify the P5 number and create a fresh code in Cabinet.",
  confirm: "Check the signed terms and reload the latest project.",
  publish:
    "Check the fields and make sure this change hasn’t already been sent.",
  retry: "Couldn’t complete the request. Refresh and try again.",
};
export default async function Workspace({
  id,
  result,
  administrator,
}: {
  administrator: boolean;
  id: number;
  result?: string;
}) {
  const jobs = await query<{
    id: string;
    name: string;
    clients: ClientOption[];
    needs: boolean;
    unanswered: boolean;
    folder: boolean;
  }>(`
 SELECT p.id,p.p5_id||' · '||p.name name, (p.contract_amount<=0 OR b.contract_version IS NULL) needs, b.drive_root IS NOT NULL folder,
 COALESCE((SELECT json_agg(json_build_object('id',c.id::text,'name',c.full_name) ORDER BY c.full_name,c.id)
   FROM portal_contact c WHERE c.kind='client' AND c.project_id=p.id AND c.is_active), '[]'::json) clients,
 EXISTS(SELECT 1 FROM portal_entry e WHERE e.project_id=p.id AND (e.contact_id IS NOT NULL OR e.decision IS NOT NULL)
 AND coalesce(e.decided_at,e.created_at)>coalesce((SELECT max(r.created_at) FROM portal_entry r WHERE r.project_id=p.id AND r.kind='message' AND r.actor_id IS NOT NULL),'-infinity'::timestamptz)) unanswered
 FROM p5_project p LEFT JOIN portal_publication b ON b.project_id=p.id
 WHERE p.status NOT IN ('Closed','Cancelled') OR EXISTS(SELECT 1 FROM portal_contact c WHERE c.project_id=p.id AND c.is_active)
 ORDER BY unanswered DESC,p.p5_id DESC`);
  const drive = await driveStatus();
  const chosen = jobs.find((j) => Number(j.id) === id);
  const data = chosen ? await projectInfo(id) : null;
  const source = data ? await contactSource(id) : null;
  const paired = data?.cabinet_cipher
    ? await cabinet(data.project.p5Id, data.cabinet_cipher)
    : null;
  const hidden = <input type="hidden" name="project" value={id} />;
  const p = data?.project;
  return (
    <section className="fin-section portal-ops" data-keep="">
      {result && Object.hasOwn(results, result) && (
        <div className="admin-notice" role="status">
          {results[result]}
        </div>
      )}
      {chosen ? (
        <a className="ops-return" href="/admin/finance/portal">
          ‹ All client projects
        </a>
      ) : (
        <>
          <h2>Client portals</h2>
          <ProjectList jobs={jobs.map(({ clients, ...job }) => ({
            ...job, assigned: clients.length > 0,
            clients: administrator ? clients : undefined,
          }))} />
          {!drive.mode ? (
            <div className="ops-status">
              <strong>Connect Drive for photos and documents</strong>
              <a href="/admin/finance/health#drive">Review connection</a>
            </div>
          ) : (
            administrator &&
            jobs.some((j) => !j.folder) && (
              <details>
                <summary>Set up empty project folders</summary>
                <p>
                  Match private folders by P5 number. Only active, invoiced jobs
                  without existing access or a previous setup qualify. No
                  invitations are sent.
                </p>
                <form action={finishFolders}>
                  <button className="lead-action">Link matching folders</button>
                </form>
              </details>
            )
          )}
        </>
      )}
      {p && data && (
        <>
          <h3>{chosen?.name}</h3>
          {chosen && administrator && (
            <ViewLinks id={chosen.id} name={chosen.name} clients={chosen.clients} current />
          )}
          <div className="ops-facts">
            <span>
              <strong>
                {data.billingReady
                  ? usd(p.outstandingBalance) + " open"
                  : "Balance pending"}
              </strong>
              {!data.customer
                ? "Check QuickBooks link"
                : data.fresh
                  ? "QuickBooks current"
                  : "Check sync"}
            </span>
            <span>
              <strong>
                {chosen?.clients.length ? "Client active" : "No active client"}
              </strong>
              {source?.conflict
                ? "Check contact details"
                : source?.crm
                  ? "HubSpot matched"
                  : source?.email
                    ? "Email on file"
                    : "Verify recipient"}
            </span>
            <span>
              <strong>
                {data.verified ? "Contract verified" : "Contract hidden"}
              </strong>
              {data.verified ? "Visible to clients" : "Review signed terms"}
            </span>
            <span>
              <strong>{data.drive_root ? "Folder linked" : "No folder"}</strong>
              {drive.mode ? "Drive connected" : "Drive offline"}
            </span>
          </div>
          {!drive.mode && (
            <a className="ops-return" href="/admin/finance/health#drive">
              Review Google Drive connection ›
            </a>
          )}
          {data.invoices.some((i) => i.openBalance > 0 && !i.online) && (
            <p>
              Some open invoices lack online payment. Check payment methods and
              the billing email in QuickBooks. Clients can still download the
              PDF and contact accounting.
            </p>
          )}
          <div className="ops-grid">
            <div>
              <details>
                <summary>Review contract</summary>
                <p>
                  Use the signed price. A deposit, budget or spending limit does
                  not establish the contract total.
                </p>
                <p>
                  Original{" "}
                  {p.contractAmount > 0 ? usd(p.contractAmount) : "missing"} ·
                  Changes {usd(p.approvedChangeOrders)} · Invoiced{" "}
                  {data.billingReady ? usd(p.invoicedToDate) : "pending"}
                </p>
                <a href={"/admin/finance/projects/" + id}>
                  Check project and signed terms
                </a>
                {data.customer &&
                !data.verified &&
                confirmed(
                  p.contractAmount,
                  p.approvedChangeOrders,
                  p.invoicedToDate,
                  true,
                ) ? (
                  <form action={manageProject}>
                    {hidden}
                    <input type="hidden" name="version" value={data.version} />
                    <label>
                      <input type="checkbox" name="checked" required /> I
                      verified the original agreement, signed changes and
                      project match.
                    </label>
                    <button
                      name="action"
                      value="confirm"
                      className="lead-action"
                    >
                      Confirm contract for clients
                    </button>
                  </form>
                ) : !data.verified ? (
                  <p>
                    Resolve the source discrepancy before publishing a contract.
                  </p>
                ) : null}
              </details>
              <details>
                <summary>Files and photos</summary>
                <p>
                  P5 creates a private folder for {p.p5Id} inside{" "}
                  <a href={driveFolderUrl(portalRoot)}>P5 Client Portal</a>.
                  Only files in Client Photos and Client Documents will appear.
                  Add images or PDFs there to publish. Move files out to
                  withdraw them.
                </p>
                {data.drive_root && (
                  <>
                    <a href={driveFolderUrl(data.drive_root)}>
                      Open current project folder
                    </a>
                    <form action={manageProject}>
                      {hidden}
                      <button
                        className="lead-action"
                        name="action"
                        value="detach"
                      >
                        Stop sharing files
                      </button>
                    </form>
                  </>
                )}
                {drive.mode && !data.drive_root && (
                  <form action={manageProject}>
                    {hidden}
                    <label>
                      <input type="checkbox" required name="checked" /> Share
                      only the two dedicated folders for {p.p5Id} with clients
                      invited to this project.
                    </label>
                    <button name="action" value="drive" className="lead-action">
                      Set up private project folders
                    </button>
                  </form>
                )}
              </details>
              <details>
                <summary>Cabinet selections</summary>
                <p>
                  In Boise Cabinet admin, open the matching project, choose
                  Client Portal and enter {p.p5Id}. Copy the pairing code below.
                </p>
                {data.cabinet_cipher && (
                  <form action={manageProject}>
                    {hidden}
                    <p>
                      {paired
                        ? "Connected · " + paired.rows.length + " selections"
                        : "Connection unavailable. Renew the pairing code."}
                    </p>
                    <button
                      className="lead-action"
                      name="action"
                      value="unpair"
                    >
                      Disconnect Cabinet
                    </button>
                  </form>
                )}
                <form action={manageProject}>
                  {hidden}
                  <label className="lead-field">
                    Private pairing code
                    <input
                      type="password"
                      autoComplete="off"
                      name="code"
                      required
                    />
                  </label>
                  <button className="lead-action" name="action" value="pair">
                    Connect Cabinet project
                  </button>
                </form>
              </details>
              <details>
                <summary>Invite a verified client</summary>
                <p>
                  Check the name, email and project. This recipient will see
                  shared files, conversations and billing.
                </p>
                {source?.conflict && (
                  <p>
                    Contact information differs between systems. Verify it
                    before inviting.
                  </p>
                )}
                {source?.phone && <p>Contact phone · {source.phone}</p>}
                <form action={invitePortalContact}>
                  <input type="hidden" name="projectId" value={id} />
                  <input type="hidden" name="kind" value="client" />
                  <label className="lead-field">
                    Name
                    <input
                      name="fullName"
                      required
                      defaultValue={source?.name ?? ""}
                    />
                  </label>
                  <label className="lead-field">
                    Email
                    <input
                      name="email"
                      type="email"
                      required
                      defaultValue={source?.email ?? ""}
                    />
                  </label>
                  <label>
                    <input type="checkbox" name="reviewed" required /> I checked
                    the recipient and all shared information.
                  </label>
                  <button className="lead-action lead-action-primary">
                    Invite and send sign-in link
                  </button>
                </form>
              </details>
            </div>
            <div>
              <details>
                <summary>Messages and updates</summary>
                <form action={manageProject}>
                  {hidden}
                  <input type="hidden" name="key" value={randomUUID()} />
                  <label className="lead-field">
                    Post to this project
                    <select name="kind">
                      <option value="message">Team reply</option>
                      <option value="progress">Progress update</option>
                      <option value="milestone">Upcoming milestone</option>
                      <option value="change">Change for client approval</option>
                    </select>
                  </label>
                  <label className="lead-field">
                    Client-facing message or scope
                    <textarea name="body" required maxLength={4000} rows={3} />
                  </label>
                  <label className="lead-field">
                    Scheduled milestone date only
                    <input type="date" name="date" />
                  </label>
                  <label className="lead-field">
                    For change requests only
                    <select name="order">
                      <option value="">Choose pending change</option>
                      {data.orders
                        .filter((o) => o.status === "pending")
                        .map((o) => (
                          <option key={o.id} value={o.version}>
                            {o.title} · {usd(Number(o.price))}
                          </option>
                        ))}
                    </select>
                  </label>
                  <p>
                    Visible to everyone invited. A client response requires team
                    review before updating finance.
                  </p>
                  <label>
                    <input type="checkbox" name="notify" /> Send an email notice
                    to active clients on this project
                  </label>
                  <button
                    className="lead-action lead-action-primary"
                    name="action"
                    value="publish"
                  >
                    Post to portal
                  </button>
                </form>
              </details>
              {data.entries.map((e) => (
                <article key={e.id} className="lead-card">
                  <strong>
                    {e.client ? "Client" : "P5"} · {e.kind} ·{" "}
                    {displayDate(e.event_on || e.posted)}
                  </strong>
                  <p>{e.body}</p>
                  {e.price && (
                    <p>
                      {usd(Number(e.price))} ·{" "}
                      {e.decision
                        ? (e.decision === "revision"
                            ? "Revision requested"
                            : "Client approved") +
                          " · " +
                          displayDate(e.decided)
                        : "Awaiting response"}
                    </p>
                  )}
                  {!e.client && !e.decision && e.kind !== "message" && (
                    <form action={manageProject}>
                      {hidden}
                      <input type="hidden" name="entry" value={e.id} />
                      <button
                        className="lead-action"
                        name="action"
                        value="withdraw"
                      >
                        Withdraw from portal
                      </button>
                    </form>
                  )}
                </article>
              ))}
            </div>
          </div>
        </>
      )}
    </section>
  );
}
