import test from "node:test";
import assert from "node:assert/strict";
import { baselinePricing, runWithPricing } from "../lib/p5/pricingReleaseScope.ts";
import { STOCK_VERSION, validatePricingSnapshot } from "../lib/p5/pricingRelease.ts";
import { runPricingProbe } from "../lib/p5/pricingProbe.ts";
import { NET_POLICY_VERSION, quoteForScope, type ReviewedJobTerms } from "../lib/p5/netPricingPolicy.ts";

// Arithmetic and routing fixtures only. Use deliberately synthetic rates and
// verify the production importer cannot accept them as an approved schedule.
function fixture() {
  const release = structuredClone(baselinePricing());
  const rules = release.snapshot.rules;
  const placeholder = rules.jobPolicies.protected;
  rules.directPolicy = {
    version: STOCK_VERSION, ownerUnitCost: 43, remainingOverhead: 0.06,
    variants: { newBuild: placeholder, tieIn: placeholder, lightHome: placeholder,
      unverifiedConversion: placeholder, rush: placeholder },
  };
  rules.jobPolicies["builder-cabinets"] = [0.23, null, 0.17];
  return release;
}

const terms: ReviewedJobTerms = {
  jobClass: "builder-cabinets", otherCostDollars: 0, otherCostRate: 0.06,
  costSource: "Written supplier cost", builder: { priorBookedProjects: 2, steady: false, dealerCostRef: "test" },
  competitive: { costsVerified: true, scopeDefined: true, capacityOrRepeat: true,
    ownerReturnConfirmed: true, cashCovered: true, reason: "test" },
};
const product = { code: "12-32-01", text: "Stock base cabinet", cost: 770, written: true };
const price = (input = terms, line = product) => quoteForScope("cabinet-product", "Stock supply", [],
  770, 0.06, 125, 0, input, undefined, NET_POLICY_VERSION, [line]);

test("only reviewed stock supply can use the special rule and the fixed charge stays inside the total", () => {
  const release = fixture();
  assert.throws(() => validatePricingSnapshot(release.snapshot));
  runWithPricing(release, () => {
    assert.equal(price().price, 1000);
    assert.equal(price().netProfit, 170);
    assert.equal(price({ ...terms, approvedSameScopePrice: 1200 }).price, 1200);
    assert.equal(price({ ...terms, builder: { priorBookedProjects: 0, steady: false,
      account: { company: "Test", registrationNumber: "test" }, dealerCostRef: "test" } }).jobClass, "retail-cabinets");
    assert.equal(price({ ...terms, competitive: undefined }).jobClass, "retail-cabinets");
    assert.equal(price(terms, { ...product, written: false }).jobClass, "retail-cabinets");
    assert.equal(price(terms, { ...product, code: "12-32-99" }).jobClass, "retail-cabinets");
    assert.notEqual(price(terms, { ...product, text: "Install cabinets" }).jobClass, "builder-cabinets");
    assert.notEqual(price({ ...terms, rush: true }).jobClass, "builder-cabinets");
    assert.throws(() => price({ ...terms, otherCostDollars: 1 }));
  });
});

test("a storage round trip leaves the pricing check unchanged", () => {
  const release = fixture();
  const before = runPricingProbe(release);
  const policy = release.snapshot.rules.directPolicy!;
  policy.variants = Object.fromEntries(Object.entries(policy.variants).reverse()) as typeof policy.variants;
  assert.deepEqual(runPricingProbe(release), before);
});
