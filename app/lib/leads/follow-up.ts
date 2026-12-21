/** Internal follow-ups only. No message transports, customer data or server dependencies here. */
import {
  addBusinessMinutes, dateKey, fromZonedParts, nextBusinessOpening, toZonedParts,
  type BusinessCalendar,
} from "./time.ts";
import { isClosed, type DealStage, type Outcome } from "./types.ts";
import { effectOf } from "./outcomes.ts";

// The owners confirmed the existing pipeline had been contacted. Do not invent
// first-attempt times, credit SLA performance or exempt later imports.
export const LEGACY_RESPONSE_CUTOFF = "2026-12-21T14:15:00.000Z";
const cutoff = Date.parse(LEGACY_RESPONSE_CUTOFF);
export function priorResponseConfirmed(d: {
  createdAt?: Date; receivedAt: Date; firstAttemptAt: Date | null; firstTwoWayAt: Date | null;
}, now: Date): boolean {
  return now.getTime() >= cutoff && !!d.createdAt && d.createdAt.getTime() <= cutoff &&
    d.receivedAt.getTime() <= cutoff &&
    (!d.firstAttemptAt || d.firstAttemptAt.getTime() > cutoff) &&
    (!d.firstTwoWayAt || d.firstTwoWayAt.getTime() > cutoff);
}

export function parseBusinessInput(value: string | null, zone: string): Date | null {
  if (!value) return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(value);
  if (!match) {
    // Only explicit offsets may bypass business-local interpretation.
    if (!/(?:Z|[+-]\d\d:\d\d)$/.test(value)) return null;
    const absolute = new Date(value);
    return Number.isFinite(+absolute) ? absolute : null;
  }
  const [, year, month, day, hour, minute] = match.map(Number);
  const at = fromZonedParts({ year, month, day, hour, minute }, zone);
  const local = toZonedParts(at, zone);
  return dateKey(local) === value.slice(0, 10) && local.hour === hour && local.minute === minute ? at : null;
}

export function suggestedStage(current: DealStage, outcome: Outcome): DealStage {
  const candidate = effectOf(outcome).suggestedStage;
  if (isClosed(current)) return current;
  // Leaving voicemail about a sent quote must not roll a deal back to Contacting.
  if (candidate === "Contacting" && current !== "New Lead") return current;
  return candidate ?? current;
}

export function nextWorkingDay(now: Date, days: number, calendar: BusinessCalendar): Date {
  let cursor = now;
  for (let i = 0; i < days; i++) {
    const { year, month, day } = toZonedParts(cursor, calendar.timeZone);
    cursor = nextBusinessOpening(fromZonedParts({ year, month, day: day + 1 }, calendar.timeZone), calendar);
  }
  const { year, month, day } = toZonedParts(cursor, calendar.timeZone);
  const minute = Math.min(calendar.closeMinute - 1, Math.max(9 * 60, calendar.openMinute));
  return fromZonedParts({ year, month, day, hour: Math.floor(minute / 60), minute: minute % 60 }, calendar.timeZone);
}

export const NO_REPLY_OUTCOMES = ["No Answer", "Left Voicemail", "Sent Email", "Sent Text"] as const;
const noReplyReminder = "Check for a reply before following up";
const reviewReminder = "Review whether to pause outreach or close the opportunity";
const automaticReminders = new Set([
  "Make first contact", noReplyReminder, reviewReminder,
  "Review the estimate and check for a reply", "Check for a reply and review the next step",
]);

export function planAfterAttempt(input: {
  outcome: Outcome; stage: DealStage; now: Date; calendar: BusinessCalendar;
  priorUnanswered: number; appointment: Date | null;
  existingDate: Date | null; existingAction: string | null; snoozedUntil: Date | null;
  existingDateExplicit?: boolean;
}): { action: string; due: Date } | null {
  const { now, calendar, outcome, stage, appointment, existingDate, existingAction, snoozedUntil } = input;
  if (isClosed(stage)) return null;
  const waiting = NO_REPLY_OUTCOMES.some(o => o === outcome);
  const delay = waiting ? [1, 2, 4, 7][Math.min(3, input.priorUnanswered)] : outcome === "Not Ready" ? 14 : 1;
  let due = nextWorkingDay(now, delay, calendar);
  let action = waiting
    ? input.priorUnanswered >= 3 ? reviewReminder : noReplyReminder
    : effectOf(outcome).defaultNextAction ?? "Review the next step";
  // A booked appointment is a real commitment. Never synthesize its date.
  if (appointment && appointment > now) {
    due = appointment;
    action = "Attend the scheduled appointment";
  }
  // A logged attempt fulfills its automatic reminder even if made a little early.
  // A manually chosen date still wins when the employee kept the suggested text.
  if (existingDate && existingDate > now && existingAction?.trim() &&
      (input.existingDateExplicit || !automaticReminders.has(existingAction.trim())) &&
      (!appointment || appointment <= now || existingDate <= appointment) && outcome !== "Appointment Scheduled") {
    due = existingDate;
    action = existingAction;
  }
  if (snoozedUntil && snoozedUntil > due) {
    due = snoozedUntil;
    action = "Review the paused opportunity before resuming";
  }
  return { action, due };
}

export function repairPlan(input: {
  now: Date; calendar: BusinessCalendar; stage: DealStage; responded: boolean;
  receivedAt: Date; targetMinutes: number; action: string | null; due: Date | null;
  appointment: Date | null; snoozedUntil: Date | null; blocked: boolean;
}): { action: string; due: Date } | null {
  const { now, calendar, stage, responded, action, due, appointment, snoozedUntil, blocked } = input;
  if (isClosed(stage)) return null;
  const scheduled = appointment && appointment > now ? appointment : null;
  const paused = snoozedUntil && snoozedUntil > now ? snoozedUntil : null;
  const fallback = blocked ? "Internal review only. Do not contact"
    : scheduled ? "Attend the scheduled appointment"
    : paused ? "Review the paused opportunity"
    : !responded && stage === "New Lead" ? "Make first contact"
    : stage === "Estimate Sent" || stage === "Decision Pending" ? "Review the estimate and check for a reply"
    : "Check for a reply and review the next step";
  const keepLabel = !blocked && action?.trim() && !(responded && action === "Make first contact");
  // A past-due promise remains visible. Never push it out on a timer.
  const nextDate = due ?? paused ?? scheduled ?? addBusinessMinutes(
    responded || blocked ? now : input.receivedAt, input.targetMinutes, calendar,
  );
  const nextAction = keepLabel && action ? action : fallback;
  if (due && action === nextAction) return null;
  return { action: nextAction, due: nextDate };
}
