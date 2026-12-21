import type { PoolClient } from "pg";
import { LEGACY_RESPONSE_CUTOFF, priorResponseConfirmed, repairPlan } from "./follow-up.ts";
import type { LeadManagerSettings } from "./settings.ts";
import type { DealStage } from "./types.ts";

type MissingStep = {
  id: string; stage: DealStage; created_at: Date; received_at: Date;
  first_attempt_at: Date | null; first_two_way_at: Date | null;
  appointment_at: Date | null; snoozed_until: Date | null;
  next_action: string | null; next_action_at: Date | null; blocked: boolean;
  hubspot_deal_id: string | null; integration_sync_status: string;
};

/** Repair imports, reopens and historical gaps under the same lock as human changes.
 * Skip locked deals and retry on the next watchdog pass. Never enqueue outreach. */
export async function ensureFollowUps(
  client: PoolClient, settings: LeadManagerSettings, now: Date, dealId: number | null = null,
  remoteDateBlank = false,
): Promise<number> {
  // The bulk pass may include failed reads and deals outside the current pull batch.
  // Repair those locally. Only a verified per-deal read can authorize an export.
  const verifiedBlank = dealId !== null && remoteDateBlank;
  const { rows } = await client.query<MissingStep>(
    `SELECT d.id, d.stage, d.created_at, d.received_at, d.first_attempt_at, d.first_two_way_at,
            d.appointment_at, d.snoozed_until, d.next_action, d.next_action_at,
            d.hubspot_deal_id, d.integration_sync_status,
            COALESCE(to_jsonb(c)->>'do_not_contact', 'false') = 'true' AS blocked
       FROM deal d JOIN contact c ON c.id = d.contact_id
      WHERE ($1::bigint IS NULL OR d.id = $1)
        AND d.stage NOT IN ('Closed Won','Closed Lost')
        AND d.original_form IS DISTINCT FROM 'p5-estimator-synthetic-qa'
        AND d.utm->>'meta_test_lead' IS DISTINCT FROM 'true'
        AND (d.next_action_at IS NULL OR NULLIF(btrim(d.next_action),'') IS NULL
          OR ($4::boolean AND d.integration_sync_status='synced' AND d.hubspot_deal_id IS NOT NULL)
          OR (d.next_action = 'Make first contact' AND (d.first_attempt_at IS NOT NULL
              OR d.first_two_way_at IS NOT NULL
              OR ($2::timestamptz >= $3 AND d.created_at <= $3 AND d.received_at <= $3)))
          OR (to_jsonb(c)->>'do_not_contact' = 'true' AND d.next_action <> 'Internal review only. Do not contact'))
      ORDER BY d.id FOR UPDATE OF d SKIP LOCKED`,
    [dealId, now, LEGACY_RESPONSE_CUTOFF, verifiedBlank],
  );
  let count = 0;
  for (const d of rows) {
    const legacy = priorResponseConfirmed({
      createdAt: d.created_at, receivedAt: d.received_at, firstAttemptAt: d.first_attempt_at,
      firstTwoWayAt: d.first_two_way_at,
    }, now);
    const responded = !!(legacy || d.first_attempt_at || d.first_two_way_at);
    const plan = repairPlan({
      now, calendar: settings.calendar, targetMinutes: settings.firstResponseTargetMinutes,
      stage: d.stage, responded, receivedAt: d.received_at, blocked: d.blocked,
      action: d.next_action, due: d.next_action_at, appointment: d.appointment_at, snoozedUntil: d.snoozed_until,
    });
    const exportDate = verifiedBlank && !!d.hubspot_deal_id && d.integration_sync_status === "synced";
    if (!plan) {
      // A previous offline pass (or a person) supplied a local date. The
      // current remote read confirmed it is missing, so reuse it unchanged.
      if (!exportDate || !d.next_action_at || !d.next_action?.trim()) continue;
      await client.query(
        `UPDATE deal SET integration_sync_status='pending', updated_at=now()
          WHERE id=$1 AND integration_sync_status='synced'`,
        [d.id],
      );
      await client.query(
        `INSERT INTO audit_log (record_type,record_id,action,new_value,action_source)
         VALUES ('deal',$1,'follow_up_sync_requested',$2::jsonb,'rules_engine')`,
        [d.id, JSON.stringify({ due: d.next_action_at })],
      );
      count++;
      continue;
    }
    const queueSync = !d.hubspot_deal_id || exportDate;
    await client.query(
      `UPDATE deal SET next_action=$2, next_action_at=COALESCE(next_action_at,$3),
           integration_sync_status=CASE WHEN $4::boolean THEN 'pending' ELSE integration_sync_status END,
           updated_at=now() WHERE id=$1`,
      [d.id, plan.action, plan.due, queueSync],
    );
    if (responded || d.blocked) {
      await client.query(
        "UPDATE task SET completed_at=now() WHERE deal_id=$1 AND rule_key='first_contact' AND completed_at IS NULL",
        [d.id],
      );
    }
    await client.query(
      `INSERT INTO audit_log (record_type,record_id,action,previous_value,new_value,action_source)
       VALUES ('deal',$1,'follow_up_repaired',$2::jsonb,$3::jsonb,'rules_engine')`,
      [d.id, JSON.stringify({ action: d.next_action, due: d.next_action_at }),
        JSON.stringify({ ...plan, priorResponseReported: legacy, queueSync })],
    );
    count++;
  }
  return count;
}
