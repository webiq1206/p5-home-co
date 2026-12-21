import { query } from "../../../lib/db.ts";
import { placementRedirect } from "../../../lib/growth/open.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request, context: { params: Promise<{ code: string }> }) {
  return placementRedirect(request, (await context.params).code, query);
}

// Real HEAD requests have method HEAD, so the handler resolves the same URL
// without incrementing the count or writing any data.
export const HEAD = GET;
