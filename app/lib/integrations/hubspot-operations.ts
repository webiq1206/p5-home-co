import { HubSpotRemovedError, mirrorRemovedDeal, shouldRecreateDeal } from "./hubspot-removed.ts";
/** Read manager actions before evaluating alerts or pushing pending P5 changes. */
import { query, transaction } from "../db.ts";
import { loadSettings } from "../leads/settings.ts";
import { STAGE_BY_ID } from "./hubspot-map.ts";
import { requestHubSpotTaskApi } from "./hubspot-tasks.ts";
import { chunkIds, indexBatchRead, planDealClosures, type OpenLead, type RemoteDeal } from "./hubspot-deal-closure.ts";
import { ensureP5HubSpotPortal } from "./hubspot-portal.ts";

import { HubSpotDiagnosticError, countHubSpotFailure, hubSpotFailureSummary, type HubSpotFailureCode } from "./hubspot-diagnostics.ts";

const PROPERTIES = [
  "dealstage", "hubspot_owner_id", "p5_first_attempt_at", "p5_first_two_way_at",
  "p5_next_action", "p5_next_action_at", "p5_appointment_at", "closed_lost_reason",
];

function date(value: string | null | undefined): Date | null {
  if (!value) return null;
  const d = new Date(/^\d+$/.test(value) ? Number(value) : value);
  if (!Number.isFinite(d.getTime())) throw new HubSpotDiagnosticError("invalid_action_date");
  return d;
}

