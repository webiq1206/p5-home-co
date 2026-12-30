/** Edit the scope by hand, or accept / reject proposed changes from new material. */

import { authenticatedBidOwner } from "../../../../../lib/p5/manualReview.ts";
import { can } from "../../../../lib/leads/permissions.ts";
import { fail, ok, requireProject } from "../../../../lib/scopes/http.ts";
import { acceptProposal, assertExplicitRepriceAllowed, editScope, rejectProposal, reprice, type EditOp } from "../../../../lib/scopes/engine.ts";
import { loadWorkspace } from "../../../../lib/scopes/workspace.ts";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type Ctx = { params: Promise<{ id: string }> };

export async function POST(request: Request, { params }: Ctx) {
  const g = await requireProject((await params).id);
  if ("response" in g) return g.response;
  try {
    const body = (await request.json()) as { action: string; ops?: EditOp[]; ids?: string[]; reprice?: boolean };
    // Existing scopes keep their saved price unless staff explicitly choose to reprice.
    const explicitReprice = body.reprice === true;
    if (explicitReprice || body.action === "reprice") await assertExplicitRepriceAllowed(g.user.id);
    if (body.action === "edit") {
      if (!Array.isArray(body.ops) || !body.ops.length) throw new Error("Nothing to save.");
      if (body.ops.some(op => op.op === "pricing-terms") && (g.user.scopesOnly || !g.user.role || !can(g.user.role,"manage_settings")))
        return fail(new Error("Managing pricing requires pricing settings access."),403);
      for (const op of body.ops) {
        if (op.op === "pricing-terms" && op.terms.ownerConcession)
          op.terms.ownerConcession.approvedBy = authenticatedBidOwner(g.user.email);
      }
      await editScope(g.project.id, body.ops, g.user.id, { reprice: explicitReprice });
    } else if (body.action === "accept") {
      await acceptProposal(g.project.id, Array.isArray(body.ids) ? body.ids.map(String) : [], g.user.id, { reprice: explicitReprice });
    } else if (body.action === "reject") {
      await rejectProposal(g.project.id, g.user.id);
    } else if (body.action === "reprice") {
      // The explicit staff action that prices a saved scope again on the release in force.
      await reprice(g.project.id, g.user.id, "Repriced at staff request", { explicit: true });
    } else throw new Error("Unknown action.");
    return ok({ workspace: await loadWorkspace(g.project.id, g.user) });
  } catch (error) {
    return fail(error);
  }
}
