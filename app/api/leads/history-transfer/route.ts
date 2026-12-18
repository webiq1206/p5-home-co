import { snapshot, readSnapshot, recordHistory } from "../../../lib/leads/history.ts";

export const runtime = "nodejs";

// One file, one destination. No read operation or generic write path. The
// checksum is pinned here, never taken from a header or the request payload.
export async function POST(request: Request) {
  if (process.env.REPLIT_DEPLOYMENT !== "1" || process.env.NODE_ENV !== "production" ||
      (request.headers.get("x-forwarded-host") ?? request.headers.get("host")) !== "p5homeco.com" || Date.now() >= snapshot.expires)
    return new Response(null, { status: 404 });
  try {
    const rows = await readSnapshot(request, snapshot);
    if (!rows) return new Response(null, { status: 400 });
    await recordHistory(rows);
    return new Response(null, { status: 204 });
  } catch {
    return new Response(null, { status: 503 });
  }
}
