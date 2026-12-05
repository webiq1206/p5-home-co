/**
 * The public release status must report the release this process actually
 * loaded, and its health must not carry the fetch token or a price.
 */
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import test from "node:test";

import { PRICE_BOOK_VERSION, priceBookSummary } from "../lib/p5/priceBook.ts";
import { documentScopeFingerprint, pricingScopeFingerprint } from "../lib/p5/pricingCache.ts";
import { EMPTY_CONFIGURATION } from "../lib/p5/costBook.ts";
import { compiledBookAllowed, setDefaultPricing, type ActivePricing } from "../lib/p5/pricingContext.ts";
import { activeBook } from "../lib/p5/priceBook.ts";
import type { ReviewedScope } from "../lib/p5/scope.ts";
import { baselinePricing } from "../lib/p5/pricingReleaseScope.ts";
import {
  fetchPricingRelease, registerPricingSource, resetSitePricingMemory, sanitizePricingProblem, sitePricing, sitePricingHealth, warmSitePricing,
} from "../lib/p5/pricingReleaseClient.ts";

const published = (): ActivePricing => ({ ...baselinePricing(), version: "P5-BID-2026-11-29", source: "published", generation: 4 });

function restoreEnv(name: string, value: string | undefined) {
  if (value === undefined) delete process.env[name];
  else process.env[name] = value;
}

test("unset NODE_ENV does not price from the compiled book", async () => {
  assert.equal(compiledBookAllowed({}), false);
  assert.equal(compiledBookAllowed({ NODE_ENV: "" }), false);
  assert.equal(compiledBookAllowed({ NODE_ENV: "production" }), false);
  assert.equal(compiledBookAllowed({ NODE_ENV: "Production" }), false);
  assert.equal(compiledBookAllowed({ NODE_ENV: "development" }), true);
  assert.equal(compiledBookAllowed({ NODE_ENV: "test" }), true);
  assert.equal(compiledBookAllowed({ P5_COMPILED_BOOK: "test" }), true);
  assert.equal(compiledBookAllowed({ NODE_TEST_CONTEXT: "child-v8" }), true);

  const saved = {
    NODE_ENV: process.env.NODE_ENV,
    NODE_TEST_CONTEXT: process.env.NODE_TEST_CONTEXT,
    P5_COMPILED_BOOK: process.env.P5_COMPILED_BOOK,
    P5_PRICING_RELEASE: process.env.P5_PRICING_RELEASE,
  };
  delete process.env.NODE_ENV;
  delete process.env.NODE_TEST_CONTEXT;
  delete process.env.P5_COMPILED_BOOK;
  delete process.env.P5_PRICING_RELEASE;
  resetSitePricingMemory();
  registerPricingSource(async () => { throw new Error("No approved pricing release is published."); });
  try {
    const loaded = await sitePricing();
    assert.equal(loaded.source, "unavailable");
    const health = sitePricingHealth();
    assert.equal(health.mode, "unavailable");
    assert.equal(health.active, null);
    assert.throws(() => activeBook(), /Call for pricing/);
  } finally {
    restoreEnv("NODE_ENV", saved.NODE_ENV);
    restoreEnv("NODE_TEST_CONTEXT", saved.NODE_TEST_CONTEXT);
    restoreEnv("P5_COMPILED_BOOK", saved.P5_COMPILED_BOOK);
    restoreEnv("P5_PRICING_RELEASE", saved.P5_PRICING_RELEASE);
    resetSitePricingMemory();
    registerPricingSource(version => fetchPricingRelease(version));
  }
});

test("a status read sees the loaded release only after sitePricing", async () => {
  resetSitePricingMemory();
  assert.equal(priceBookSummary().release, null);
  registerPricingSource(async () => published());
  const loaded = await sitePricing();
  const summary = priceBookSummary().release;
  assert.equal(summary?.version, loaded.version);
  assert.equal(summary?.digest, loaded.digest);
  assert.equal(summary?.source, "published");
  assert.equal(summary?.version, "P5-BID-2026-11-29");
  resetSitePricingMemory();
  registerPricingSource(version => fetchPricingRelease(version));
});

test("pricing health reports the switch and a sanitized problem, never the token or a price", async () => {
  const token = "release-token-value-not-for-output-24";
  const savedToken = process.env.P5_PRICING_RELEASE_TOKEN;
  const savedMode = process.env.P5_PRICING_RELEASE;
  process.env.P5_PRICING_RELEASE_TOKEN = token;
  process.env.P5_PRICING_RELEASE = "off";
  resetSitePricingMemory();
  await sitePricing();
  const off = sitePricingHealth();
  assert.equal(off.tokenConfigured, true);
  assert.equal(off.releaseModeOff, true);
  assert.equal(off.mode, "unavailable");
  assert.equal(off.active, null);
  assert.equal(JSON.stringify(off).includes(token), false);

  process.env.P5_PRICING_RELEASE = "";
  resetSitePricingMemory();
  registerPricingSource(async () => { throw new Error(`Bearer ${token} rejected. Cost $125.00`); });
  await sitePricing();
  const failed = sitePricingHealth();
  assert.equal(failed.tokenConfigured, true);
  assert.equal(failed.releaseModeOff, false);
  assert.equal(failed.mode, "unavailable");
  assert.equal(failed.active, null);
  assert.match(failed.lastProblem?.message ?? "", /\[redacted\]/);
  assert.match(failed.lastProblem?.message ?? "", /\[amount\]/);
  assert.equal(JSON.stringify(failed).includes(token), false);
  assert.doesNotMatch(JSON.stringify(failed), /\$125|margin|markup/);
  assert.equal(sanitizePricingProblem(`token ${token}`), "token [redacted]");

  restoreEnv("P5_PRICING_RELEASE_TOKEN", savedToken);
  restoreEnv("P5_PRICING_RELEASE", savedMode);
  resetSitePricingMemory();
  registerPricingSource(version => fetchPricingRelease(version));
});

