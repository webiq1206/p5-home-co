import Link from "next/link";
import { getSessionUser } from "../../../lib/auth.ts";
import { driveStatus } from "../../../lib/scopes/drive.ts";
import { pendingDrive } from "../../../lib/portal/drive-check.ts";
import { checkDriveFolders } from "../../../lib/portal/drive-health.ts";
import { portalRoot } from "../../../lib/portal/files.ts";
import { driveFolderUrl } from "../../../lib/integrations/google-drive.ts";
import { recheckDrive, cancelCheck } from "./drive-actions.ts";

const feedback: Record<string, string> = {
  connected: "Sign-in saved. Choose which folders to link in Portal access.",
  missing: "The saved account changed. Reload this page before trying again.",
  "same-folder": "Use separate folders for client files and the internal archive.",
  "review-folders":
    "Your account is connected. Check the remaining private folders in Portal access.",
  expired:
    "The connection request expired or began in another browser. Start a fresh request here.",
  denied:
    "Google authorization was canceled. Choose Connect Google Drive when you’re ready.",
  "no-folder":
    "P5 can’t open this folder. Check that it exists and the P5 account has access.",
  sharing:
    "Private sharing couldn’t be verified. Check that only named people have access.",
  readonly:
    "P5 can view the folder but cannot add files. Check the account’s folder permissions.",
  account: "Use hello@p5homeco.com. P5 did not save the other account.",
  "api-disabled":
    "Google Drive API is off. Select Enable in Google Cloud, then check again in a few minutes.",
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
      <p id="drive" className="admin-notice">
        Google Drive client folders are switched off.
      </p>
    );
  const admin = user?.isActive && user.role === "administrator";
  const pending = admin && !drive.storageError ? await pendingDrive(user.id).catch(() => undefined) : null;
  if (drive.storageError || pending === undefined) {
    return (
      <section id="drive" data-keep="" className="fin-section staff-connection">
        <h2>Google Drive</h2>
        <p role="status">P5 couldn’t read the saved connection. Check the database before signing in again.</p>
        <form method="get" action="/admin/finance/health#drive">
          <button type="submit" className="lead-action">Try again</button>
        </form>
      </section>
    );
  }
  // A redirect or query string alone must never imply a successful check.
  const check = admin && drive.mode && !pending && ["check", "connected", "review-folders"].includes(status || "")
    ? await checkDriveFolders() : null;
  const problem = check?.portal || check?.archive;
  const expired = !pending && !drive.mode && status &&
    ["api-disabled", "folder", "access", "sharing", "readonly", "refresh", "no-folder"].includes(status);
  const freshFeedback = status && !["check", "connected", "review-folders"].includes(status) ? status : null;
  const state = problem || (expired ? "expired" : freshFeedback || pending?.problem || status);
  const msg =
    state &&
    Object.hasOwn(feedback, state) &&
    (!["connected", "review-folders"].includes(state) || check)
      ? feedback[state]
      : null;
  const project = process.env.GOOGLE_CLIENT_ID?.match(/^(\d+)-/)?.[1];
  const api =
    "https://console.cloud.google.com/apis/library/drive.googleapis.com" +
    (project ? "?project=" + project : "");
  const needsApi = admin && pending && state === "api-disabled";
  const reconnect = admin && drive.mode === "account" && drive.canConnect &&
    (problem === "grant" || problem === "scope");
  return (
    <section id="drive" data-keep="" className="fin-section staff-connection" data-pending={pending ? "yes" : undefined}>
      <h2>Google Drive</h2>
      <p className="staff-state">
        <strong>
          {pending ? "Approval received · Check required"
            : problem ? "Check folder access"
            : check ? "Both folders checked"
            : drive.mode ? "Sign-in saved"
            : "Not connected"}
        </strong>
        {drive.mode && drive.account ? " · " + drive.account : ""}
      </p>
      {check && (
        <div role="status" className={problem ? "admin-notice" : "lead-ok"}>
          {check.portal && check.portal === check.archive
            ? <>Both folders need a check. {feedback[check.portal] || feedback.folder}</>
            : <>
              <div><strong>Client portal</strong> {check.portal ? feedback[check.portal] || feedback.folder : " · Access verified"}</div>
              <div><strong>Internal archive</strong> {check.archive ? feedback[check.archive] || feedback.folder : " · Access verified"}</div>
            </>}
        </div>
      )}
      {msg && !needsApi && !problem && (
        <div role="status" className="admin-notice">
          {msg}
        </div>
      )}
      {admin && !needsApi && ["api-disabled", "access", "folder"].includes(state || "") && (
        <a className="lead-action" href={api} target="_blank" rel="noreferrer">
          Open Google Drive API settings
        </a>
      )}
      {!drive.mode && !pending && (
        <p>
          {admin && drive.canConnect
            ? <>Use <strong>hello@p5homeco.com</strong>. Google will ask for full Drive access. Signing in checks the folders without linking or sharing any files.</>
            : admin
              ? "Google sign-in needs configuration."
              : "A P5 administrator can connect the Drive account."}
        </p>
      )}
      {drive.mode && !pending && admin && (
        <p>{check
          ? reconnect
            ? "Use hello@p5homeco.com. Google will ask for full Drive access."
            : "This checks permissions only. Use Portal access to review individual jobs."
          : "Check both folders without changing files or sharing anything."}</p>
      )}
      {admin && pending && (
        <>
          {needsApi ? (
            <div className="drive-next" role="status">
              <p>Google Drive API is off. Choose <strong>Enable</strong> in Google Cloud.</p>
              <a className="lead-action lead-action-primary" href={api} target="_blank" rel="noreferrer">
                Open Drive API settings
                <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.5">
                  <path d="M4 12 12 4M4 4h8v8" />
                </svg>
              </a>
              <p>Wait a few minutes, then check again.</p>
            </div>
          ) : null}
          <form action={recheckDrive} className="drive-retry">
            <button type="submit" className={needsApi ? "lead-action" : "lead-action lead-action-primary"}>
              Check again
            </button>
          </form>
          <p className="drive-validity">P5 can retry for one hour after approval.</p>
        </>
      )}
      {!pending && (
        <div className="lead-actions">
          {admin && drive.canConnect && (!drive.mode || reconnect) && (
            <a className="lead-action lead-action-primary" href="/api/drive/connect">
              {reconnect ? "Reconnect Google Drive" : "Connect Google Drive"}
            </a>
          )}
          {admin && drive.mode && (
            <form action="/admin/finance/health#drive" method="get">
              <input type="hidden" name="drive" value="check" />
              <button type="submit" className={reconnect ? "lead-action" : "lead-action lead-action-primary"}>
                {check ? "Check folders again" : "Check folder access"}
              </button>
            </form>
          )}
          <Link className="lead-action" href="/admin/finance/portal">
            Portal access
          </Link>
        </div>
      )}
      <details>
        <summary>Folder and connection settings</summary>
        <div className="staff-links">
          {pending && <Link href="/admin/finance/portal">Portal access</Link>}
          {admin && drive.canConnect && !reconnect && (pending || drive.mode) && (
            <a href="/api/drive/connect">Reconnect Google Drive</a>
          )}
          {admin && pending && (
            <form action={cancelCheck}>
              <button type="submit" className="lead-action">Discard pending approval</button>
            </form>
          )}
          <a href={driveFolderUrl(portalRoot)} target="_blank" rel="noreferrer">
            Private portal folder
          </a>
          <a href={drive.parentUrl} target="_blank" rel="noreferrer">
            Internal project archive
          </a>
          {admin && !needsApi && (
            <a href={api} target="_blank" rel="noreferrer">
              Google Drive API settings
            </a>
          )}
        </div>
      </details>
      <details>
        <summary>What does Drive do?</summary>
        <p>P5 uses Drive for project files and comparing the Google tracker. QuickBooks can still sync without it.</p>
        <p>Full access lets P5 save project files. Only folders you link in Portal access can appear in the client portal.</p>
      </details>
    </section>
  );
}
