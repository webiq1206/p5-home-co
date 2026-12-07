/**
 * The calculation check every site runs on the release it prices from.
 *
 * The expected figures below were worked out by hand from the cost book rows
 * and the Pricing Policy sheet, not by the engine:
 *   price = the next whole dollar at or above the greater of
 *           direct / (1 - 0.20 - net target)   and   direct / (1 - gross target)
 * with the probe's fixed 20% company cost rate. A margin is a share of the
 * selling price: $1,000 at 30% gross is $1,428.57, never $1,300.
 */
import assert from "node:assert/strict";
import test from "node:test";

import { PROBE_FIXED_CODES, PROBE_RATE_CASES, PRICING_PROBE_VERSION, runPricingProbe } from "../lib/p5/pricingProbe.ts";
import { baselinePricing } from "../lib/p5/pricingReleaseScope.ts";
import { digestPricingSnapshot } from "../lib/p5/pricingRelease.ts";
import type { ActivePricing } from "../lib/p5/pricingContext.ts";

const line = (result: ReturnType<typeof runPricingProbe>, id: string) => {
  const found = result.lines.find(item => item.id === id);
  assert.ok(found, id);
  return found;
};

test("the fixed selling prices are the policy's and are never marked up", () => {
  const result = runPricingProbe(baselinePricing());
  const expected: Record<string, number> = { "01-01-01": 95, "01-01-04": 380, "01-01-05": 760, "01-01-07": 135, "01-01-08": 50, "01-31-02": 125 };
  for (const code of PROBE_FIXED_CODES) assert.equal(line(result, `fixed-${code}`).price, expected[code], code);
  assert.deepEqual(result.missing, []);
  assert.equal(result.probeVersion, PRICING_PROBE_VERSION);
});

test("baseline book, every class: prices worked out by hand", () => {
  const result = runPricingProbe(baselinePricing());
  // [case, unit cost, direct, class, net, gross, price]
  const hand: [string, number, number, string, number, number, number][] = [
    // Installed cabinets, 20% net and 32% gross. 10 LF x 188.24 = 1,882.40; / 0.60 = 3,137.33; / 0.68 = 2,768.24.
    ["installed-base-cabinets-10lf-builder", 188.24, 1882.4, "installed-cabinets", 0.2, 0.32, 3138],
    ["installed-base-cabinets-10lf-mid", 317.41, 3174.1, "installed-cabinets", 0.2, 0.32, 5291],
    ["installed-base-cabinets-10lf-high", 522.52, 5225.2, "installed-cabinets", 0.2, 0.32, 8709],
    ["installed-base-cabinets-10lf-luxury", 821.1, 8211, "installed-cabinets", 0.2, 0.32, 13685],
    // Retail supply, 20% net and 30% gross. 12 LF x 129.82 = 1,557.84; / 0.60 = 2,596.40.
    ["supply-wall-cabinets-12lf-builder", 129.82, 1557.84, "retail-cabinets", 0.2, 0.3, 2597],
    ["supply-wall-cabinets-12lf-luxury", 571.2, 6854.4, "retail-cabinets", 0.2, 0.3, 11424],
    ["installed-sink-base", 775, 775, "installed-cabinets", 0.2, 0.32, 1292],
    ["supply-end-panels", 500, 1000, "retail-cabinets", 0.2, 0.3, 1667],
    // Same-layout kitchen, 18% net: 10,000 / 0.62 = 16,129.03.
    ["kitchen-refresh-builder", 10000, 10000, "same-layout-kitchen", 0.18, 0.3, 16130],
    ["kitchen-refresh-luxury", 35000, 35000, "same-layout-kitchen", 0.18, 0.3, 56452],
    // Moving walls makes it a complex remodel, 20% net and 35% gross: 51,000 / 0.60 = 85,000.
    ["kitchen-complete-structural-mid", 51000, 51000, "complex-remodel", 0.2, 0.35, 85000],
    ["powder-room", 4930, 4930, "standard-remodel", 0.18, 0.32, 7952],
    ["whole-home-1800sf", 110, 198000, "complex-remodel", 0.2, 0.35, 330000],
    // Protected classes carry no gross target of their own, 20% net: 480,000 / 0.60.
    ["new-home-2400sf", 200, 480000, "protected", 0.2, 0, 800000],
    ["garage-conversion-480sf", 68, 32640, "protected", 0.2, 0, 54400],
    ["in-law-addition", 91800, 91800, "protected", 0.2, 0, 153000],
    // A 15% remodel premium on a 450 line is 517.50; / 0.62 = 834.68; / 0.68 = 761.03.
    ["shower-curb-remodel", 517.5, 517.5, "standard-remodel", 0.18, 0.32, 835],
    // Short work: the 40% gross target governs. 255 / 0.60 = 425 exactly; 255 / 0.62 = 411.29.
    ["toilet-short-visit", 255, 255, "short-service", 0.18, 0.4, 425],
    // 4.05 with a 5% remodel premium is 4.25 a square foot; 900 SF = 3,825; / 0.62 = 6,169.35.
    ["interior-paint-900sf", 4.25, 3825, "standard-remodel", 0.18, 0.32, 6170],
  ];
  for (const [id, unitCost, direct, jobClass, net, gross, price] of hand) {
    const found = line(result, id);
    assert.equal(found.kind, "rate");
    if (found.kind !== "rate") continue;
    assert.deepEqual([found.unitCost, found.direct, found.jobClass, found.netTarget, found.grossTarget, found.price],
      [unitCost, direct, jobClass, net, gross, price], id);
    // The hard floor: no case may leave less than 15% net after the 20% company cost.
    assert.ok((price * 0.8 - direct) / price >= 0.15, `${id} keeps the 15% minimum`);
  }
});

