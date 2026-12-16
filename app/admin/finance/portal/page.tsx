/**
 * Portal administration (S151/S152): invite vendor and client contacts,
 * see who can sign in, review vendor submissions.
 */

import { getSessionUser } from "../../../lib/auth.ts";
import { clientPreview } from "../../../lib/portal/navigation.ts";
import AppTabs, {pickTab} from "../../AppTabs.tsx";
import Workspace from "./Workspace.tsx";
import "./workspace.css";
import { checkDatabase, query } from "../../../lib/db.ts";
import { invitePortalContact, reviewSubmission, setContactActive } from "./actions.ts";

export const dynamic = "force-dynamic";

export default async function PortalAdminPage({searchParams}:{searchParams:Promise<{project?:string;result?:string;tab?:string}>}) {
  const params=await searchParams;
  const user = await getSessionUser();
  if (!user || (user.role !== "administrator" && user.role !== "manager")) return null;
  const db = await checkDatabase();
  if (!db.ok) {
    return (
      <main className="admin-main">
        <h1 className="admin-h1">Portal access</h1>
        <div className="admin-notice admin-notice-error">
          <strong>Database unavailable</strong>
          {db.detail}
        </div>
      </main>
    );
  }

  const contacts = await query<{
    id: string; project_id: string | null; kind: string; email: string; full_name: string; is_active: boolean;
    last_login_at: Date | null; vendor_name: string | null; project_name: string | null;
  }>(
    `SELECT c.id, c.project_id, c.kind, c.email, c.full_name, c.is_active, c.last_login_at,
            v.display_name AS vendor_name,
            p.p5_id || ' · ' || p.name AS project_name
     FROM portal_contact c
     LEFT JOIN vendor_profile v ON v.id = c.vendor_id
     LEFT JOIN p5_project p ON p.id = c.project_id
     ORDER BY c.created_at DESC`,
  );
  const vendors = await query<{ id: string; display_name: string }>(
    `SELECT id, display_name FROM vendor_profile WHERE active ORDER BY display_name`,
  );
  const submissions = await query<{
    id: string; project_id: string | null; kind: string; reference: string | null; body: string;
    created_at: Date; contact_name: string; scope: string | null;
  }>(
    `SELECT s.id, s.kind, s.reference, s.body, s.created_at,
            c.full_name AS contact_name, v.display_name AS scope
     FROM portal_submission s
     JOIN portal_contact c ON c.id = s.contact_id
     LEFT JOIN vendor_profile v ON v.id = c.vendor_id
     WHERE s.reviewed_at IS NULL
     ORDER BY s.created_at`,
  );

  const tabs=[{id:"clients",label:"Clients"},{id:"contacts",label:"Access"},{id:"vendors",label:"Vendors",count:submissions.length}];
  const tab=pickTab(tabs,params.tab);
  return (
    <main className="admin-main">
      <h1 className="admin-h1">Portal access</h1>
      <AppTabs base="/admin/finance/portal" tabs={tabs} current={tab} label="Portal sections"/>
      {tab==="clients" && <Workspace administrator={user.role === "administrator"} key={params.project||"index"} id={Number(params.project)} result={params.result}/>}
      {tab==="vendors" && <>
      {submissions.length > 0 && (
        <section className="fin-section">
          <h2>Vendor submissions to review</h2>
          <div className="admin-cards">
            {submissions.map((s) => (
              <article key={s.id} className="lead-card lead-card-warn">
                <div className="lead-top">
                  <h3 className="lead-name">
                    {s.scope ?? s.contact_name}: {s.kind.replaceAll("_", " ")}
                    {s.reference ? ` · ${s.reference}` : ""}
                  </h3>
                  <span className="lead-age">{new Date(s.created_at).toLocaleString()}</span>
                </div>
                <p className="lead-why">{s.body}</p>
                <form action={reviewSubmission} className="fin-inline-form" style={{ marginTop: 10 }}>
                  <input type="hidden" name="id" value={s.id} />
                  <button className="lead-action" type="submit">Mark reviewed</button>
                </form>
              </article>
            ))}
          </div>
        </section>
      )}

      <section className="fin-section">
        <h2>Invite a vendor</h2>
        <form action={invitePortalContact} className="fin-inline-form">
          <input type="hidden" name="kind" value="vendor"/>
          <label className="lead-field">
            <span>Vendor <small>(vendor invites)</small></span>
            <select name="vendorId">
              <option value="">Choose</option>
              {vendors.map((v) => (
                <option key={v.id} value={v.id}>{v.display_name}</option>
              ))}
            </select>
          </label>
          <label className="lead-field">
            <span>Name</span>
            <input name="fullName" required />
          </label>
          <label className="lead-field">
            <span>Email</span>
            <input name="email" type="email" required />
          </label>
          <button className="lead-action lead-action-primary" type="submit">
            Invite &amp; send link
          </button>
        </form>
      </section>

      </>}
      {tab==="contacts" && <section className="fin-section" data-keep="">
        <h2>Contacts</h2>
        <p>Clients see assigned projects. Vendors see only their own compliance and payment records.</p>
        <div className="fin-table-wrap">
          <table className="fin-table ops-contacts" data-cards="">
            <thead>
              <tr><th>Kind</th><th>Scope</th><th>Name</th><th>Email</th><th>Last sign-in</th><th>Status</th><th></th></tr>
            </thead>
            <tbody>
              {contacts.map((c) => (
                <tr key={c.id}>
                  <td>{c.kind}</td>
                  <td data-label="Scope">{c.vendor_name ?? c.project_name ?? "-"}</td>
                  <td data-label="Name">{c.full_name}</td>
                  <td data-label="Email">{c.email}</td>
                  <td data-label="Last sign-in">{c.last_login_at ? new Date(c.last_login_at).toLocaleString() : "never"}</td>
                  <td data-label="Status">
                    <span className={c.is_active ? "fin-chip fin-chip-green" : "fin-chip"}>
                      {c.is_active ? "active" : "disabled"}
                    </span>
                  </td>
                  <td className="ops-contact-actions">
                    {user.role === "administrator" && c.kind === "client" && c.is_active && c.project_id && (
                      <a className="ops-contact-preview" href={clientPreview(c.project_id, c.id)}
                        aria-label={"View as client for " + c.full_name + " on " + c.project_name}>
                        View as client
                      </a>
                    )}
                    <form action={setContactActive}>
                      <input type="hidden" name="id" value={c.id} />
                      <input type="hidden" name="active" value={c.is_active ? "false" : "true"} />
                      <button className="lead-action" type="submit">
                        {c.is_active ? "Disable" : "Enable"}
                      </button>
                    </form>
                  </td>
                </tr>
              ))}
              {contacts.length === 0 && (
                <tr><td colSpan={7}>No portal contacts yet.</td></tr>
              )}
            </tbody>
          </table>
        </div>
      </section>}
    </main>
  );
}
