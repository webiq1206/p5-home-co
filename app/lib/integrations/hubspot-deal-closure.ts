/**
 * What a HubSpot deal deletion or a Closed Lost stage should do to the P5 lead.
 *
 * The stage read (hubspot-operations.ts) only looks at 25 synced leads a pass.
 * A person can delete many deals at once, and the rest stay "New Lead" until
 * their turn. This plans the close for every open lead whose deal was read:
 * gone in HubSpot closes the lead, Closed Lost there closes it here, and a
 * second pass on a lead that is already closed plans nothing. It never sends
 * a customer email. The write is in reconcileHubSpotDealClosures.
 */
import { STAGE_BY_ID } from "./hubspot-map.ts";

export type OpenLead = { id: number; stage: string; hubspotDealId: string };

export type RemoteDeal = {
  id: string;
  found: boolean;
  stageId: string | null;
  closedLostReason: string | null;
};

export type DealClosure =
  | { leadId: number; hubspotDealId: string; action: "remove" }
  | { leadId: number; hubspotDealId: string; action: "close-lost"; reason: string };

export const CLOSED_LOST_IN_HUBSPOT = "Closed lost in HubSpot";

type BatchBody = {
  results?: { id?: string; properties?: Record<string, string | null> }[];
  errors?: { category?: string; context?: { ids?: string[]; id?: string } }[];
};

/** Deals a batch read actually answered. An id it did not mention stays out, so a failed read cannot close anyone. */
export function indexBatchRead(body: BatchBody): Map<string, RemoteDeal> {
  const map = new Map<string, RemoteDeal>();
  for (const row of body.results ?? []) {
    const id = String(row.id ?? "").trim();
    if (!id) continue;
    map.set(id, {
      id,
      found: true,
      stageId: row.properties?.dealstage ?? null,
      closedLostReason: row.properties?.closed_lost_reason?.trim() || null,
    });
  }
  for (const error of body.errors ?? []) {
    if (error.category !== "OBJECT_NOT_FOUND") continue;
    const ids = error.context?.ids ?? (error.context?.id ? [error.context.id] : []);
    for (const raw of ids) {
      const id = String(raw).trim();
      if (!id) continue;
      map.set(id, { id, found: false, stageId: null, closedLostReason: null });
    }
  }
  return map;
}

export function chunkIds(ids: string[], size = 100): string[][] {
  const step = Math.max(1, size);
  const out: string[][] = [];
  for (let i = 0; i < ids.length; i += step) out.push(ids.slice(i, i + step));
  return out;
}

/**
 * One close per open lead the read could see. Already closed leads are left
 * out, so planning the same leads again after they close is empty. A missing
 * map entry is "the read did not say", not "deleted".
 */
export function planDealClosures(leads: readonly OpenLead[], remotes: ReadonlyMap<string, RemoteDeal>): DealClosure[] {
  const planned: DealClosure[] = [];
  for (const lead of leads) {
    if (lead.stage === "Closed Won" || lead.stage === "Closed Lost") continue;
    const remote = remotes.get(lead.hubspotDealId);
    if (!remote) continue;
    if (!remote.found) {
      planned.push({ leadId: lead.id, hubspotDealId: lead.hubspotDealId, action: "remove" });
      continue;
    }
    if (STAGE_BY_ID[remote.stageId ?? ""] === "Closed Lost") {
      planned.push({
        leadId: lead.id,
        hubspotDealId: lead.hubspotDealId,
        action: "close-lost",
        reason: remote.closedLostReason || CLOSED_LOST_IN_HUBSPOT,
      });
    }
  }
  return planned;
}
