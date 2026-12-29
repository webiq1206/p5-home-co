/**
 * The two estimate PDFs, kept on the job in QuickBooks (owner, 4 December
 * 2026: "our costs ... need to be in QuickBooks ... so we can see it on the
 * back end as well as the client price, and then make sure that only the
 * total is sent to the client").
 *
 * QuickBooks has no cost field on an estimate line and its API cannot create
 * a project budget, so the line-by-line cost, client price and margin live on
 * the job as the internal pricing PDF:
 *
 *   internal  attached to the estimate AND to the QuickBooks project, with
 *             "attach to email" OFF, so QuickBooks never sends it to anyone.
 *   client    attached to the estimate with "attach to email" ON: the scope
 *             line by line and ONE total, the file a client is meant to get.
 *
 * Both are the files `/api/scopes/<id>/estimate/pdf` serves, built from the
 * version the QuickBooks estimate was made from. A new version replaces them.
 * Uploaded straight to QuickBooks: the internal file is never a project file
 * (`scope_asset`), so `syncProjectFiles` can never copy it to the client's
 * Drive folder or to HubSpot. Never throws; a failure is on the event log.
 */
import { query } from "../db.ts";
import { estimatePdfFileName, renderScopeEstimatePdf, type EstimatePdfInput } from "./estimatePdf.ts";
import { qboAttach, qboRemoveAttachment, type Ref } from "./filesync.ts";
import { projectLetterhead } from "./letterhead.ts";
import { getProject, latestEstimate, logEvent } from "./store.ts";
import { loadWorkspace } from "./workspace.ts";

export const ESTIMATE_PDFS_EVENT = "qbo-estimate-pdfs";

/** `SCOPE_PDFS_QBO=off` stops the uploads. Anything else leaves them on. */
export const estimatePdfsToQuickBooks = (): boolean => (process.env.SCOPE_PDFS_QBO ?? "").trim().toLowerCase() !== "off";

type Target = { ref: Ref; includeOnSend: boolean };

/**
 * Where each file goes. The internal file is never included when QuickBooks
 * sends a record; the client file is, and only on the estimate.
 */
export function estimatePdfTargets(estimateQboId: string, projectQboId: string | null): { internal: Target[]; client: Target[] } {
  const estimate: Ref = { type: "Estimate", value: estimateQboId };
  const internal: Target[] = [{ ref: estimate, includeOnSend: false }];
  if (projectQboId) internal.push({ ref: { type: "Customer", value: projectQboId }, includeOnSend: false });
  return { internal, client: [{ ref: estimate, includeOnSend: true }] };
}

/** What is attached depends on these three: the estimate, the scope version and the project it is filed under. */
export const estimatePdfKey = (estimateQboId: string, versionId: number, projectQboId: string | null): string =>
  `${estimateQboId}:${versionId}:${projectQboId ?? ""}`;

type Attached = { key?: string; internalId?: string; clientId?: string };

export async function attachEstimatePdfs(projectId: number, actor: number | null): Promise<"attached" | "unchanged" | "skipped" | "failed"> {
  if (!estimatePdfsToQuickBooks()) return "skipped";
  try {
    const [project, estimate] = await Promise.all([getProject(projectId), latestEstimate(projectId)]);
    if (!project || !estimate?.qbo_estimate_id || estimate.txn_status === "Deleted") return "skipped";
    // A basis the platform did not price from tasks (a website's own estimate) has no cost to show.
    const ws = await loadWorkspace(projectId, { scopesOnly: false });
    if (!ws || !ws.version || !ws.pricing.lines.length) return "skipped";
    // The PDFs must be the estimate QuickBooks holds, not a later draft of the scope.
    if (ws.version.id !== estimate.version_id) return "skipped";
    // Same guard as the client PDF route: a scope edited since the saved price
    // must not put a client file on the estimate.
    if (ws.priceLock?.needsReprice) {
      await logEvent(projectId, `${ESTIMATE_PDFS_EVENT}-failed`, { error: (ws.priceLock.message || "The scope changed after this price was saved.").slice(0, 300) }, actor);
      return "skipped";
    }

    const key = estimatePdfKey(estimate.qbo_estimate_id, ws.version.id, project.qbo_project_id);
    const rows = await query<{ detail: Attached | null }>(
      `SELECT detail FROM scope_event WHERE project_id = $1 AND kind = $2 ORDER BY created_at DESC, id DESC LIMIT 1`,
      [projectId, ESTIMATE_PDFS_EVENT],
    );
    const before = rows[0]?.detail ?? null;
    if (before?.key === key) return "unchanged";

    const clientName = [project.client_first_name, project.client_last_name].filter(Boolean).join(" ").trim();
    const input = (kind: "client" | "internal"): EstimatePdfInput => ({
      kind,
      project: { title: project.title, clientName, clientEmail: project.client_email, clientPhone: project.client_phone, projectAddress: project.project_address },
      versionNo: ws.version!.versionNo,
      dateLabel: new Intl.DateTimeFormat("en-US", { timeZone: "America/Boise", dateStyle: "long" }).format(new Date()),
      doc: ws.doc,
      pricing: ws.pricing,
    });
    const brand = await projectLetterhead(projectId);
    const targets = estimatePdfTargets(estimate.qbo_estimate_id, project.qbo_project_id);
    const internalId = await qboAttach(
      estimatePdfFileName("internal", clientName, project.title), "application/pdf",
      Buffer.from(await renderScopeEstimatePdf({ ...input("internal"), brand })), targets.internal,
    );
    const clientId = await qboAttach(
      estimatePdfFileName("client", clientName, project.title), "application/pdf",
      Buffer.from(await renderScopeEstimatePdf({ ...input("client"), brand })), targets.client,
    );
    await logEvent(projectId, ESTIMATE_PDFS_EVENT, { key, internalId, clientId, version: ws.version.versionNo, onProject: Boolean(project.qbo_project_id) }, actor);
    // The earlier pair goes only once the new pair is in place.
    for (const old of [before?.internalId, before?.clientId]) {
      if (old) await qboRemoveAttachment(old).catch(() => undefined);
    }
    return "attached";
  } catch (error) {
    await logEvent(projectId, `${ESTIMATE_PDFS_EVENT}-failed`, { error: (error as Error).message.slice(0, 300) }, actor).catch(() => undefined);
    return "failed";
  }
}
