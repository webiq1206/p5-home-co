import { isPlacementSlug, isPlacementSource, normalizePlacementCode, validPair } from "./placement.ts";

// Count eligible opens only. The same person may open the link several times.
// No identifier, user agent, referrer, request URL or address is retained.
function countable(request: Request): boolean {
  if (request.method !== "GET") return false;
  const h = request.headers;
  if (h.has("next-router-prefetch") || h.has("next-router-segment-prefetch") || h.has("rsc")) return false;
  if (["purpose", "sec-purpose", "x-purpose", "x-moz"].some(key =>
    /prefetch|prerender|preview/i.test(h.get(key) ?? ""))) return false;
  const dest = h.get("sec-fetch-dest");
  if (dest && dest !== "document") return false;
  const agent = h.get("user-agent") ?? "";
  return Boolean(agent.trim()) &&
    !/bot|crawl|spider|slurp|preview|scanner|facebookexternalhit|meta-external|headless|curl|wget|python-requests|unfurl|lighthouse|google-inspectiontool|chatgpt-user|claude-user|perplexity-user/i.test(agent);
}

type Query = (sql: string, params: readonly string[]) => Promise<Record<string, unknown>[]>;

/** Ignore the request origin, query and any other caller-supplied destination. */
export async function placementRedirect(request: Request, rawCode: string, query: Query) {
  const target = new URL("https://p5homeco.com/quote");
  const code = normalizePlacementCode(rawCode);
  if (code) {
    const [row] = await query(
      "SELECT source, slug FROM growth_placement WHERE code = $1 AND active", [code],
    ).catch(() => []);
    if (row && isPlacementSource(row.source) && isPlacementSlug(row.slug) && validPair(code, row.source)) {
      if (row.slug) target.pathname += "/" + row.slug;
      target.search = new URLSearchParams({
        utm_source: row.source, utm_medium: "print", utm_campaign: "neighborhood", utm_content: code,
      }).toString();
      if (countable(request)) {
        // Confirm the assignment is still active and unchanged. A failed counter
        // must never lose the marketing tags or stop navigation to the quote.
        await query(
          `INSERT INTO growth_open (code, day, opens)
           SELECT code, (CURRENT_TIMESTAMP AT TIME ZONE 'America/Boise')::date, 1
           FROM growth_placement WHERE code = $1 AND active AND source = $2 AND slug = $3
           ON CONFLICT (code, day) DO UPDATE SET opens = growth_open.opens + 1`,
          [code, row.source, row.slug],
        ).catch(() => undefined);
      }
    }
  }
  return new Response(null, {
    status: 302,
    headers: {
      Location: target.href,
      "Cache-Control": "private, no-store, max-age=0",
      "X-Robots-Tag": "noindex, nofollow",
      "Referrer-Policy": "no-referrer",
    },
  });
}
