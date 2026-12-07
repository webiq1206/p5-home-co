/**
 * Server only. How a site learns which approved pricing release to price from.
 *
 * p5homeco.com owns the release (its database). It registers its own source at
 * startup. Every other family site fetches the active release from p5homeco.com
 * with a shared token, verifies its digest and schema, and prices from that:
 * an administrator publishes once and no site needs an edit or a deploy.
 *
 * Nothing unverified ever moves a price. A fetch that fails leaves the last
 * published or fetched release in use and marks this site stale. A missing
 * token, a failed fetch with no last good release, or a process told the
 * release is off does not quote the compiled book. Customers see Call for
 * pricing (owner, 4 December 2026, t2199u). The compiled book prices a
 * calculation only when P5_COMPILED_BOOK=test.
 *
 * The in-memory copy lasts 60 seconds, then the current published release is
 * fetched again. The fetch itself is cache: no-store.
 */
import { activePricing, compiledBookAllowed, setDefaultPricing, type ActivePricing } from "./pricingContext.ts";
import { baselinePricing, runWithPricing } from "./pricingReleaseScope.ts";
import {
  digestPricingSnapshot, requireCatalogCompatibility, validPricingDigest, validPricingVersion, validatePricingSnapshot,
} from "./pricingRelease.ts";
import { PRICE_BOOK, PRICE_BOOK_VERSION } from "./priceBook.ts";

export const P5_PRICING_RELEASE_URL = "https://p5homeco.com/api/pricing/release";
/** How long a loaded release is reused before the current published release is fetched again. */
export const PRICING_RELEASE_TTL_MS = 60_000;
const SOURCE = Symbol.for("p5.pricing.source");
type Source = (version?: string) => Promise<ActivePricing>;
const TIMEOUT_MS = 8_000;
const ALERT_GAP_MS = 60 * 60 * 1000;

let cached: { at: number; release: ActivePricing } | null = null;
let lastGood: ActivePricing | null = null;
let lastProblem: { at: string; message: string } | null = null;
let lastFetch: { at: string; status: number } | null = null;
let clock = () => Date.now();
const alertedAt = new Map<string, number>();
const byVersion = new Map<string, ActivePricing>();
type PricingAlert = (subject: string, text: string) => Promise<void>;
let alertSink: PricingAlert | null = null;

/** p5homeco.com registers the mailer. The client never imports the mail stack, so brands can sync this file. */
export function registerPricingAlert(send: PricingAlert): void {
  alertSink = send;
}

/** One note per key per hour. The token is never part of the message. */
export async function alertPricing(key: string, subject: string, text: string): Promise<void> {
  console.error("[pricing-release]", subject);
  const now = clock();
  if (now - (alertedAt.get(key) ?? 0) < ALERT_GAP_MS) return;
  alertedAt.set(key, now);
  if (!alertSink) return;
  await alertSink(subject, text).catch(error => console.error("[pricing-release] alert failed:", (error as Error).message));
}

/** Tests advance this to prove the 60 second copy is fetched again. Production leaves it unset. */
export function setPricingClock(fn: (() => number) | null): void {
  clock = fn ?? (() => Date.now());
}

export type PricingMode = "release" | "stale" | "unavailable";

export function pricingMode(release: ActivePricing | null | undefined): PricingMode {
  if (!release || release.source === "unavailable" || release.source === "baseline") return "unavailable";
  if (release.source === "cached") return "stale";
  return "release";
}

/** A result that must not be quoted. The snapshot is empty on purpose. */
export function unavailablePricing(): ActivePricing {
  const base = baselinePricing();
  return {
    version: "unavailable",
    digest: "0".repeat(64),
    snapshot: { ...base.snapshot, lines: [] },
    source: "unavailable",
    generation: null,
  };
}

/** Site name sent as X-P5-Site. Brands set P5_SITE_ID. Never the token. */
export function pricingSiteId(env: Readonly<Record<string, string | undefined>> = process.env): string {
  const named = env.P5_SITE_ID?.trim() || "";
  return /^[a-z0-9][a-z0-9.-]{0,63}$/i.test(named) ? named : "unconfigured";
}

/** p5homeco.com registers its database reader here (instrumentation). */
export function registerPricingSource(source: Source): void {
  (globalThis as Record<symbol, unknown>)[SOURCE] = source;
}

