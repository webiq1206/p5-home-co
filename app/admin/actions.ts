"use server";

/**
 * Server actions for the lead manager.
 *
 * Every action re-checks permission on the server. The UI hides controls a
 * role cannot use, but hiding is presentation; this is the enforcement.
 *
 * All of them take FormData so the forms work without JavaScript. Most of this
 * happens on a phone with one bar of signal, and a lead that cannot be updated
 * because a bundle did not load is a lead that silently goes overdue.
 */

import { revalidatePath } from "next/cache";

import { getSessionUser, type SessionUser } from "../lib/auth.ts";
import { transaction } from "../lib/db.ts";
import { NO_REPLY_OUTCOMES, parseBusinessInput, planAfterAttempt } from "../lib/leads/follow-up.ts";
import { loadSettings } from "../lib/leads/settings.ts";
import { can, seesAllLeads, type Permission } from "../lib/leads/permissions.ts";
import {
  effectOf,
  validateOutcome,
  validateSnooze,
  type OutcomeError,
} from "../lib/leads/outcomes.ts";
import { DEAL_STAGES, OUTCOMES, isClosed, type DealStage, type Outcome } from "../lib/leads/types.ts";
import { pushActivityToHubSpot } from "../lib/integrations/hubspot-activities.ts";
import { syncDealToHubSpot } from "../lib/integrations/hubspot.ts";
import { within } from "../lib/leads/leadPipeline.ts";
import { onLeadStageChanged } from "../lib/leads/stage-alignment.ts";

/**
 * Send a logged call, text or note to HubSpot now, bounded so the form never
 * hangs on HubSpot. Whatever does not finish stays pending for the watchdog.
 */
async function pushOutcomeNow(dealId: number, activityId: number | null): Promise<void> {
  if (!activityId) return;
  const work = (async () => {
    await syncDealToHubSpot(dealId);
    await pushActivityToHubSpot(activityId);
  })().catch((error: Error) => console.error("[admin] HubSpot push deferred to the watchdog:", error.message));
  await within(work, 6_000);
}

export type ActionResult =
  | { ok: true; message: string }
  | { ok: false; errors: OutcomeError[] };

function fail(field: string, message: string): ActionResult {
  return { ok: false, errors: [{ field, message }] };
}

/** Resolve the caller and confirm the permission, or explain why not. */
async function authorize(
  permission: Permission,
): Promise<{ user: SessionUser } | { error: ActionResult }> {
  const user = await getSessionUser();
  if (!user) return { error: fail("auth", "Your session has expired. Sign in again.") };
  if (!can(user.role, permission)) {
    return { error: fail("auth", "You do not have permission to do that.") };
  }
  return { user };
}

function str(form: FormData, key: string): string | null {
  const value = form.get(key);
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed ? trimmed : null;
}

function date(form: FormData, key: string, zone: string): Date | null {
  return parseBusinessInput(str(form, key), zone);
}

function dealIdFrom(form: FormData): number | null {
  const raw = str(form, "dealId");
  const id = Number(raw);
  return Number.isInteger(id) && id > 0 ? id : null;
}

/**
 * Record what happened, and what happens next.
 *
 * This is the action that clears the response SLA. Until an outcome is logged,
 * first_attempt_at is null and the watchdog keeps escalating -- correctly,
 * because nothing has told it a person responded. Setting it here is the whole
 * point of the screen.
 */
