/**
 * Owner rule (Jared, 24 November 2026): prices on current jobs are locked in.
 * Cost book updates price new work only. A saved scope version priced on an
 * earlier cost book keeps its saved pricing on automatic re-pricing, on the
 * project page and when its QuickBooks estimate is created.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { lockedPricing } from "../app/lib/scopes/engine.ts";
import { COST_BOOK_VERSION } from "../app/lib/scopes/costbook.ts";

const priced = (costBookVersion: string) => ({ pricing: { lines: [], totals: { price: 12345 }, policy: { costBookVersion } } }) as never;

test("a version priced on an earlier cost book keeps its saved prices", async () => {
  const version = priced("6f2f1435e32e");
  assert.equal(await lockedPricing(version), (version as { pricing: unknown }).pricing);
});

test("a version priced on the current cost book is not locked", async () => {
  assert.equal(await lockedPricing(priced(COST_BOOK_VERSION)), null);
});

test("a version with no pricing yet is not locked", async () => {
  assert.equal(await lockedPricing(null), null);
  assert.equal(await lockedPricing({ pricing: null } as never), null);
});

test("a new scope prices on the release in force after a release change, and a saved scope keeps its digest", async () => {
  const { baselinePricing, runWithPricing } = await import("../lib/p5/pricingReleaseScope.ts");
  const { priceScope } = await import("../app/lib/scopes/pricing.ts");
  const { emptyScope, DEFAULT_SCOPE_SETTINGS } = await import("../app/lib/scopes/types.ts");
  const { forgetSitePricing, registerPricingSource, resetSitePricingMemory, sitePricing } = await import("../lib/p5/pricingReleaseClient.ts");
  const { fetchPricingRelease } = await import("../lib/p5/pricingReleaseClient.ts");
  const first = baselinePricing();
  const next = { ...first, version: "P5-BID-NEXT", digest: "c".repeat(64), source: "published" as const };
  const doc = emptyScope();
  doc.summary = "New scope after the release change";
  doc.tasks = [{
    id: "t1", title: "Install baseboard", description: "Install new baseboard.", phase: "construction", division: "06",
    bucket: "approved", certainty: "confirmed", performer: "subcontractor", evidence: [], costCode: "06-20-26",
    quantity: { measurementId: "m1" },
  }];
  doc.measurements = [{ id: "m1", label: "Baseboard length", value: 40, unit: "LF", status: "documented", evidence: [] }];
  const ctx = { service: "kitchen", finishTier: "mid" as const, settings: DEFAULT_SCOPE_SETTINGS, acknowledged: new Set<string>(), now: new Date("2026-12-04T12:00:00Z") };
  const saved = runWithPricing(first, () => priceScope(doc, ctx));
  const created = runWithPricing(next, () => priceScope(doc, ctx));
  assert.equal(saved.policy.pricingRelease?.digest, first.digest);
  assert.equal(created.policy.pricingRelease?.digest, next.digest);
  assert.notEqual(created.policy.pricingRelease?.digest, saved.policy.pricingRelease?.digest);
  resetSitePricingMemory();
  registerPricingSource(async () => next);
  forgetSitePricing();
  assert.equal((await sitePricing()).digest, next.digest);
  const locked = await lockedPricing({ pricing: saved } as never);
  assert.equal(locked?.policy.pricingRelease?.digest, first.digest);
  assert.equal(await lockedPricing({ pricing: created } as never), null);
  resetSitePricingMemory();
  registerPricingSource(version => fetchPricingRelease(version));
});

test("a version priced under another approved release keeps its saved prices, even on the same catalog", async () => {
  const { baselinePricing } = await import("../lib/p5/pricingReleaseScope.ts");
  const withRelease = (digest: string) => ({ pricing: { lines: [], totals: { price: 1 }, policy: { costBookVersion: COST_BOOK_VERSION, pricingRelease: { version: "P5-OLDER", digest, source: "published" } } } }) as never;
  const older = withRelease("a".repeat(64));
  assert.equal(await lockedPricing(older), (older as { pricing: unknown }).pricing);
  assert.equal(await lockedPricing(withRelease(baselinePricing().digest)), null);
});