/** Verify a release received over the network exactly as the database reader verifies a stored one. */
export function verifyReleasePayload(body: unknown): ActivePricing {
  const value = body as { version?: unknown; digest?: unknown; generation?: unknown; snapshot?: unknown };
  if (!value || !validPricingVersion(value.version) || !validPricingDigest(value.digest)) throw new Error("The pricing release receipt is invalid.");
  const snapshot = validatePricingSnapshot(value.snapshot);
  if (digestPricingSnapshot(snapshot) !== value.digest) throw new Error("The pricing release digest did not match its contents.");
  requireCatalogCompatibility(snapshot, PRICE_BOOK);
  const generation = typeof value.generation === "number" && Number.isSafeInteger(value.generation) ? value.generation : null;
  return { version: value.version, digest: value.digest, snapshot, generation, source: "fetched" };
}

export async function fetchPricingRelease(version?: string, fetcher: typeof fetch = fetch, env: Readonly<Record<string, string | undefined>> = process.env): Promise<ActivePricing> {
  const token = env.P5_PRICING_RELEASE_TOKEN?.trim();
  if (!token) {
    lastFetch = { at: new Date(clock()).toISOString(), status: 0 };
    throw Object.assign(new Error("The pricing release token is not configured."), { status: 0 });
  }
  const url = new URL(env.P5_PRICING_RELEASE_URL?.trim() || P5_PRICING_RELEASE_URL);
  if (url.protocol !== "https:" && url.hostname !== "localhost" && url.hostname !== "127.0.0.1") throw new Error("The pricing release address must use HTTPS.");
  if (version) url.searchParams.set("version", version);
  const response = await fetcher(url, {
    headers: { authorization: `Bearer ${token}`, accept: "application/json", "x-p5-site": pricingSiteId(env) },
    signal: AbortSignal.timeout(TIMEOUT_MS), cache: "no-store",
  });
  lastFetch = { at: new Date(clock()).toISOString(), status: response.status };
  if (!response.ok) throw Object.assign(new Error(`The pricing release request failed (${response.status}).`), { status: response.status });
  const body = await response.json() as { baseline?: boolean; unavailable?: boolean };
  // Nothing published, or p5homeco.com is refusing to quote the compiled book.
  if (body?.baseline === true || body?.unavailable === true) throw Object.assign(new Error("No approved pricing release is published."), { status: response.status });
  return verifyReleasePayload(body);
}

function source(): Source {
  const registered = (globalThis as Record<symbol, unknown>)[SOURCE];
  return typeof registered === "function" ? registered as Source : version => fetchPricingRelease(version);
}

/** Drop a token or a dollar amount before a problem string can leave the server. */
export function sanitizePricingProblem(message: string, env: Readonly<Record<string, string | undefined>> = process.env): string {
  const token = env.P5_PRICING_RELEASE_TOKEN?.trim() ?? "";
  let text = message.slice(0, 300);
  if (token) text = text.split(token).join("[redacted]");
  return text.replace(/Bearer\s+\S+/gi, "Bearer [redacted]").replace(/\$\s?\d[\d,]*(?:\.\d+)?/g, "[amount]");
}

function rememberProblem(message: string): void {
  lastProblem = { at: new Date().toISOString(), message: sanitizePricingProblem(message) };
}

function quotable(release: ActivePricing): boolean {
  return release.source === "published" || release.source === "fetched";
}

function install(release: ActivePricing, at = clock()): ActivePricing {
  cached = { at, release };
  if (release.source === "unavailable") setDefaultPricing(undefined);
  else {
    byVersion.set(release.version, release);
    setDefaultPricing(release);
  }
  return release;
}

/** Last published or fetched release, marked stale. Null when there is nothing safe to keep. */
function staleCopy(reason: string): ActivePricing | null {
  if (!lastGood || !quotable(lastGood)) return null;
  const release: ActivePricing = { ...lastGood, source: "cached" };
  const gap = `Pricing is stale: the last fetch failed, so this site is still using ${release.version}. ${reason}`;
  rememberProblem(gap);
  console.error("[pricing-release]", lastProblem?.message);
  void alertPricing("stale", "Pricing release is stale", gap);
  return install(release);
}

