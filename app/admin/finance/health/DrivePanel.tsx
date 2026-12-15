import Link from "next/link";
import { getSessionUser } from "../../../lib/auth.ts";
import { driveStatus } from "../../../lib/scopes/drive.ts";
import { pendingDrive } from "../../../lib/portal/drive-check.ts";
import { portalRoot } from "../../../lib/portal/files.ts";
import { driveFolderUrl } from "../../../lib/integrations/google-drive.ts";
import { recheckDrive, cancelCheck } from "./drive-actions.ts";

const feedback: Record<string, string> = {
  connected: "Drive is connected. Review project folders in Portal access.",
  "review-folders":
    "Your account is connected. Check the remaining private folders in Portal access.",
  expired:
    "The connection request expired or began in another browser. Start a fresh request here.",
  denied:
    "Google authorization was canceled. Choose Connect Google Drive when you’re ready.",
  "no-folder":
    "The P5 Client Portal folder is missing or inaccessible. Check the folder in the P5 account.",
  sharing:
    "The portal folder allows access by link or group. Use named users only, then check again.",
  readonly:
    "P5 can view the folder but cannot add files. Check the account’s folder permissions.",
  account: "Use hello@p5homeco.com. P5 did not save the other account.",
  "api-disabled":
    "Google Drive API is disabled for this Google Cloud project. Enable it, wait a few minutes and choose Check again.",
  policy:
    "Google Workspace is blocking this app. Ask the Workspace administrator to review its Drive access.",
  scope:
    "Google did not grant file access. Reconnect with the Drive permission selected.",
  offline:
    "Google did not issue a lasting connection. Start a new request and allow access.",
  code: "Google declined the sign-in code. Start a fresh connection in this browser.",
  grant:
    "Google rejected the saved authorization. Reconnect to issue a new one.",
  client:
    "Google rejected P5’s app credentials. The site administrator needs to check the Google web client settings.",
  access:
    "Google denied the folder request. Check the Drive API and the account’s permission on the private folder.",
  busy: "Google is temporarily unavailable. Wait a few minutes before checking again.",
  exchange:
    "P5 could not complete the sign-in exchange with Google. Start a new connection.",
  refresh: "Google couldn’t renew file access. Try checking again.",
  folder:
    "P5 couldn’t read the private project folder. Check the Drive API and folder access.",
  storage:
    "P5 couldn’t save the connection. The site administrator needs to check the database and encryption settings.",
  failed:
    "An earlier request couldn’t be verified. Start a new connection to see the specific check.",
};
export default async function DrivePanel({ status }: { status?: string }) {
  const [drive, user] = await Promise.all([driveStatus(), getSessionUser()]);
  if (!drive.on)
    return (
      <p className="admin-notice">
        Google Drive client folders are switched off.
      </p>
    );
  const admin = user?.role === "administrator";
  const pending = admin ? await pendingDrive(user.id).catch(() => null) : null;
  const state =
    !pending && !drive.mode && status && ["api-disabled", "folder", "access", "sharing", "readonly", "refresh", "no-folder"].includes(status)
      ? "expired"
      : status || pending?.problem;
  const msg =
    state &&
    Object.hasOwn(feedback, state) &&
    (!["connected", "review-folders"].includes(state) || drive.mode)
      ? feedback[state]
      : null;
  const project = process.env.GOOGLE_CLIENT_ID?.match(/^(\d+)-/)?.[1];
  const api =
    "https://console.cloud.google.com/apis/library/drive.googleapis.com" +
    (project ? "?project=" + project : "");
  return (
    <section id="drive" data-keep="" className="fin-section staff-connection">
      <h2>Google Drive</h2>
      <p className="staff-state">
        <strong>
          {drive.mode
            ? "Connected"
            : pending
              ? "Approval received · Check required"
              : "Not connected"}
        </strong>
        {drive.mode && drive.account ? " · " + drive.account : ""}
      </p>
      {msg && (
        <div role="status" className="admin-notice">
          {msg}
        </div>
      )}
      {admin && ["api-disabled", "access", "folder"].includes(state || "") && (
        <a className="lead-action" href={api} target="_blank" rel="noreferrer">
          Open Google Drive API settings
        </a>
      )}
      {!drive.mode && !pending && (
        <p>
          {admin && drive.canConnect
            ? "Choose hello@p5homeco.com. P5 requests full Drive access. Only designated project folders appear in the client portal."
            : admin
              ? "Google sign-in needs configuration."
              : "A P5 administrator can connect the Drive account."}
        </p>
      )}
      {admin && pending && (
        <>
          <p>
            P5 can retry for one hour after Google approval. Fix the issue,
            then check again without signing in.
          </p>
          <div className="lead-actions">
            <form action={recheckDrive}>
              <button type="submit" className="lead-action lead-action-primary">
                Check again
              </button>
            </form>
            <form action={cancelCheck}>
              <button type="submit" className="lead-action">
                Discard pending approval
              </button>
            </form>
          </div>
        </>
      )}
      <div className="lead-actions">
        {admin && drive.canConnect && (
          <a
            className={
              "lead-action" +
              (!pending && !drive.mode ? " lead-action-primary" : "")
            }
            href="/api/drive/connect"
          >
            {drive.mode || pending
              ? "Reconnect Google Drive"
              : "Connect Google Drive"}
          </a>
        )}
        <Link className="lead-action" href="/admin/finance/portal">
          Portal access
        </Link>
      </div>
      <details>
        <summary>Folder and connection settings</summary>
        <div className="staff-links">
          <a href={driveFolderUrl(portalRoot)} target="_blank" rel="noreferrer">
            Private portal folder
          </a>
          <a href={drive.parentUrl} target="_blank" rel="noreferrer">
            Internal project archive
          </a>
          {admin && (
            <a href={api} target="_blank" rel="noreferrer">
              Google Drive API settings
            </a>
          )}
        </div>
      </details>
    </section>
  );
}
