/**
 * Which approved pricing release a calculation uses. Browser-safe: no Node import.
 *
 * Every price is computed from ONE approved release: the catalog lines and the
 * bid rules published together. A server entry point resolves the release once
 * and runs the whole calculation inside it (pricingReleaseScope.ts); the book
 * and policy helpers read it through activePricing().
 *
 * The catalog compiled into this build is the old book. It prices a calculation
 * only on an explicit switch: P5_COMPILED_BOOK=test, NODE_TEST_CONTEXT, or
 * NODE_ENV exactly "development" or "test". Unset, production, or any other
 * value never uses it: no published, fetched, or stale release means pricing
 * is unavailable (owner, 4 December 2026, t2199u).
 */
import type { PricingSnapshot } from "./pricingRelease.ts";

export type ActivePricing = {
  /** The approved release version, for example P5-BID-2026-12-01. */
  version: string;
  /** SHA-256 of the canonical snapshot. */
  digest: string;
  snapshot: PricingSnapshot;
  /** Where it came from. "unavailable" is not a book: nothing may be quoted from it. */
  source: "published" | "fetched" | "cached" | "baseline" | "unavailable";
  generation?: number | null;
};

/**
 * The compiled book may price a calculation only on an explicit switch.
 * Anything else, including an unset NODE_ENV, stays closed: a missing
 * published release is "Call for pricing" (owner, 4 December 2026, t2199u).
 * node --test sets NODE_TEST_CONTEXT. Local `next dev` sets NODE_ENV to
 * development. A Replit app with NODE_ENV unset does not get the book.
 */
export function compiledBookAllowed(env: Record<string, string | undefined> | undefined = typeof process === "undefined" ? undefined : process.env): boolean {
  if (!env) return false;
  if (env.P5_COMPILED_BOOK === "test" || env.NODE_TEST_CONTEXT) return true;
  return env.NODE_ENV === "development" || env.NODE_ENV === "test";
}

/** A customer path hit this instead of quoting the compiled book. */
export class PricingUnavailableError extends Error {
  readonly code = "pricing-unavailable";
  constructor(message = "Call for pricing.") {
    super(message);
    this.name = "PricingUnavailableError";
  }
}

const KEY = Symbol.for("p5.pricing.active");
type Reader = () => ActivePricing | undefined;

/** Installed once by the server scope module. Never called from a browser. */
export function installPricingReader(reader: Reader): void {
  (globalThis as Record<symbol, unknown>)[KEY] = reader;
}

const DEFAULT = Symbol.for("p5.pricing.default");
/** The release this process last verified. Used when a calculation runs outside a request scope. */
export function setDefaultPricing(release: ActivePricing | undefined): void {
  (globalThis as Record<symbol, unknown>)[DEFAULT] = release;
}

/** The release this calculation runs in, or undefined for the compiled baseline. */
export function activePricing(): ActivePricing | undefined {
  const reader = (globalThis as Record<symbol, unknown>)[KEY];
  const scoped = typeof reader === "function" ? (reader as Reader)() : undefined;
  return scoped ?? ((globalThis as Record<symbol, unknown>)[DEFAULT] as ActivePricing | undefined);
}

/** What a saved estimate records so it can always be traced to the exact release. */
export type PricingReceiptRef = { version: string; digest: string; source: ActivePricing["source"] };