export async function logOutcomeAction(
  _prev: ActionResult | null,
  form: FormData,
): Promise<ActionResult> {
  const auth = await authorize("log_outcome");
  if ("error" in auth) return auth.error;

  const dealId = dealIdFrom(form);
  if (!dealId) return fail("dealId", "Missing lead.");

  const outcome = str(form, "outcome") as Outcome | null;
  if (!outcome || !OUTCOMES.includes(outcome)) {
    return fail("outcome", "Choose what happened.");
  }

  const stage = (str(form, "stage") ?? "") as DealStage;
  if (!DEAL_STAGES.includes(stage)) return fail("stage", "Choose a valid stage.");

  const { calendar } = await loadSettings();
  const now = new Date();
  const effect = effectOf(outcome);
  const closing = isClosed(stage);
  const requestedAt = date(form, "nextActionAt", calendar.timeZone);
  if (str(form, "nextActionAt") && !requestedAt) return fail("nextActionAt", "Choose a valid local time.");
  const appointmentAt = date(form, "appointmentAt", calendar.timeZone);
  const submission = {
    outcome, stage, appointmentAt,
    note: str(form, "note"),
    nextAction: str(form, "nextAction"),
    nextActionAt: requestedAt,
    closedLostReason: str(form, "closedLostReason"),
  };
  const result = await transaction<
    { failure: ActionResult } | { activityId: number | null; previousStage: DealStage }
  >(async (client) => {
    const before = await client.query<{
      stage: DealStage; first_attempt_at: Date | null; next_action: string | null;
      next_action_at: Date | null; appointment_at: Date | null; snoozed_until: Date | null;
      revision: string; blocked: boolean;
    }>(
      `SELECT d.stage, d.first_attempt_at, d.next_action, d.next_action_at, d.appointment_at,
              d.snoozed_until, d.updated_at::text AS revision,
              COALESCE(to_jsonb(c)->>'do_not_contact','false')='true' AS blocked
         FROM deal d JOIN contact c ON d.contact_id=c.id
        WHERE d.id=$1 AND ($2::bigint IS NULL OR d.owner_user_id=$2) FOR UPDATE OF d`,
      [dealId, seesAllLeads(auth.user.role) ? null : auth.user.id],
    );
    const prev = before.rows[0];
    if (!prev) return { failure: fail("auth", "This lead is unavailable.") };
    if (str(form, "revision") && str(form, "revision") !== prev.revision) {
      return { failure: fail("auth", "This lead changed. Refresh to check the latest activity before saving.") };
    }
    if (prev.blocked && !closing) {
      return { failure: fail("auth", "Do not contact. Ask a manager to review this record.") };
    }
    if (!closing && (!submission.nextActionAt || !submission.nextAction)) {
      const { rows: [history] } = await client.query<{ n: number; explicit_date: boolean }>(
        `SELECT count(*)::int AS n,
            EXISTS (SELECT 1 FROM audit_log h
              WHERE h.record_type='deal' AND h.record_id=($1::bigint)::text
                AND h.new_value->>'nextActionAt'=$3::text
                AND (h.action IN ('next_action_set','hubspot_actions_read')
                  OR (h.action='outcome_logged' AND h.new_value->>'dateExplicit'='true'))) AS explicit_date
           FROM activity a
          WHERE a.deal_id=$1 AND a.is_human_attempt AND a.outcome=ANY($2::text[])
            AND a.occurred_at > COALESCE((SELECT max(b.occurred_at) FROM activity b
              WHERE b.deal_id=$1 AND (b.direction='inbound' OR b.is_two_way)), '-infinity'::timestamptz)`,
        [dealId, NO_REPLY_OUTCOMES, prev.next_action_at?.toISOString() ?? null],
      );
      const plan = planAfterAttempt({
        outcome, stage, now, calendar, priorUnanswered: history.n,
        appointment: appointmentAt ?? prev.appointment_at,
        existingDate: prev.next_action_at, existingAction: prev.next_action, snoozedUntil: prev.snoozed_until,
        existingDateExplicit: history.explicit_date,
      });
      submission.nextActionAt ??= plan?.due ?? null;
      submission.nextAction ??= plan?.action ?? null;
    }
    const errors = validateOutcome(submission, now);
    if (errors.length) return { failure: { ok: false, errors } as ActionResult };

    // hubspot_sync_state 'pending' queues the HubSpot call/text/note push
    // (hubspot-activities.ts, migration 022).
    const inserted = await client.query(
      `INSERT INTO activity (deal_id, user_id, kind, outcome, body, is_human_attempt, is_two_way, occurred_at, hubspot_sync_state)
       VALUES ($1,$2,$3,$4,$5,TRUE,$6,$7,'pending') RETURNING id`,
      [dealId, auth.user.id, effect.activityKind, outcome, submission.note, effect.isTwoWay, now],
    );

    await client.query(
      `UPDATE deal SET
         stage = $2,
         -- COALESCE so a later outcome never overwrites the first attempt:
         -- the response time is measured from the first one, not the latest.
         first_attempt_at = COALESCE(first_attempt_at, $3),
         first_two_way_at = CASE WHEN $4 THEN COALESCE(first_two_way_at, $3) ELSE first_two_way_at END,
         next_action = $5,
         next_action_at = $6,
         appointment_at = COALESCE($7, appointment_at),
         closed_lost_reason = COALESCE($8, closed_lost_reason),
         closed_at = CASE WHEN $9 THEN COALESCE(closed_at, now()) ELSE NULL END,
         -- Logging an outcome answers the lead, so any snooze is spent.
         snoozed_until = NULL,
         snooze_reason = NULL,
         integration_sync_status = 'pending',
         updated_at = now()
       WHERE id = $1`,
      [
        dealId,
        stage,
        now,
        effect.isTwoWay,
        closing ? null : submission.nextAction,
        closing ? null : submission.nextActionAt,
        submission.appointmentAt,
        submission.closedLostReason,
        closing,
      ],
    );

    // Close the open first-contact task, so the board stops asking for
    // something that has now happened.
    await client.query(
      `UPDATE task SET completed_at = now()
        WHERE deal_id = $1 AND completed_at IS NULL AND rule_key = 'first_contact'`,
      [dealId],
    );

    await client.query(
      `INSERT INTO audit_log
         (user_id, record_type, record_id, action, previous_value, new_value, action_source)
       VALUES ($1,'deal',$2,'outcome_logged',$3::jsonb,$4::jsonb,'admin_ui')`,
      [
        auth.user.id,
        String(dealId),
        JSON.stringify({ stage: prev.stage, firstAttemptAt: prev.first_attempt_at }),
        JSON.stringify({
          outcome, stage, nextAction: closing ? null : submission.nextAction,
          nextActionAt: closing ? null : submission.nextActionAt, dateExplicit: !!requestedAt, isTwoWay: effect.isTwoWay,
        }),
      ],
    );
    return { activityId: Number((inserted.rows[0] as { id: string } | undefined)?.id ?? 0) || null, previousStage: prev.stage };
  });

  if ("failure" in result) return result.failure;
  const { activityId, previousStage } = result;
  await pushOutcomeNow(dealId, activityId);
  // Closing a lead carries to its QuickBooks estimates (stage-alignment.ts).
  // After the transaction, bounded so the form never hangs on QuickBooks, and
  // never an error here: what does not finish is retried by the watchdog.
  await onLeadStageChanged(dealId, previousStage, stage, { waitMs: 6_000 });

  revalidatePath("/admin");
  revalidatePath("/admin/lead-manager");
  revalidatePath(`/admin/lead/${dealId}`);
  revalidatePath("/admin/growth");
  const scheduled = !closing && submission.nextActionAt
    ? new Intl.DateTimeFormat("en-US", { timeZone: calendar.timeZone, weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }).format(submission.nextActionAt)
    : null;
  return { ok: true, message: scheduled ? `Saved. Next action on ${scheduled} (${calendar.timeZone}).` : "Saved." };
}

