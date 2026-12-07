/**
 * Where pricing health checks are kept, and the two automatic runs: once a
 * night at 9 PM Boise time, and once after every publish or restore. Both are
 * started by the existing watchdog tick, so there is no second scheduler.
 *
 * An email goes to the administrators only when something is wrong. A clean
 * check writes its row and says nothing.
 */
import { isMissingRelation, isUniqueViolation, query, queryOne } from "../db.ts";
import { activeTransport, type Transport } from "../notifications/transport.ts";
import { boiseDate, boiseHour, checkPricingHealth, renderHealthAlert, type HealthKind, type HealthReport } from "./health.ts";
import { activeRelease } from "./runtime.ts";

type Row = { checked_at: Date; kind: HealthKind; expected_version: string; expected_digest: string; generation: string | null; status: HealthReport["status"]; sites: HealthReport["sites"] };

export async function latestPricingHealth(): Promise<(Omit<HealthReport, "expected"> & { expected: { version: string; digest: string } }) | null> {
  try {
    const row = await queryOne<Row>("SELECT checked_at, kind, expected_version, expected_digest, generation::text, status, sites FROM p5_pricing_health ORDER BY checked_at DESC LIMIT 1");
    if (!row) return null;
    return { status: row.status, kind: row.kind, checkedAt: row.checked_at.toISOString(), expected: { version: row.expected_version, digest: row.expected_digest }, sites: row.sites };
  } catch (error) { if (isMissingRelation(error)) return null; throw error; }
}

async function alertAdministrators(report: HealthReport, transport: Transport): Promise<boolean> {
  const people = (await query<{ email: string }>("SELECT email FROM app_user WHERE role = 'administrator' AND is_active ORDER BY id"));
  const message = renderHealthAlert(report);
  let sent = false;
  for (const person of people) {
    if (!person.email.includes("@")) continue;
    const result = await transport.send(person.email, message);
    if (result.ok) sent = true; else console.error("[pricing-health] alert not sent:", result.error);
  }
  return sent;
}

/** Run a check now and keep it. A daily check that another tick already made answers null. */
export async function recordPricingHealth(kind: HealthKind, options: { now?: Date; fetcher?: typeof fetch; transport?: Transport; token?: string } = {}): Promise<HealthReport | null> {
  const now = options.now ?? new Date();
  const report = await checkPricingHealth(await activeRelease(), kind, { now, fetcher: options.fetcher, token: options.token });
  let id: string;
  try {
    const row = await queryOne<{ id: string }>(
      `INSERT INTO p5_pricing_health (checked_at, kind, boise_date, expected_version, expected_digest, generation, status, sites)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb) RETURNING id::text`,
      [now, kind, boiseDate(now), report.expected.version, report.expected.digest, report.expected.generation, report.status, JSON.stringify(report.sites)]);
    id = row!.id;
  } catch (error) {
    if (isUniqueViolation(error)) return null;
    throw error;
  }
  // A person looking at the screen already sees the result; the automatic runs tell the administrators.
  if (report.status !== "green" && kind !== "manual") {
    try {
      if (await alertAdministrators(report, options.transport ?? activeTransport())) await query("UPDATE p5_pricing_health SET alerted = true WHERE id = $1", [id]);
    } catch (error) { console.error("[pricing-health] alert failed:", (error as Error).message); }
  }
  return report;
}

/** Sites adopt a release within a minute. Give them a little longer before judging them. */
const AFTER_RELEASE_MS = 3 * 60_000;

/** Called on every watchdog tick. Cheap when there is nothing to do. Never throws. */
export async function settlePricingHealth(options: { now?: Date; fetcher?: typeof fetch; transport?: Transport; token?: string } = {}): Promise<"daily" | "release" | null> {
  const now = options.now ?? new Date();
  try {
    const state = await queryOne<{ activated_at: Date | null; last_check: Date | null; daily: boolean }>(
      `SELECT (SELECT max(activated_at) FROM p5_pricing_release_activation) AS activated_at,
              (SELECT max(checked_at) FROM p5_pricing_health) AS last_check,
              EXISTS (SELECT 1 FROM p5_pricing_health WHERE kind = 'daily' AND boise_date = $1) AS daily`, [boiseDate(now)]);
    if (!state) return null;
    const released = state.activated_at?.getTime() ?? 0;
    if (released && now.getTime() - released >= AFTER_RELEASE_MS && (state.last_check?.getTime() ?? 0) < released + AFTER_RELEASE_MS) {
      return (await recordPricingHealth("release", options)) ? "release" : null;
    }
    if (boiseHour(now) >= 21 && !state.daily) return (await recordPricingHealth("daily", options)) ? "daily" : null;
    return null;
  } catch (error) {
    if (!isMissingRelation(error)) console.error("[pricing-health] check failed:", (error as Error).message);
    return null;
  }
}