export async function pullHubSpotLeadActions(now = new Date(), limit = 25): Promise<{ read: number; failed: number }> {
  const settings = await loadSettings();
  if (!settings.featureFlags.hubspotIntegrationEnabled || !process.env.HUBSPOT_TOKEN) return { read: 0, failed: 0 };
  const rows = await query<{ id: string; hubspot_deal_id: string; revision: string; stage: string }>(
    `SELECT id,hubspot_deal_id,updated_at::text AS revision,stage FROM deal
     WHERE original_form IS DISTINCT FROM 'p5-estimator-synthetic-qa' AND hubspot_deal_id IS NOT NULL AND integration_sync_status='synced'
       AND (stage NOT IN ('Closed Won','Closed Lost') OR closed_at > now()-interval '7 days')
       -- A deal already mirrored as deleted in HubSpot has nothing left to read.
       AND NOT EXISTS (SELECT 1 FROM audit_log a WHERE a.record_type='deal' AND a.record_id=deal.id::text
                         AND a.action='hubspot_deal_removed' AND a.new_value->>'hubspotDealId'=deal.hubspot_deal_id)
     ORDER BY last_hubspot_read_at ASC NULLS FIRST,id LIMIT $1`, [limit],
  );
  let read = 0;
  let failed = 0;
  const failures = new Map<HubSpotFailureCode, number>();
  for (const row of rows) {
    try {
      // Advance the read cursor even for failures, so one inaccessible record
      // cannot starve other websites. This does not mark the request successful.
      await query("UPDATE deal SET last_hubspot_read_at=$2 WHERE id=$1", [row.id, now]);
      const { properties: p } = await requestHubSpotTaskApi<{ properties: Record<string, string | null> }>(
        `/crm/v3/objects/deals/${encodeURIComponent(row.hubspot_deal_id)}?properties=${PROPERTIES.join(",")}`,
      );
      // A stage P5 has no name for (one the team added in HubSpot) is not a
      // failure: the local stage is left as it is and the rest is still read.
      const stage = STAGE_BY_ID[p.dealstage ?? ""] as string | undefined;
      // Only requested properties actually returned by HubSpot are applied.
      // An omitted/unavailable property must never erase a local value.
      const patch: Record<string, unknown> = stage ? { stage } : {};
      const fields: Record<string, string> = {
        p5_first_attempt_at: "first_attempt_at", p5_first_two_way_at: "first_two_way_at",
        p5_next_action_at: "next_action_at", p5_appointment_at: "appointment_at",
        p5_next_action: "next_action", closed_lost_reason: "closed_lost_reason",
      };
      for (const [remote, local] of Object.entries(fields)) {
        if (!Object.hasOwn(p, remote)) continue;
        patch[local] = remote.endsWith("_at") ? date(p[remote]) : p[remote]?.trim() || null;
        if (["first_attempt_at", "first_two_way_at"].includes(local) &&
            patch[local] instanceof Date && (patch[local] as Date).getTime() > now.getTime()) {
          throw new HubSpotDiagnosticError("future_action_date");
        }
      }
      if (Object.hasOwn(p, "hubspot_owner_id")) {
        if (!p.hubspot_owner_id) patch.owner_user_id = null;
        else {
          const owners = await query<{ id: string }>("SELECT id FROM app_user WHERE is_active AND hubspot_owner_id=$1", [p.hubspot_owner_id]);
          if (owners.length === 1) patch.owner_user_id = Number(owners[0].id);
        }
      }
      if (!Object.keys(patch).length) { read++; continue; }
      const applied = await transaction(async (client) => {
        const entries = Object.entries(patch);
        const values = entries.map(([, v]) => v);
        // Column names come exclusively from the fixed map above. Compare the
        // read revision so an intervening local human action always wins.
        const sets = entries.map(([key], i) => `${key}=$${i + 1}`).join(",");
        const changed = entries.map(([key], i) => `${key} IS DISTINCT FROM $${i + 1}`).join(" OR ");
        const result = await client.query(
          `UPDATE deal SET ${sets},updated_at=now(),
             closed_at=CASE WHEN $${values.length + 1}::boolean IS NULL THEN closed_at
                            WHEN $${values.length + 1}::boolean THEN COALESCE(closed_at,now()) ELSE NULL END
           WHERE id=$${values.length + 2} AND integration_sync_status='synced'
             AND updated_at=$${values.length + 3}::timestamptz
             AND (${changed}) RETURNING id`,
          [...values, stage ? stage === "Closed Won" || stage === "Closed Lost" : null, row.id, row.revision],
        );
        if (!result.rowCount) return false;
        await client.query(
          `INSERT INTO audit_log (record_type,record_id,action,action_source,integration_source,new_value)
           VALUES ('deal',$1,'hubspot_actions_read','integration','hubspot',$2::jsonb)`,
          [row.id, JSON.stringify({ fields: Object.keys(patch) })],
        );
        return true;
      });
      // A deal closed in HubSpot carries to the lead's QuickBooks estimates
      // (leads/stage-alignment.ts). After the transaction, and never a failure
      // of this read: the row's stage is the one the update replaced, because
      // the update only lands on the revision that was read.
      if (applied && stage && stage !== row.stage) {
        try {
          const alignment = await import("../leads/stage-alignment.ts");
          await alignment.onLeadStageChanged(Number(row.id), row.stage, stage);
        } catch (error) {
          console.error("[hubspot] a closed deal was not carried to QuickBooks:", (error as Error).message);
        }
      }
      read++;
    } catch (error) {
      // Deleted in HubSpot: the team removed it. Close it here too and move on.
      if (error instanceof HubSpotRemovedError && error.objectType === "deals") {
        try { await mirrorRemovedDeal(error.remoteId); read++; continue; }
        catch (mirrorError) { failed++; countHubSpotFailure(failures, mirrorError); continue; }
      }
      failed++;
      countHubSpotFailure(failures, error);
    }
  }
  await query(
    `INSERT INTO integration_health (name,state,last_attempt_at,last_success_at,last_error,records_processed)
     VALUES ('hubspot_actions',$1,$2,$3,$4,$5)
     ON CONFLICT (name) DO UPDATE SET state=EXCLUDED.state,last_attempt_at=EXCLUDED.last_attempt_at,
       last_success_at=COALESCE(EXCLUDED.last_success_at,integration_health.last_success_at),
       last_error=EXCLUDED.last_error,records_processed=EXCLUDED.records_processed,updated_at=now()`,
    [failed ? "failed" : "connected", now, failed ? null : now,
      failed ? `${failed} HubSpot action read(s) failed; ${hubSpotFailureSummary(failures)}.` : null, read],
  );
  return { read, failed };
}

/**
 * Close every open P5 lead whose HubSpot deal was deleted or moved to Closed
 * Lost. One watchdog pass reads them in batches, not 25 at a time, so a bulk
 * delete does not leave the rest as New Lead. A read that fails closes nobody.
 * A customer who has written in since the last sync is left for the push,
 * which makes a new deal. Nothing here emails the customer. Running it again
 * is a no-op: closed leads are not selected, and the delete mirror writes one
 * audit row.
 */