/** Assign or reassign the lead's owner. */
export async function assignLeadAction(
  _prev: ActionResult | null,
  form: FormData,
): Promise<ActionResult> {
  const auth = await authorize("assign_lead");
  if ("error" in auth) return auth.error;

  const dealId = dealIdFrom(form);
  if (!dealId) return fail("dealId", "Missing lead.");

  const raw = str(form, "ownerUserId");
  const ownerUserId = raw === null || raw === "" ? null : Number(raw);
  if (ownerUserId !== null && !Number.isInteger(ownerUserId)) {
    return fail("ownerUserId", "Choose a valid person.");
  }

  await transaction(async (client) => {
    const before = await client.query("SELECT owner_user_id FROM deal WHERE id = $1", [dealId]);
    const prev = before.rows[0]?.owner_user_id ?? null;

    await client.query(
      "UPDATE deal SET owner_user_id = $2, integration_sync_status = 'pending', updated_at = now() WHERE id = $1",
      [dealId, ownerUserId],
    );
    // Move any open task with the deal, so work and ownership never drift apart.
    await client.query(
      "UPDATE task SET assigned_to = $2 WHERE deal_id = $1 AND completed_at IS NULL",
      [dealId, ownerUserId],
    );
    await client.query(
      `INSERT INTO audit_log
         (user_id, record_type, record_id, action, previous_value, new_value, action_source)
       VALUES ($1,'deal',$2,'owner_changed',$3::jsonb,$4::jsonb,'admin_ui')`,
      [auth.user.id, String(dealId), JSON.stringify({ ownerUserId: prev }), JSON.stringify({ ownerUserId })],
    );
  });

  revalidatePath("/admin");
  revalidatePath("/admin/lead-manager");
  revalidatePath(`/admin/lead/${dealId}`);
  return { ok: true, message: ownerUserId ? "Reassigned." : "Unassigned." };
}

