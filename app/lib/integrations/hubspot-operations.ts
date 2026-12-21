import { HubSpotRemovedError, mirrorRemovedDeal } from "./hubspot-removed.ts";
/** Read manager actions before evaluating alerts or pushing pending P5 changes. */
import { query, transaction } from "../db.ts";
import { ensureFollowUps } from "../leads/follow-up-store.ts";
import { loadSettings } from "../leads/settings.ts";
import { STAGE_BY_ID } from "./hubspot-map.ts";
import { requestHubSpotTaskApi } from "./hubspot-tasks.ts";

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
        patch[local] = remote.endsWith("_at") ? date(p[remote]?.trim()) : p[remote]?.trim() || null;
        // Null CRM placeholders cannot erase contact evidence or a promised next step.
        if (patch[local] == null && ["first_attempt_at", "first_two_way_at", "appointment_at", "next_action", "next_action_at"].includes(local)) {
          delete patch[local];
          continue;
        }
        if (["first_attempt_at", "first_two_way_at"].includes(local) &&
            patch[local] instanceof Date && (patch[local] as Date).getTime() > now.getTime()) {
          throw new HubSpotDiagnosticError("future_action_date");
        }
      }
      if (stage === "Closed Won" || stage === "Closed Lost") {
        patch.next_action = null;
        patch.next_action_at = null;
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
        // A changed revision, owner edit, or relink invalidates the entire read.
        // Lock even if the remote values match and UPDATE would affect zero rows.
        const locked = await client.query<{ next_action_at: Date | null }>(
          `SELECT next_action_at FROM deal WHERE id=$1 AND updated_at=$2::timestamptz
             AND hubspot_deal_id=$3 AND integration_sync_status='synced' FOR UPDATE`,
          [row.id, row.revision, row.hubspot_deal_id],
        );
        if (!locked.rowCount) return false;
        const remoteDateBlank = !!stage && stage !== "Closed Won" && stage !== "Closed Lost" &&
          Object.hasOwn(p, "p5_next_action_at") && (p.p5_next_action_at === null || p.p5_next_action_at?.trim() === "");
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
        // Even a no-change read may be an old deal with no date in either system.
        // Never create a competing deadline before reading its remote commitment.
        await ensureFollowUps(client, settings, now, Number(row.id), remoteDateBlank);
        if (!result.rowCount) return false;
        const nextActionAt = patch.next_action_at instanceof Date &&
          patch.next_action_at.getTime() !== locked.rows[0].next_action_at?.getTime() ? patch.next_action_at : null;
        await client.query(
          `INSERT INTO audit_log (record_type,record_id,action,action_source,integration_source,new_value)
           VALUES ('deal',$1,'hubspot_actions_read','integration','hubspot',$2::jsonb)`,
          [row.id, JSON.stringify({ fields: Object.keys(patch), nextActionAt })],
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
