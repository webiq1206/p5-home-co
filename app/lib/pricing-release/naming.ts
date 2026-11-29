/**
 * One-tap publishing (owner, 29 November 2026: "just make this easier"; "the
 * version, reason, etc should all just auto populate and be editable if I
 * want"). The administrator never has to type a version name, a reason or a
 * verification note: the version is named for the day it is published and the
 * reason and the record of what was reviewed are written from the preview.
 * The publish sheet shows all three filled in, and each can be edited. Nothing here moves
 * a price: it only names and describes what the store then stages and publishes.
 */
import { validPricingVersion } from "../../../lib/p5/pricingRelease.ts";

type Known = { version: string; digest: string; approved: boolean };

/** The business day in Boise, as YYYY-MM-DD. */
export function releaseDay(now: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Boise", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
}

/**
 * The version a candidate is published under. A candidate already staged and
 * never published (an earlier attempt that stopped half way) keeps its name, so
 * a retry never leaves a second copy. Otherwise it is P5-BID-<day>, then
 * P5-BID-<day>-2, -3 and so on when that day's name is taken.
 */
export function chooseReleaseVersion(digest: string, known: readonly Known[], now: Date = new Date()): { version: string; reuse: boolean } {
  const waiting = known.find(release => release.digest === digest && !release.approved);
  if (waiting) return { version: waiting.version, reuse: true };
  const taken = new Set(known.map(release => release.version));
  const base = `P5-BID-${releaseDay(now)}`;
  for (let n = 1; n < 500; n += 1) {
    const version = n === 1 ? base : `${base}-${n}`;
    if (!taken.has(version) && validPricingVersion(version)) return { version, reuse: false };
  }
  throw new Error("No version name is free for today.");
}

const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? "" : "s"}`;

/** The audit row's reason and what was checked, written from the preview. */
export function releaseAudit(counts: { rates: number; rules: number; wording: number; lines: number }, note: string): { reason: string; verification: string } {
  const typed = note.replace(/\s+/g, " ").trim().slice(0, 600);
  const reason = typed.length >= 8 ? typed : `Published from the P5 Cost Book.${typed ? ` Note: ${typed}` : ""}`;
  const verification = `Previewed ${plural(counts.lines, "catalog line")}: ${plural(counts.rates, "rate change")}, ${plural(counts.rules, "rule change")}, ${plural(counts.wording, "wording change")}.`;
  return { reason, verification };
}

/** What the sheet is filled in with when a saved version is published or an earlier one restored. */
export const defaultReason = (action: "publish" | "rollback") =>
  action === "publish" ? "Published from the P5 Cost Book." : "Earlier approved release restored by an administrator.";
export const DEFAULT_CHECK = "Confirmed on the pricing screen.";