/** Set or change the next action without logging a contact attempt. */
export async function setNextActionAction(
  _prev: ActionResult | null,
  form: FormData,
): Promise<ActionResult> {
  const auth = await authorize("set_next_action");
  if ("error" in auth) return auth.error;

  const dealId = dealIdFrom(form);
  if (!dealId) return fail("dealId", "Missing lead.");

  const nextAction = str(form, "nextAction");
  const nextActionAt = date(form, "nextActionAt", (await loadSettings()).calendar.timeZone);
  const now = new Date();

  if (!nextAction) return fail("nextAction", "Say what happens next.");
  if (!nextActionAt) return fail("nextActionAt", "Set a date for the next action.");
  if (nextActionAt.getTime() <= now.getTime()) {
    return fail("nextActionAt", "The next action has to be in the future.");
  }

  const changed = await transaction(async (client) => {
    const updated = await client.query(
      `UPDATE deal SET next_action = $2, next_action_at = $3,
              integration_sync_status = 'pending', updated_at = now()
        WHERE id = $1 AND ($4::bigint IS NULL OR owner_user_id = $4)
          AND stage NOT IN ('Closed Won','Closed Lost')`,
      [dealId, nextAction, nextActionAt, seesAllLeads(auth.user.role) ? null : auth.user.id],
    );
    if (!updated.rowCount) return false;
    await client.query(
      `INSERT INTO audit_log (user_id, record_type, record_id, action, new_value, action_source)
       VALUES ($1,'deal',$2,'next_action_set',$3::jsonb,'admin_ui')`,
      [auth.user.id, String(dealId), JSON.stringify({ nextAction, nextActionAt })],
    );
    return true;
  });
  if (!changed) return fail("auth", "This opportunity is unavailable or closed.");

  revalidatePath("/admin");
  revalidatePath("/admin/lead-manager");
  revalidatePath(`/admin/lead/${dealId}`);
  return { ok: true, message: "Next action set." };
}

/**
 * Park a lead until a stated date.
 *
 * Requires a reason and a future date, and the rules engine still refuses to
 * let a snooze hide a lead past its response deadline.
 */
export async function snoozeLeadAction(
  _prev: ActionResult | null,
  form: FormData,
): Promise<ActionResult> {
  const auth = await authorize("set_next_action");
  if ("error" in auth) return auth.error;

  const dealId = dealIdFrom(form);
  if (!dealId) return fail("dealId", "Missing lead.");

  const reason = str(form, "snoozeReason");
  const until = date(form, "snoozedUntil", (await loadSettings()).calendar.timeZone);
  const errors = validateSnooze(reason, until, new Date());
  if (errors.length) return { ok: false, errors };

  const changed = await transaction(async (client) => {
    const updated = await client.query(
      `UPDATE deal SET snoozed_until = $2, snooze_reason = $3,
                next_action_at = GREATEST(next_action_at, $2),
                next_action = COALESCE(NULLIF(btrim(next_action),''), 'Review the paused opportunity'),
                integration_sync_status='pending', updated_at=now()
        WHERE id=$1 AND ($4::bigint IS NULL OR owner_user_id=$4)
          AND stage NOT IN ('Closed Won','Closed Lost')`,
      [dealId, until, reason, seesAllLeads(auth.user.role) ? null : auth.user.id],
    );
    if (!updated.rowCount) return false;
    await client.query(
      `INSERT INTO audit_log (user_id, record_type, record_id, action, new_value, action_source)
       VALUES ($1,'deal',$2,'snoozed',$3::jsonb,'admin_ui')`,
      [auth.user.id, String(dealId), JSON.stringify({ until, reason })],
    );
    return true;
  });
  if (!changed) return fail("auth", "This opportunity is unavailable or closed.");

  revalidatePath("/admin");
  revalidatePath("/admin/lead-manager");
  revalidatePath(`/admin/lead/${dealId}`);
  return { ok: true, message: "Snoozed." };
}

/** A sales milestone is evidence, not an outbound attempt. One per deal under a row lock. */
export async function recordSalesMilestones(
  _prev: ActionResult | null, form: FormData,
): Promise<ActionResult> {
  const auth = await authorize("log_outcome");
  if ("error" in auth) return auth.error;
  const dealId = dealIdFrom(form);
  if (!dealId) return fail("dealId", "Missing lead.");
  const choices = ["Qualified", "Appointment Held"].filter(m => form.getAll("milestone").includes(m));
  if (!choices.length) return fail("milestone", "Select a milestone to record.");
  const saved = await transaction(async client => {
    const row = await client.query(
      "SELECT id FROM deal WHERE id=$1 AND ($2::bigint IS NULL OR owner_user_id=$2) FOR UPDATE",
      [dealId, seesAllLeads(auth.user.role) ? null : auth.user.id],
    );
    if (!row.rowCount) return false;
    for (const label of choices) {
      await client.query(
        `INSERT INTO activity(deal_id,user_id,kind,outcome,body,is_human_attempt,is_two_way)
         SELECT $1::bigint,$2::bigint,'note',$3::text,$3::text,false,false
          WHERE NOT EXISTS (SELECT 1 FROM activity WHERE deal_id=$1 AND outcome=$3)`,
        [dealId,auth.user.id,label],
      );
    }
    return true;
  });
  if (!saved) return fail("auth", "This lead is unavailable.");
  for (const path of ["/admin", "/admin/growth", "/admin/lead-manager", `/admin/lead/${dealId}`]) revalidatePath(path);
  return { ok: true, message: "Milestones saved." };
}