function hold(reason: string): ActivePricing {
  rememberProblem(reason);
  console.error("[pricing-release] pricing unavailable:", reason);
  void alertPricing("unavailable", "Pricing unavailable", `This site cannot price from the published release (${reason}). Customers are shown Call for pricing.`);
  if (compiledBookAllowed()) return install(baselinePricing());
  return install(unavailablePricing());
}

/**
 * Digest of the release this process is pricing from. The compiled price book
 * hash when nothing has been loaded, so a cache key still changes if the book
 * compiled into the build changes.
 */
export function activeReleaseDigest(): string {
  return activePricing()?.digest ?? PRICE_BOOK_VERSION;
}

/** The release this site prices from right now. Never throws. A failed fetch keeps the last published release and marks it stale. */
export async function sitePricing(): Promise<ActivePricing> {
  if (process.env.P5_PRICING_RELEASE === "off") return hold("Pricing release mode is off.");
  const now = clock();
  if (cached && now - cached.at < PRICING_RELEASE_TTL_MS) return cached.release;
  try {
    const release = await source()();
    if (quotable(release)) {
      lastGood = release;
      lastProblem = null;
      return install(release, now);
    }
    // A reader that still answers with the compiled book is not a published release.
    const kept = staleCopy("The release source did not return a published release.");
    return kept ?? hold("No approved pricing release is published.");
  } catch (error) {
    const message = String((error as Error)?.message || error);
    const status = (error as { status?: number }).status;
    if (typeof status === "number") lastFetch = { at: new Date(now).toISOString(), status };
    const kept = staleCopy(message);
    return kept ?? hold(message);
  }
}

/** Load the release at startup so a status read is not the first thing that resolves it. Never throws. */
export async function warmSitePricing(): Promise<ReturnType<typeof sitePricingHealth>> {
  await sitePricing();
  return sitePricingHealth();
}

/** A named approved version (a queued job finishing under the release it started with). Throws when it cannot be verified. */
export async function sitePricingVersion(version: string): Promise<ActivePricing> {
  const known = byVersion.get(version);
  if (known) return known;
  const base = baselinePricing();
  const active = await sitePricing();
  if (active.version === version) return active;
  let release: ActivePricing;
  try { release = await source()(version); }
  catch (error) { if (version === base.version && compiledBookAllowed()) return base; throw error; }
  if (release.version !== version) throw new Error("The requested pricing version is not available.");
  byVersion.set(version, release);
  return release;
}

/** Resolve the release once and run the whole calculation inside it. */
export async function withSitePricing<T>(fn: (release: ActivePricing) => T | Promise<T>, version?: string): Promise<T> {
  const release = version ? await sitePricingVersion(version) : await sitePricing();
  if (release.source === "unavailable") {
    const { PricingUnavailableError } = await import("./pricingContext.ts");
    throw new PricingUnavailableError();
  }
  return runWithPricing(release, () => fn(release));
}

export function forgetSitePricing(): void { cached = null; }
/** Test isolation. Production code uses forgetSitePricing, which keeps the last verified release. */
export function resetSitePricingMemory(): void {
  cached = null; lastGood = null; lastProblem = null; lastFetch = null; byVersion.clear(); alertedAt.clear(); setPricingClock(null); setDefaultPricing(undefined);
}
export function sitePricingHealth() {
  const active = cached?.release ?? null;
  const mode = pricingMode(active);
  const published = lastGood && quotable(lastGood) ? lastGood : null;
  const showing = mode === "unavailable" ? null : active;
  return {
    active: showing ? { version: showing.version, digest: showing.digest, source: showing.source } : null,
    lastVerified: lastGood ? { version: lastGood.version, digest: lastGood.digest, source: lastGood.source } : null,
    lastProblem: lastProblem ? { at: lastProblem.at, message: sanitizePricingProblem(lastProblem.message) } : null,
    tokenConfigured: Boolean(process.env.P5_PRICING_RELEASE_TOKEN?.trim()),
    releaseModeOff: process.env.P5_PRICING_RELEASE === "off",
    fallbackWhilePublished: mode === "stale" && Boolean(published),
    mode,
    version: showing?.version ?? null,
    digest: showing?.digest ?? null,
    fetchedAt: lastFetch?.at ?? null,
    lastFetchStatus: lastFetch?.status ?? null,
  };
}
