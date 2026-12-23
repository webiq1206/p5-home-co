import Walkthrough from "../../walkthrough/Walkthrough.tsx";
/**
 * Lead detail: everything known about one lead, and the actions to move it on.
 *
 * The board answers "what needs me?"; this answers "what do I do about it?".
 * Contact details are links, not text, because the next step is almost always
 * a call.
 */

import { notFound, redirect } from "next/navigation";
import Link from "next/link";
import {linkedEstimatorRecords} from "../../../../lib/p5/crmRecords";

import { getSessionUser } from "../../../lib/auth.ts";
import { isDatabaseConfigured, query } from "../../../lib/db.ts";
import { describeLeadEstimate, estimatesForLead, type LeadEstimate } from "../../../lib/leads/estimate-links.ts";
import { can, seesAllLeads } from "../../../lib/leads/permissions.ts";
import { formatPhone } from "../../../lib/leads/normalize.ts";
import { evaluateDeal, type DealSnapshot } from "../../../lib/leads/rules.ts";
import { loadSettings } from "../../../lib/leads/settings.ts";
import { qboWebUrl } from "../../../lib/scopes/estimate.ts";
import type { DealStage } from "../../../lib/leads/types.ts";
import { clientFolders, type ClientFolder } from "../../../lib/scopes/drive.ts";
import { boiseTime, timeAgo } from "../../queries.ts";
import { LogOutcomeForm } from "../../LogOutcomeForm.tsx";
import { growthSourceLabel } from "../../../lib/leads/growthAttribution.ts";
import LeadSourcePanel from "./LeadSourcePanel.tsx";
import AdminChrome from "../../AdminChrome.tsx";

export const dynamic = "force-dynamic";

type Row = {
  id: string;
  name: string;
  revision: string;
  milestones: string[];
  brand: string;
  stage: DealStage;
  project_type: string | null;
  lead_source: string;
  lead_source_detail: string | null;
  original_form: string | null;
  original_campaign: string | null;
  utm: Record<string, string> | null;
  property_address: string | null;
  property_city: string | null;
  summary: string | null;
  owner_user_id: string | null;
  owner_name: string | null;
  created_at: string;
  blocked: boolean;
  received_at: string;
  sla_deadline: string | null;
  first_attempt_at: string | null;
  first_two_way_at: string | null;
  next_action: string | null;
  next_action_at: string | null;
  appointment_at: string | null;
  snoozed_until: string | null;
  snooze_reason: string | null;
  closed_lost_reason: string | null;
  handoff_project_url: string | null;
  handoff_status: string | null;
  proposal_status: string | null;
  integration_sync_status: string;
  last_integration_error: string | null;
  first_name: string | null;
  last_name: string | null;
  email: string | null;
  phone: string | null;
  last_activity_at: string | null;
  client_waiting_since: string | null;
};

type ActivityRow = {
  id: string;
  kind: string;
  outcome: string | null;
  body: string | null;
  is_human_attempt: boolean;
  is_two_way: boolean;
  occurred_at: string;
  who: string | null;
};

type RequestFileRow = { id: string; file_name: string; size_bytes: number | string };

const d = (v: string | null) => (v ? new Date(v) : null);

function fileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/** Minutes as the largest unit a person would say. */
const waited = (minutes: number) => minutes < 90 ? `${minutes} min` : minutes < 48 * 60 ? `${Math.round(minutes / 60)} hours` : `${Math.round(minutes / 1440)} days`;

