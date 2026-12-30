/**
 * The two PDFs of a scope estimate: `?kind=client` (the whole scope, one
 * total) and `?kind=internal` (our cost and the client price on every line,
 * totals and margin). Read only: nothing is saved as a project file, so the
 * internal file cannot reach the client folder or HubSpot. The copies kept on
 * the job in QuickBooks are made by lib/scopes/estimatePdfSync.ts.
 */

import { fail, requireEmployee, seesInternal } from "../../../../../lib/scopes/http.ts";
import { estimatePdfFileName, renderScopeEstimatePdf, type EstimatePdfKind } from "../../../../../lib/scopes/estimatePdf.ts";
import { projectLetterhead } from "../../../../../lib/scopes/letterhead.ts";
import { loadWorkspace } from "../../../../../lib/scopes/workspace.ts";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type Ctx = { params: Promise<{ id: string }> };

export async function GET(request: Request, { params }: Ctx) {
  const g = await requireEmployee();
  if ("response" in g) return g.response;
  const kind: EstimatePdfKind = new URL(request.url).searchParams.get("kind") === "internal" ? "internal" : "client";
  // Cost and margin are for P5 employees only, checked before anything is loaded.
  if (kind === "internal" && !seesInternal(g.user)) return fail(new Error("Only P5 employees can open the internal pricing."), 403);
  const id = Number((await params).id);
  const ws = Number.isSafeInteger(id) && id > 0 ? await loadWorkspace(id, g.user) : null;
  if (!ws) return fail(new Error("Project not found."), 404);
  if (!ws.pricing.lines.length) return fail(new Error("There is no priced scope to print yet."), 409);
  if (kind === "client" && ws.priceLock?.needsReprice) {
    return fail(new Error(ws.priceLock.message || "The scope changed after this price was saved. An administrator or owner must reprice it explicitly before a new price can be sent."), 409);
  }
  // A client file with a total must hold the whole job: work still waiting on a
  // price or a quantity would be missing from it, with nothing to say so.
  if (kind === "client" && ws.readiness.status !== "ready") {
    return fail(new Error(`The client PDF is ready when nothing is left open on the scope. Still open: ${ws.readiness.blockers.slice(0, 5).join(" ") || "see the Pricing screen."}`), 409);
  }
  try {
    const clientName = [ws.project.client_first_name, ws.project.client_last_name].filter(Boolean).join(" ").trim();
    const bytes = await renderScopeEstimatePdf({
      kind,
      project: {
        title: ws.project.title,
        clientName,
        clientEmail: ws.project.client_email,
        clientPhone: ws.project.client_phone,
        projectAddress: ws.project.project_address,
      },
      versionNo: ws.version?.versionNo ?? null,
      dateLabel: new Intl.DateTimeFormat("en-US", { timeZone: "America/Boise", dateStyle: "long" }).format(new Date()),
      doc: ws.doc,
      pricing: ws.pricing,
      lockNote: ws.priceLock?.needsReprice ? ws.priceLock.message : null,
      // The site the job came from: its logo, accent and contacts.
      brand: await projectLetterhead(id),
    });
    const name = estimatePdfFileName(kind, clientName, ws.project.title);
    const inline = new URL(request.url).searchParams.get("download") !== "1";
    return new Response(Buffer.from(bytes), {
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `${inline ? "inline" : "attachment"}; filename="${name}"`,
        "Cache-Control": "private, no-store",
        "X-Robots-Tag": "noindex",
      },
    });
  } catch (error) {
    return fail(error, 500);
  }
}