export async function reconcileHubSpotDealClosures(): Promise<{ removed: number; lost: number; skipped: number }> {
  const empty = { removed: 0, lost: 0, skipped: 0 };
  const settings = await loadSettings();
  if (!settings.featureFlags.hubspotIntegrationEnabled || !process.env.HUBSPOT_TOKEN) return empty;
  const rows = await query<{ id: string; stage: string; hubspot_deal_id: string }>(
    `SELECT id, stage, hubspot_deal_id FROM deal
      WHERE hubspot_deal_id IS NOT NULL AND stage NOT IN ('Closed Won','Closed Lost')
      ORDER BY last_hubspot_read_at ASC NULLS FIRST, id
      LIMIT 1000`,
  );
  if (!rows.length) return empty;
  const leads: OpenLead[] = rows.map((row) => ({ id: Number(row.id), stage: row.stage, hubspotDealId: row.hubspot_deal_id }));
  const remotes = new Map<string, RemoteDeal>();
  for (const ids of chunkIds([...new Set(leads.map((lead) => lead.hubspotDealId))])) {
    const batch = await readDealBatch(ids);
    if (!batch) continue;
    for (const [id, remote] of batch) remotes.set(id, remote);
  }
  let removed = 0;
  let lost = 0;
  let skipped = 0;
  for (const plan of planDealClosures(leads, remotes)) {
    try {
      if (plan.action === "remove") {
        // A newer request still needs a deal. The pending push makes it.
        if (await shouldRecreateDeal(plan.leadId, null)) { skipped++; continue; }
        await mirrorRemovedDeal(plan.hubspotDealId);
        removed++;
        continue;
      }
      const lead = leads.find((item) => item.id === plan.leadId);
      const applied = await query<{ id: string }>(
        `UPDATE deal SET stage='Closed Lost',
           closed_lost_reason=COALESCE(NULLIF(btrim(closed_lost_reason),''), $2),
           closed_at=COALESCE(closed_at, now()),
           next_action=NULL, next_action_at=NULL,
           integration_sync_status='synced', last_integration_error=NULL, updated_at=now()
         WHERE id=$1 AND stage NOT IN ('Closed Won','Closed Lost')
         RETURNING id`,
        [plan.leadId, plan.reason],
      );
      if (!applied.length) { skipped++; continue; }
      await query(
        `INSERT INTO audit_log (record_type,record_id,action,action_source,integration_source,new_value)
         VALUES ('deal',$1,'hubspot_closed_lost','integration','hubspot',$2::jsonb)`,
        [String(plan.leadId), JSON.stringify({ hubspotDealId: plan.hubspotDealId, reason: plan.reason })],
      );
      try {
        const alignment = await import("../leads/stage-alignment.ts");
        await alignment.onLeadStageChanged(plan.leadId, lead?.stage ?? "New Lead", "Closed Lost");
      } catch (error) {
        console.error("[hubspot] a closed-lost deal was not carried to QuickBooks:", (error as Error).message);
      }
      lost++;
    } catch (error) {
      skipped++;
      console.error("[hubspot] a deal closure was not applied:", (error as Error).message);
    }
  }
  return { removed, lost, skipped };
}

/** 200 and 207 both carry per-deal answers. Anything else closes nobody. */
async function readDealBatch(ids: string[]) {
  const token = process.env.HUBSPOT_TOKEN;
  if (!token || !ids.length) return null;
  try { await ensureP5HubSpotPortal(token); }
  catch { return null; }
  let response: Response;
  try {
    response = await fetch("https://api.hubapi.com/crm/v3/objects/deals/batch/read", {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ properties: ["dealstage", "closed_lost_reason"], inputs: ids.map((id) => ({ id })) }),
      signal: AbortSignal.timeout(15_000),
    });
  } catch {
    return null;
  }
  if (response.status !== 200 && response.status !== 207) return null;
  const body = await response.json().catch(() => null);
  if (!body || typeof body !== "object") return null;
  return indexBatchRead(body as Parameters<typeof indexBatchRead>[0]);
}
