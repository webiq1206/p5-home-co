/**
 * Cabinetry supplier rule in the two P5 estimators (owner, 5 December 2026): the team is told
 * when cabinetry is on a cost book rate, the customer never is, and no price moves.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { DEFAULT_FINANCE } from "../lib/p5/pricing.ts";
import { CABINET_SUPPLIER } from "../lib/p5/cabinetSource.ts";
import { customerEstimate, internalReport, priceEstimate } from "../app/lib/estimator/price.ts";
import type { Answers, BrandId } from "../app/lib/estimator/types.ts";

const NOW = new Date("2026-12-05T12:00:00Z");
const price = (brand: BrandId, project: string, answers: Answers) =>
  priceEstimate({ brand, project, tier: "mid", answers, address: "100 Example Ave, Boise, ID 83702", property: null }, { now: NOW, finance: { ...DEFAULT_FINANCE, interestRate: 0, companyTaxRate: 0, netCostSource: "Test fixture with all expenses included" } });

test("instant estimator: a kitchen with new cabinets tells the team, and only the team", () => {
  const estimate = price("remodeling", "kitchen-remodel", { size: "medium", scope: "replace" });
  const notes = internalReport(estimate).adjustments.filter((a) => a.includes(CABINET_SUPPLIER));
  assert.equal(notes.length, 1);
  assert.match(notes[0], /^Cabinetry \(\d+ lines?\) is priced from the cost book/);
  const view = customerEstimate(estimate, { token: "t".repeat(40), address: null, createdAt: NOW, officialCopy: "after-review" });
  assert.ok(!JSON.stringify(view).includes("ProCraft"), "the customer view never names the supplier");
});

test("instant estimator: a job with no cabinetry product says nothing", () => {
  const estimate = price("handyman", "handyman", { tasks: { faucet: 1 } });
  assert.equal(internalReport(estimate).adjustments.some((a) => a.includes(CABINET_SUPPLIER)), false);
});