test("a cached or baseline price while a release is published is logged and marked on the health", async () => {
  const savedMode = process.env.P5_PRICING_RELEASE;
  process.env.P5_PRICING_RELEASE = "";
  resetSitePricingMemory();
  const notes: string[] = [];
  const original = console.error;
  console.error = (...parts: unknown[]) => { notes.push(parts.map(String).join(" ")); };
  try {
    registerPricingSource(async () => published());
    await sitePricing();
    registerPricingSource(async () => { throw new Error("The pricing release request failed (503)."); });
    const { forgetSitePricing } = await import("../lib/p5/pricingReleaseClient.ts");
    forgetSitePricing();
    const loaded = await sitePricing();
    assert.equal(loaded.source, "cached");
    const health = sitePricingHealth();
    assert.equal(health.mode, "stale");
    assert.equal(health.fallbackWhilePublished, true);
    assert.equal(health.active?.source, "cached");
    assert.equal(health.active?.version, "P5-BID-2026-11-29");
    assert.match(health.lastProblem?.message ?? "", /Pricing is stale/);
    assert.match(health.lastProblem?.message ?? "", /P5-BID-2026-11-29/);
    assert.match(notes.join("\n"), /\[pricing-release\] Pricing release is stale/);
  } finally {
    console.error = original;
    restoreEnv("P5_PRICING_RELEASE", savedMode);
    resetSitePricingMemory();
    registerPricingSource(version => fetchPricingRelease(version));
  }
});

test("warmSitePricing loads the release before any priced request", async () => {
  resetSitePricingMemory();
  registerPricingSource(async () => published());
  const health = await warmSitePricing();
  assert.equal(health.active?.version, "P5-BID-2026-11-29");
  assert.equal(health.active?.source, "published");
  assert.equal(priceBookSummary().release?.digest, health.active?.digest);
  resetSitePricingMemory();
  registerPricingSource(version => fetchPricingRelease(version));
});

test("two release digests make two price cache entries for the same scope", () => {
  const scope = { text: "Replace a faucet.", answers: { service: "handyman" }, extraction: null, uploads: [], reviewedAt: "2026-12-04T00:00:00.000Z", corrections: [] } as ReviewedScope;
  const first = baselinePricing();
  const second: ActivePricing = { ...first, version: "P5-BID-2026-11-29", digest: "b".repeat(64), source: "published" };
  const store = new Map<string, { price: number }>();
  const save = (digestRelease: ActivePricing | undefined, price: number) => {
    setDefaultPricing(digestRelease);
    const key = pricingScopeFingerprint(scope, EMPTY_CONFIGURATION);
    store.set(key, { price });
    return key;
  };
  const unloaded = save(undefined, 0);
  const baselineKey = save(first, 100);
  const publishedKey = save(second, 125);
  assert.notEqual(baselineKey, publishedKey);
  assert.notEqual(unloaded, baselineKey);
  assert.notEqual(unloaded, publishedKey);
  assert.equal(store.size, 3);
  setDefaultPricing(second);
  assert.equal(store.get(pricingScopeFingerprint(scope, EMPTY_CONFIGURATION))?.price, 125);
  setDefaultPricing(first);
  assert.equal(store.get(pricingScopeFingerprint(scope, EMPTY_CONFIGURATION))?.price, 100);
  assert.notEqual(documentScopeFingerprint(scope, EMPTY_CONFIGURATION), (() => {
    setDefaultPricing(second);
    return documentScopeFingerprint(scope, EMPTY_CONFIGURATION);
  })());
  setDefaultPricing(undefined);
  assert.equal(pricingScopeFingerprint(scope, EMPTY_CONFIGURATION), unloaded);
  assert.equal(PRICE_BOOK_VERSION.length, 12);
});

test("the public release route loads pricing before it reads the book and returns health", () => {
  const route = readFileSync(new URL("../app/api/p5-estimator/release/route.ts", import.meta.url), "utf8");
  assert.ok(route.indexOf("await sitePricing()") < route.indexOf("priceBookSummary()"));
  assert.match(route, /pricingRelease:sitePricingHealth\(\)/);
  assert.doesNotMatch(route, /P5_PRICING_RELEASE_TOKEN|margin|markup/);
  const startup = new URL("../instrumentation-node.ts", import.meta.url);
  if (existsSync(startup)) assert.match(readFileSync(startup, "utf8"), /warmSitePricing\(\)/);
});
