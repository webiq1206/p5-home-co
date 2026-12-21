import test from "node:test";
import assert from "node:assert/strict";
import { P5_CALENDAR as calendar, toZonedParts } from "../app/lib/leads/time.ts";
import { parseBusinessInput, planAfterAttempt, priorResponseConfirmed, repairPlan, suggestedStage } from "../app/lib/leads/follow-up.ts";
import { validateOutcome } from "../app/lib/leads/outcomes.ts";
import { ensureFollowUps } from "../app/lib/leads/follow-up-store.ts";

const now = new Date("2026-12-21T16:00:00Z");
const base = {
  now, calendar, stage: "Estimate Sent" as const, outcome: "Sent Email" as const, priorUnanswered: 0,
  appointment: null, existingDate: null, existingAction: null, snoozedUntil: null,
};
const patch = { ...base, responded: true, blocked: false, action: null, due: null, receivedAt: now, targetMinutes: 5 };

test("no reply gets 1, 2, 4 then 7 working days and an internal review", () => {
  const days = [22, 23, 25, 29, 29];
  for (const [priorUnanswered, day] of days.entries()) {
    const plan = planAfterAttempt({ ...base, priorUnanswered })!;
    const local = toZonedParts(plan.due, calendar.timeZone);
    assert.equal(local.day, day);
    assert.equal(local.hour, 9);
    if (priorUnanswered >= 3) assert.match(plan.action, /pause/);
  }
  assert.equal(suggestedStage("Estimate Sent", "Left Voicemail"), "Estimate Sent");
  assert.equal(suggestedStage("New Lead", "Sent Text"), "Contacting");
  assert.equal(suggestedStage("Closed Won", "Connected"), "Closed Won");
});

test("preserve later commitments, snoozes, appointments and close-outs", () => {
  const later = new Date("2027-01-07T20:00:00Z");
  assert.equal(planAfterAttempt({ ...base, existingDate: later, existingAction: "Review bids" })?.due, later);
  assert.equal(planAfterAttempt({ ...base, snoozedUntil: later })?.due, later);
  assert.equal(planAfterAttempt({ ...base, appointment: later })?.due, later);
  assert.equal(planAfterAttempt({ ...base, stage: "Closed Lost" }), null);
  assert.equal(repairPlan({ ...patch, stage: "Closed Won" }), null);
});

test("Boise-local inputs, daylight savings, Sunday and configured closures", () => {
  const zone = calendar.timeZone;
  assert.equal(parseBusinessInput("2027-01-05T09:15", zone)?.toISOString(), "2027-01-05T16:15:00.000Z");
  assert.equal(parseBusinessInput("2027-06-05T09:15", zone)?.toISOString(), "2027-06-05T15:15:00.000Z");
  assert.equal(parseBusinessInput("2027-03-14T02:30", zone), null);
  assert.equal(parseBusinessInput("2027-02-31T10:00", zone), null);
  const later = planAfterAttempt({ ...base, now: new Date("2027-03-13T20:00:00Z"),
    calendar: { ...calendar, holidays: ["2027-03-15"] } });
  assert.equal(later?.due.toISOString(), "2027-03-16T15:00:00.000Z");
});

test("repair is idempotent, leaves overdue dates visible, and distinguishes legacy from new", () => {
  const old = new Date("2026-12-08T20:00:00Z");
  const legacy = { receivedAt: old, createdAt: old, firstAttemptAt: null, firstTwoWayAt: null };
  assert.equal(priorResponseConfirmed(legacy, now), true);
  assert.equal(priorResponseConfirmed({ ...legacy, createdAt: now }, now), false);
  assert.equal(priorResponseConfirmed({ ...legacy, firstAttemptAt: old }, now), false);
  const plan = repairPlan({ ...patch, due: old, action: "Make first contact" })!;
  assert.equal(plan.due, old);
  assert.match(plan.action, /reply/);
  assert.equal(repairPlan({ ...patch, ...plan }), null);
  assert.match(repairPlan({ ...patch, blocked: true })!.action, /Do not contact/);
  const fresh = repairPlan({ ...patch, responded: false, stage: "New Lead" })!;
  assert.equal(fresh.action, "Make first contact");
  assert.equal(+fresh.due, +now + 300000);
});

