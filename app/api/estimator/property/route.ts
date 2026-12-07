/**
 * Public property record for an address the customer picked. Returns
 * { property: null } whenever nothing reliable is available; the estimator
 * carries on without it.
 */

import { after } from "next/server";

import { allowIntakeRequest } from "../../leads/intake/abuse.ts";
import { refreshCountyRecordsIfStale } from "../../../lib/estimator/county-records.ts";
import { isPropertyLookupConfigured, lookupProperty } from "../../../lib/estimator/property.ts";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(request: Request): Promise<Response> {
  let address = "";
  try {
    const body = await request.text();
    if (body.length > 2000) return Response.json({ ok: true, property: null });
    const parsed = JSON.parse(body) as { address?: unknown };
    address = typeof parsed.address === "string" ? parsed.address.slice(0, 240) : "";
  } catch {
    return Response.json({ ok: true, property: null });
  }
  if (!isPropertyLookupConfigured() || address.trim().length < 8) return Response.json({ ok: true, property: null });
  try {
    if (!(await allowIntakeRequest(request, new Date(), { name: "estimator-property", max: 30 }))) return Response.json({ ok: true, property: null });
    // Keeps our copy of the county file current without a scheduler. It runs after the reply.
    after(() => refreshCountyRecordsIfStale().then(() => undefined));
    return Response.json({ ok: true, property: await lookupProperty(address) });
  } catch {
    return Response.json({ ok: true, property: null });
  }
}
