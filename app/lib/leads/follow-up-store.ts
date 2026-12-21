import type { PoolClient } from "pg";
import { LEGACY_RESPONSE_CUTOFF, priorResponseConfirmed, repairPlan } from "./follow-up.ts";
import type { LeadManagerSettings } from "./settings.ts";
import type { DealStage } from "./types.ts";

type MissingStep = {
  id: string; stage: DealStage; created_at: Date; received_at: Date;
  first_attempt_at: Date | null; first_two_way_at: Date | null;
  appointment_at: Date | null; snoozed_until: Date | null;
  next_action: string | null; next_action_at: Date | null; blocked: boolean;
};

/** Repair imports, reopens and historical gaps under the same lock as human changes.
 * Skip locked deals and retry on the next watchdog pass. Never enqueue outreach. */
export async function ensureFollowUps(
  client: PoolClient, settings: LeadManagerSettings, now: Date, dealId: number | null = null,
): Promise<number> {
  const { rows } = await client.query<MissingStep>(
    `SELECT d.id, d.stage, d.created_at, d.received_at, d.first_attempt_at, d.first_two_way_at,
            d.appointment_at, d.snoozed_until, d.next_action, d.next_action_at,
            COALESCE(to_jsonb(c)->>'do_not_contact', 'false') = 'true' AS blocked
       FROM deal d JOIN contact c ON c.id = d.contact_id
      WHERE ($1::bigint IS NULL OR d.id = $1)
        AND ($1::bigint IS NOT NULL OR NOT $4::boolean OR d.hubspot_deal_id IS NULL
             OR d.integration_sync_status <> 'synced')
        AND d.stage NOT IN ('Closed Won','Closed Lost')
        AND d.original_form IS DISTINCT FROM 'p5-estimator-synthetic-qa'
        AND d.utm->>'meta_test_lead' IS DISTINCT FROM 'true'
        AND (d.next_action_at IS NULL OR NULLIF(btrim(d.next_action),'') IS NULL
          OR (d.next_action = 'Make first contact' AND (d.first_attempt_at IS NOT NULL
              OR d.first_two_way_at IS NOT NULL
              OR ($2::timestamptz >= $3 AND d.created_at <= $3 AND d.received_at <= $3)))
          OR (to_jsonb(c)->>'do_not_contact' = 'true' AND d.next_action <> 'Internal review only. Do not contact'))
      ORDER BY d.id FOR UPDATE OF d SKIP LOCKED`,
    // The per-deal HubSpot pass handles synced rows immediately after reading them.
    [dealId, now, LEGACY_RESPONSE_CUTOFF, Boolean(settings.featureFlags.hubspotIntegrationEnabled && process.env.HUBSPOT_TOKEN)],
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
    if (!plan) continue;
    await client.query(
      `UPDATE deal SET next_action=$2, next_action_at=COALESCE(next_action_at,$3),
           integration_sync_status='pending', updated_at=now() WHERE id=$1`,
      [d.id, plan.action, plan.due],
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
        JSON.stringify({ ...plan, priorResponseReported: legacy })],
    );
    count++;
  }
  return count;
}