test("choosing a normally terminal outcome but keeping the deal open still requires a next step", () => {
  const errors = validateOutcome({ outcome: "Not a Fit", stage: "Contacting", appointmentAt: null,
    note: null, closedLostReason: null, nextAction: null, nextActionAt: null }, now);
  assert.ok(errors.some(e => e.field === "nextActionAt"));
});

test("a historical backfill never manufactures an interaction or changes stage", async () => {
  const old = new Date("2026-12-08T20:00:00Z");
  const writes: string[] = [];
  const client = { query: async (sql: string) => {
    if (sql.includes("SELECT d.id")) return {rows: [{
      id: "23", created_at: old, received_at: old, stage: "New Lead",
      first_attempt_at: null, first_two_way_at: null, next_action: "Make first contact",
      next_action_at: old, appointment_at: null, snoozed_until: null, blocked: false,
    }]};
    writes.push(sql);
    return { rows: [] };
  }};
  const repaired = await ensureFollowUps(client as never, { calendar, firstResponseTargetMinutes: 5, featureFlags: { hubspotIntegrationEnabled: false } } as never, now);
  assert.equal(repaired, 1);
  assert.equal(writes.length, 3);
  assert.doesNotMatch(writes.join(" "), /INSERT INTO activity|first_attempt_at|SET stage/);
  assert.match(writes.join(" "), /follow_up_repaired/);
});

test("a second attempt at 8:59 consumes the 9:00 automatic reminder but never a manual date", () => {
  const first = planAfterAttempt(base)!;
  const early = {
    ...base, priorUnanswered: 1, now: new Date(+first.due - 60_000),
    existingDate: first.due, existingAction: first.action,
  };
  assert.equal(planAfterAttempt(early)?.due.toISOString(), "2026-12-24T16:00:00.000Z");
  assert.equal(planAfterAttempt({ ...early, existingDateExplicit: true })?.due, first.due);
  assert.equal(planAfterAttempt({ ...early, existingAction: "Return the promised call" })?.due, first.due);
  const appointment = new Date("2026-12-22T20:00:00.000Z");
  assert.equal(planAfterAttempt({ ...early, appointment })?.due, appointment);
});

test("a failed or partial CRM read gets a local date, queued only on verified remote absence", async () => {
  const row = {
    id: "23", created_at: now, received_at: now, stage: "New Lead",
    first_attempt_at: null, first_two_way_at: null, next_action: null as string | null,
    next_action_at: null as Date | null, appointment_at: null, snoozed_until: null, blocked: false,
    hubspot_deal_id: "888", integration_sync_status: "synced",
  };
  const writes: string[] = [];
  const client = { query: async (sql: string, args: unknown[]) => {
    if (sql.includes("SELECT d.id")) return {rows: [row]};
    writes.push(sql);
    if (sql.includes("UPDATE deal SET next_action")) {
      assert.equal(args[3], false);
      row.next_action = String(args[1]);
      row.next_action_at = args[2] as Date;
    }
    return { rows: [] };
  }};
  const settings = { calendar, firstResponseTargetMinutes: 5 } as never;
  assert.equal(await ensureFollowUps(client as never, settings, now), 1);
  assert.equal(row.next_action_at?.toISOString(), "2026-12-21T16:05:00.000Z");
  writes.length = 0;
  assert.equal(await ensureFollowUps(client as never, settings, now, 23, false), 0);
  assert.equal(writes.length, 0);
  assert.equal(await ensureFollowUps(client as never, settings, now, 23, true), 1);
  assert.match(writes[0], /SET integration_sync_status='pending'/);
  assert.doesNotMatch(writes[0], /next_action_at/);
  row.integration_sync_status = "pending";
  assert.equal(await ensureFollowUps(client as never, settings, now, 23, true), 0);
});
