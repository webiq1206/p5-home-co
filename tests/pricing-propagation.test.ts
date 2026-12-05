/**
 * Brand sites price whatever release is active now. The digest is read from
 * activeRelease. It is not pinned to an older published id.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { activeRelease } from "../app/lib/pricing-release/runtime.ts";
import { fetchPricingRelease, forgetSitePricing, registerPricingSource, resetSitePricingMemory, sitePricing, sitePricingHealth } from "../lib/p5/pricingReleaseClient.ts";

test("propagation follows the active release digest", async () => {
  const live = await activeRelease();
  assert.match(live.digest, /^[a-f0-9]{64}$/);
  resetSitePricingMemory();
  registerPricingSource(async () => ({ ...live, source: "published" }));
  forgetSitePricing();
  const loaded = await sitePricing();
  assert.equal(loaded.digest, live.digest);
  assert.equal(sitePricingHealth().digest, live.digest);
  assert.equal(sitePricingHealth().mode, "release");
  resetSitePricingMemory();
  registerPricingSource(version => fetchPricingRelease(version));
});