export default async function LeadDetail({ params }: { params: Promise<{ id: string }> }) {
  if (!isDatabaseConfigured()) redirect("/admin");

  const user = await getSessionUser();
  if (!user) redirect("/admin/login");

  const { id } = await params;
  const dealId = Number(id);
  if (!Number.isInteger(dealId) || dealId <= 0) notFound();

  const rows = await query<Row>(
    `SELECT d.*, d.updated_at::text AS revision, COALESCE(to_jsonb(c)->>'do_not_contact','false') = 'true' AS blocked,
            c.first_name, c.last_name, c.email, c.phone,
            u.full_name AS owner_name,
            ARRAY(SELECT DISTINCT a.outcome FROM activity a WHERE a.deal_id=d.id
                    AND a.outcome IN ('Qualified','Appointment Held')) AS milestones,
            (SELECT max(a.occurred_at) FROM activity a WHERE a.deal_id = d.id) AS last_activity_at,
            (SELECT CASE WHEN a.direction = 'inbound' THEN a.occurred_at END
               FROM activity a
              WHERE a.deal_id = d.id AND (a.direction IS NOT NULL OR a.is_two_way OR (a.is_human_attempt AND a.outcome IN ('Sent Email','Sent Text')))
              ORDER BY a.occurred_at DESC, a.id DESC LIMIT 1) AS client_waiting_since
       FROM deal d
       JOIN contact c ON c.id = d.contact_id
       LEFT JOIN app_user u ON u.id = d.owner_user_id
      WHERE d.id = $1`,
    [dealId],
  );
  if (!rows.length) notFound();
  const row = rows[0];

  // Roles that see only their own leads must not reach someone else's by URL.
  // The board filters in SQL; this is the direct-link equivalent.
  if (!seesAllLeads(user.role) && Number(row.owner_user_id) !== user.id) {
    notFound();
  }

  // Internal cost records remain limited to estimator administrators.
  const estimatorRecords = user.role === "administrator" ? await linkedEstimatorRecords(dealId) : [];
  // Estimates the websites made for this lead (the instant estimator, a request form's planning
  // range, the document estimator), each with its QuickBooks estimate. Customer prices only.
  const websiteEstimates: LeadEstimate[] = await estimatesForLead(dealId).catch(() => []);
  const driveFolders = await clientFolders(websiteEstimates.map((estimate) => estimate.projectId)).catch(() => new Map<number, ClientFolder>());

  const settings = await loadSettings();
  const now = new Date();
  const tz = settings.calendar.timeZone;

  const snapshot: DealSnapshot = {
    id: dealId,
    stage: row.stage,
    ownerUserId: row.owner_user_id === null ? null : Number(row.owner_user_id),
    receivedAt: new Date(row.received_at),
    createdAt: new Date(row.created_at),
    blocked: row.blocked,
    firstAttemptAt: d(row.first_attempt_at),
    firstTwoWayAt: d(row.first_two_way_at),
    nextAction: row.next_action,
    nextActionAt: d(row.next_action_at),
    appointmentAt: d(row.appointment_at),
    snoozedUntil: d(row.snoozed_until),
    closedLostReason: row.closed_lost_reason,
    lastActivityAt: d(row.last_activity_at),
    clientWaitingSince: d(row.client_waiting_since),
  };
  const evaluation = evaluateDeal(snapshot, settings, now);

  const requestFiles = await query<RequestFileRow>(
    `SELECT id, file_name, size_bytes
       FROM lead_request_file
      WHERE deal_id = $1
      ORDER BY created_at ASC, id ASC`,
    [dealId],
  );

  const activity = await query<ActivityRow>(
    `SELECT a.id, a.kind, a.outcome, a.body, a.is_human_attempt, a.is_two_way,
            a.occurred_at, u.full_name AS who
       FROM activity a
       LEFT JOIN app_user u ON u.id = a.user_id
      WHERE a.deal_id = $1
      ORDER BY a.occurred_at DESC
      LIMIT 50`,
    [dealId],
  );

  const clientName =
    [row.first_name, row.last_name].filter(Boolean).join(" ").trim() || "Unnamed contact";

  return (
    <>
      <AdminChrome user={user} active="leads" subtitle="Lead" />

      <main className="admin-main">
        <Link href="/admin/lead-manager" className="app-back">Needs your attention</Link>
        <h1 className="admin-h1">{clientName}</h1>
        <p className="admin-sub">{row.name}</p>
        <Walkthrough origin={{kind:"lead",id:dealId}}/>

        {evaluation.headline && (
          <div
            className={`admin-notice${evaluation.bucket === "critical" ? " admin-notice-error" : ""}`}
          >
            <strong>Needs attention</strong>
            {evaluation.headline}
          </div>
        )}

        {row.blocked ? <p className="lead-error">Do not contact. Internal review only.</p> : <div className="lead-actions">
          {row.phone && (
            <a className="lead-action lead-action-primary" href={`tel:${row.phone}`}>
              Call {formatPhone(row.phone)}
            </a>
          )}
          {row.phone && (
            <a className="lead-action" href={`sms:${row.phone}`}>Text</a>
          )}
          {row.email && (
            <a className="lead-action" href={`mailto:${row.email}`}>Email</a>
          )}
        </div>}

        <div className="lead-meta lead-meta-wide">
          <div><b>Brand</b>{row.brand}</div>
          <div><b>Project</b>{row.project_type ?? "Not stated"}</div>
          <div><b>Source</b>{growthSourceLabel(row)}</div>
          <div><b>Stage</b>{row.stage}</div>
          <div><b>Owner</b>{row.owner_name ?? "Unassigned"}</div>
          <div><b>Inquired</b>{timeAgo(new Date(row.received_at), now)}</div>
          <div>
            <b>Response</b>
            {row.blocked ? "Do not contact" :
              evaluation.slaStatus === "not_applicable"
                ? row.stage === "Closed Won" || row.stage === "Closed Lost" ? "Closed" : "Contact reported, timing unknown"
                : row.first_attempt_at || row.first_two_way_at
                  ? `First attempt in ${evaluation.responseMinutes} business min`
                  : `Waiting ${waited(evaluation.responseMinutes)}`}
          </div>
          <div>
            <b>Next action</b>
            {row.next_action
              ? `${row.next_action}${row.next_action_at ? ` · ${boiseTime(new Date(row.next_action_at), tz)}` : ""}`
              : "None set"}
          </div>
          {row.appointment_at && (
            <div><b>Appointment</b>{boiseTime(new Date(row.appointment_at), tz)}</div>
          )}
          {(row.property_address || row.property_city) && (
            <div>
              <b>Property</b>
              {[row.property_address, row.property_city].filter(Boolean).join(", ")}
            </div>
          )}
        </div>

        <LeadSourcePanel row={row} editable={can(user.role, "log_outcome")} />

        {row.summary && (
          <div className="lead-summary">
            <b>What they asked for</b>
            <p>{row.summary}</p>
          </div>
        )}

        {requestFiles.length > 0 && (
          <section className="lead-panel">
            <h2>Photos and plans</h2>
            <ul>
              {requestFiles.map((file) => (
                <li key={file.id} style={{ overflowWrap: "anywhere", padding: "8px 0" }}>
                  <a href={`/api/admin/lead-files?id=${file.id}`}>{file.file_name}</a>
                  <span> {fileSize(Number(file.size_bytes))}</span>
                </li>
              ))}
            </ul>
          </section>
        )}

        {estimatorRecords.length > 0 && (
          <section className="lead-panel">
            <h2>Project estimates</h2>
            <p>Open the saved scope, uploaded documents, pricing review, PDFs and delivery history.</p>
            <ul>{estimatorRecords.map(record => (
              <li key={record.id} style={{overflowWrap:"anywhere",padding:"8px 0"}}>
                <Link href={`/admin/p5-estimators?id=${record.id}`} className="lead-action">
                  {record.brand} · Estimate {String(record.id).slice(0,8)} · linked revision {record.revision}
                </Link>
              </li>
            ))}</ul>
          </section>
        )}

        {websiteEstimates.length > 0 && (
          <section className="lead-panel">
            <h2>QuickBooks estimates</h2>
            <p>What the websites priced for this lead. Each one is a scope project with an unsent estimate in QuickBooks until someone sends it.</p>
            <ul className="app-list">{websiteEstimates.map(estimate => (
              <li key={estimate.projectId}>
                <b>{estimate.title || `Scope project ${estimate.projectId}`}</b>
                <small>{describeLeadEstimate(estimate)}</small>
                <div className="app-btns app-btns-two">
                  <Link href={`/scopes/${estimate.projectId}`} className="app-btn app-btn-quiet">Scope</Link>
                  <Link href={`/scopes/${estimate.projectId}?tab=estimate`} className="app-btn app-btn-quiet">Estimate</Link>
                  {estimate.qboEstimateId && estimate.txnStatus !== "Deleted" && (
                    <a className="app-btn app-btn-quiet" href={qboWebUrl("estimate", estimate.qboEstimateId, process.env.QBO_ENV === "sandbox")} target="_blank" rel="noreferrer">QuickBooks</a>
                  )}
                  {driveFolders.get(estimate.projectId) ? (
                    <a className="app-btn app-btn-quiet" href={driveFolders.get(estimate.projectId)!.url} target="_blank" rel="noreferrer">Client folder</a>
                  ) : (
                    <Link href={`/scopes/${estimate.projectId}?tab=project`} className="app-btn app-btn-quiet">Client folder</Link>
                  )}
                </div>
              </li>
            ))}</ul>
          </section>
        )}

        {can(user.role, "log_outcome") ? (
          <section className="lead-panel">
            <h2>Log what happened</h2>
            <LogOutcomeForm
              key={row.stage}
              dealId={dealId}
              currentStage={row.stage}
              lostReasons={settings.lostReasons}
              revision={row.revision}
              timeZone={tz}
              recorded={row.milestones}
            />
          </section>
        ) : (
          <p className="lead-note">You have read-only access to this lead.</p>
        )}

        <section className="lead-panel">
          <h2>History</h2>
          {activity.length === 0 ? (
            <p className="lead-note">Nothing logged yet.</p>
          ) : (
            <ol className="lead-timeline">
              {activity.map((a) => (
                <li key={a.id}>
                  <div className="lead-timeline-head">
                    <strong>{a.outcome ?? a.kind}</strong>
                    <span>{boiseTime(new Date(a.occurred_at), tz)}</span>
                  </div>
                  {a.body && <p>{a.body}</p>}
                  <small>
                    {a.who ?? "System"}
                    {a.is_human_attempt ? " · counted as a contact attempt" : " · not a contact attempt"}
                    {a.is_two_way ? " · spoke with them" : ""}
                  </small>
                </li>
              ))}
            </ol>
          )}
        </section>

        {can(user.role, "view_integration_health") && (
          <section className="lead-panel">
            <h2>Integrations</h2>
            <div className="lead-meta">
              <div><b>HubSpot sync</b>{row.integration_sync_status}</div>
              <div><b>Handoff</b>{row.handoff_status ?? "Planned, not connected"} <em>(manual)</em></div>
              <div><b>Proposal</b>{row.proposal_status ?? "-"} <em>(manual)</em></div>
            </div>
            {row.last_integration_error && (
              <p className="lead-error lead-error-block">{row.last_integration_error}</p>
            )}
          </section>
        )}
      </main>
    </>
  );
}
