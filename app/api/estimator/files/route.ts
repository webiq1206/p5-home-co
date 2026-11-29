/**
 * Files a customer adds to their instant estimate: plans, a written scope,
 * photographs. Optional, after the range is shown, keyed by the saved
 * estimate's token. See app/lib/estimator/files.ts for the rules.
 *
 *   GET  ?token=            the customer's own files on this estimate
 *   POST multipart          one piece of a file; finish=1 joins the pieces
 *   POST json {announce}    tell the team once about everything just added
 */
import { after } from "next/server";

import { allowIntakeRequest } from "../../leads/intake/abuse.ts";
import { TEAM_INBOX } from "../../../lib/estimator/emails.ts";
import {
  CUSTOMER_FILE_ACCEPT, CUSTOMER_FILE_BYTES, CUSTOMER_FILE_LIMIT, CUSTOMER_PART_BYTES, CustomerUploadError,
  customerFiles, filesAddedEmail, receiveCustomerPiece, unannounced,
} from "../../../lib/estimator/files.ts";
import { guidedByToken, type GuidedRow } from "../../../lib/estimator/store.ts";
import { activeTransport } from "../../../lib/notifications/transport.ts";
import { publicOrigin } from "../../../lib/public-url.ts";
import { isAiConfigured } from "../../../lib/scopes/ai.ts";
import { processProject } from "../../../lib/scopes/engine.ts";
import { clientFolderNow } from "../../../lib/scopes/drive.ts";
import { syncProjectFiles } from "../../../lib/scopes/filesync.ts";
import { listEvents, logEvent } from "../../../lib/scopes/store.ts";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 300;

const json = (body: unknown, status = 200) => Response.json(body, { status, headers: { "cache-control": "no-store" } });
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function fail(error: unknown): Response {
  if (error instanceof CustomerUploadError) return json({ error: error.message }, error.status);
  console.error("[estimator-files]", (error as Error).message);
  return json({ error: "That file could not be saved. Try it again, or reply to your estimate email with it." }, 500);
}

/**
 * The estimate and the project that holds its files. The project is made just
 * after the estimate is shown, so the first upload may arrive a moment early:
 * wait briefly for it, never fail the customer for being quick.
 */
async function estimateFor(token: string): Promise<{ row: GuidedRow; projectId: number }> {
  for (let attempt = 0; attempt < 12; attempt += 1) {
    const row = await guidedByToken(token);
    if (!row) throw new CustomerUploadError(404, "This estimate link is not valid. Open the link in your estimate email and try again.");
    if (row.scope_project_id) return { row, projectId: row.scope_project_id };
    await sleep(1500);
  }
  throw new CustomerUploadError(503, "Your estimate is still being saved. Give it a moment and try again.");
}

/**
 * Read what the customer sent and draft the scope from it, so the team opens a
 * project that already has every line matched to the cost book and waiting as
 * a PROPOSAL beside the estimate the customer was shown (owner, 29 November
 * 2026). It never accepts the proposal, never changes the customer's range and
 * never touches QuickBooks: a person reviews it. A long plan set is read page
 * by page across rounds; whatever is not finished here continues when someone
 * opens the project and taps Process. ESTIMATOR_READ_UPLOADS=off stops it.
 */
async function readCustomerFiles(projectId: number): Promise<void> {
  if ((process.env.ESTIMATOR_READ_UPLOADS ?? "").trim().toLowerCase() === "off" || !isAiConfigured()) return;
  const until = Date.now() + 230_000;
  try {
    for (let round = 0; round < 6 && Date.now() < until; round += 1) {
      const result = await processProject(projectId, null as unknown as number);
      if (!result.ok || !result.partial) break;
    }
  } catch (error) {
    console.error("[estimator-files] reading the customer's files stopped:", (error as Error).message);
  }
}

const limits = { accept: CUSTOMER_FILE_ACCEPT, maxBytes: CUSTOMER_FILE_BYTES, partBytes: CUSTOMER_PART_BYTES, maxFiles: CUSTOMER_FILE_LIMIT };

export async function GET(request: Request): Promise<Response> {
  try {
    const { projectId } = await estimateFor(new URL(request.url).searchParams.get("token") ?? "");
    return json({ files: await customerFiles(projectId), limits });
  } catch (error) { return fail(error); }
}

export async function POST(request: Request): Promise<Response> {
  try {
    if (!(await allowIntakeRequest(request, new Date(), { name: "estimator-files", max: 3000 }))) {
      throw new CustomerUploadError(429, "Too many uploads from this connection. Wait a few minutes and try again.");
    }
    const type = request.headers.get("content-type") ?? "";
    if (type.includes("application/json")) {
      const body = (await request.json().catch(() => ({}))) as { token?: string; announce?: boolean };
      const { row, projectId } = await estimateFor(String(body.token ?? ""));
      if (!body.announce) throw new CustomerUploadError(400, "Nothing to do.");
      const files = await customerFiles(projectId);
      const last = (await listEvents(projectId)).filter((event) => event.kind === "customer_files_announced").map((event) => new Date(event.created_at).toISOString()).sort().pop() ?? null;
      const fresh = unannounced(files, last);
      if (fresh.length) {
        // Written first, so two taps on Done never send two emails.
        await logEvent(projectId, "customer_files_announced", { count: fresh.length, names: fresh.map((file) => file.name).slice(0, 20) }, null);
        const origin = publicOrigin(request);
        after(async () => {
          // The client folder is found or made first, so the one email carries its link. Files are copied after.
          const folder = await clientFolderNow(projectId);
          const sent = await activeTransport().send(TEAM_INBOX, filesAddedEmail(row, fresh, `${origin}/scopes/${projectId}`, folder?.url ?? null)).catch((error: Error) => ({ ok: false, error: error.message }));
          if (!sent.ok) console.error("[estimator-files] team email not sent:", "error" in sent ? sent.error : "");
          // Copy the files to Google Drive, QuickBooks and HubSpot after the response; a failure there is recorded, never shown to the customer.
          await syncProjectFiles(projectId, { deadline: Date.now() + 120_000 }).catch(() => undefined);
          await readCustomerFiles(projectId);
        });
      }
      return json({ ok: true, announced: fresh.length, files });
    }

    const form = await request.formData();
    const { projectId } = await estimateFor(String(form.get("token") ?? ""));
    const piece = form.get("file");
    const part = form.get("part");
    const result = await receiveCustomerPiece(projectId, {
      uploadKey: String(form.get("uploadKey") ?? ""), name: String(form.get("name") ?? ""),
      size: Number(form.get("size")), parts: Number(form.get("parts")),
      part: part === null ? null : Number(part),
      piece: piece instanceof File ? Buffer.from(await piece.arrayBuffer()) : null,
      finish: form.get("finish") === "1",
    });
    return json({ ok: true, ...result });
  } catch (error) { return fail(error); }
}
