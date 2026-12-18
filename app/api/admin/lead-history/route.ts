import { getSessionUser } from "../../../lib/auth.ts";
import { findInquiries } from "../../../lib/leads/history.ts";

export const dynamic = "force-dynamic";

export async function GET() {
  const user = await getSessionUser();
  const headers = { "Cache-Control": "private, no-store" };
  if (user?.role !== "administrator") return new Response(null, { status: 403, headers });
  return Response.json(await findInquiries(user.role), { headers });
}