test("every finish tier is priced on its own, never as an average", () => {
  const result = runPricingProbe(baselinePricing());
  for (const family of ["installed-base-cabinets-10lf", "supply-wall-cabinets-12lf", "kitchen-refresh", "kitchen-complete-structural"]) {
    const prices = ["builder", "mid", "high", "luxury"].map(tier => line(result, `${family}-${tier}`).price as number);
    assert.ok(prices[0] < prices[1] && prices[1] < prices[2] && prices[2] < prices[3], `${family}: ${prices.join(", ")}`);
  }
});

test("the hash moves with one rate, one rule or one fixed price, and with nothing else", () => {
  const base = baselinePricing();
  const first = runPricingProbe(base);
  assert.equal(runPricingProbe(base).digest, first.digest, "the same release always gives the same hash");
  const changed = (edit: (snapshot: ActivePricing["snapshot"]) => void): ActivePricing => {
    const snapshot = structuredClone(base.snapshot);
    edit(snapshot);
    return { version: "P5-BID-TEST", digest: digestPricingSnapshot(snapshot), snapshot, source: "published", generation: 1 };
  };
  const rate = changed(s => { const row = s.lines.find(l => l[0] === "12-32-01")!; row[11] = 252.84; });
  const probeRate = runPricingProbe(rate);
  assert.notEqual(probeRate.digest, first.digest);
  // 10 LF x 252.84 = 2,528.40; / 0.60 = 4,214.00 exactly.
  assert.equal(line(probeRate, "installed-base-cabinets-10lf-mid").price, 4214);
  assert.equal(line(probeRate, "installed-base-cabinets-10lf-builder").price, 3138, "the other tiers did not move");
  const rule = changed(s => { s.rules.jobPolicies["same-layout-kitchen"] = [0.3, 0.28, 0.2]; });
  assert.notEqual(runPricingProbe(rule).digest, first.digest);
  const fixed = changed(s => { s.rules.fixedCharges = { ...s.rules.fixedCharges, "01-01-07": 140 }; });
  assert.equal(line(runPricingProbe(fixed), "fixed-01-01-07").price, 140);
  const wording = changed(s => { const row = s.lines.find(l => l[0] === "12-32-01")!; row[3] = "Base cabinets, reworded"; });
  assert.equal(runPricingProbe(wording).digest, first.digest, "wording is not a price");
});

test("a code the release cannot price is named, never priced at zero", () => {
  const base = baselinePricing();
  const snapshot = structuredClone(base.snapshot);
  snapshot.lines = snapshot.lines.filter(l => l[0] !== "90-20-07");
  const result = runPricingProbe({ version: "P5-BID-TEST", digest: "0".repeat(64), snapshot, source: "published", generation: 1 });
  assert.deepEqual(result.missing, ["90-20-07"]);
  assert.equal(line(result, "kitchen-refresh-mid").price, null);
  assert.equal(PROBE_RATE_CASES.filter(item => item.code === "90-20-07").length, 4);
});
