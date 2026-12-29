/**
 * Owner rule (Jared, 29 December 2026): pricing changes must never alter an
 * existing project. Publishing a staff review on a submitted estimate keeps the
 * submitted draft's saved amounts and release, unless staff explicitly reprice.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { COST_CATEGORIES, DEFAULT_FINANCE } from "../lib/p5/pricing.ts";

const url = process.env.TEST_DATABASE_URL;
if (url) process.env.DATABASE_URL = url;

test("staff review publish keeps a submitted draft's saved amounts unless repricing is explicitly chosen", { skip: !url && "TEST_DATABASE_URL not set" }, async () => {
  const db = await import("../app/lib/db.ts");
  const review = await import("../lib/p5/manualReview.ts");
  await review.ensureReviewSchema();
  await db.query("INSERT INTO app_user (email, full_name, role) VALUES ('review-admin@example.invalid', 'Review Admin', 'administrator')");
  const id = "11111111-2222-4333-8444-555555555555";
  const savedInternal = { publishable: true, savedMarker: "kept", policyVersion: "P5-BID-2026-11-25" };
  const savedCustomer = { savedMarker: "kept" };
  await db.query("INSERT INTO p5_estimator_drafts(id,key_hash,brand,revision,status,payload,internal_estimate,customer_estimate,submitted_at) VALUES($1,'k','p5',3,'submitted',$2::jsonb,$3::jsonb,$4::jsonb,now())",
    [id, JSON.stringify({ contact: { name: "Test Person", email: "test@example.invalid" } }), JSON.stringify(savedInternal), JSON.stringify(savedCustomer)]);
  const input = { service: "kitchen", scopeSummary: "Kitchen refresh", revision: "r1", locationProvided: true, risks: [], assumptions: [], exclusions: [], allowances: [], missingInformation: [], uncertainty: "low", coverage: COST_CATEGORIES.map((category) => ({ category, status: category === "subcontractors" ? "included" : "not-applicable", reason: "Explicitly reviewed" })), lines: [{ id: "trade", category: "subcontractors", description: "Kitchen trades", unit: "LS", quantity: 1, unitCost: 1000, quantitySource: "Signed scope", evidence: { basis: "written-quote", reference: "Trade quote", verifiedAt: "2026-12-01", validUntil: "2027-01-01" } }] };
  // Confirmed company costs, so an explicit reprice can publish a firm price.
  await db.query("INSERT INTO p5_estimator_policy(id,payload,updated_by) VALUES('current',$1::jsonb,'review-admin') ON CONFLICT (id) DO UPDATE SET payload = EXCLUDED.payload", [JSON.stringify({ finance: { ...DEFAULT_FINANCE, interestRate: 0, companyTaxRate: 0, netCostSource: "Confirmed company budget." }, costBooks: [] })]);
  const actor = { id: "review-admin", email: "review-admin@example.invalid" };
  type Row = { internal_estimate: { savedMarker?: string }; customer_estimate: { savedMarker?: string }; revision: number };
  const row = () => db.queryOne<Row>("SELECT internal_estimate, customer_estimate, revision FROM p5_estimator_drafts WHERE id=$1", [id]);

  // Publish without reprice: the submitted draft keeps its saved amounts.
  const first = await review.saveManualReview({ id, expectedRevision: 3, notes: "Reviewed scope, uploads, allowances, exclusions and risks.", input }, actor);
  await review.publishManualReview({ reviewId: first.reviewId, confirmed: true }, actor);
  const kept = (await row())!;
  assert.equal(kept.revision, 4);
  assert.equal(kept.internal_estimate.savedMarker, "kept", "publish keeps the saved internal amounts");
  assert.equal(kept.customer_estimate.savedMarker, "kept", "publish keeps the saved customer amounts");

  // Publish with an explicit reprice: the estimate is calculated again.
  const second = await review.saveManualReview({ id, expectedRevision: 4, notes: "Reviewed scope, uploads, allowances, exclusions and risks.", input }, actor);
    await review.publishManualReview({ reviewId: second.reviewId, confirmed: true, reprice: true }, actor);
  const repriced = (await row())!;
  assert.equal(repriced.revision, 5);
  assert.equal(repriced.internal_estimate.savedMarker, undefined, "explicit reprice calculates the internal estimate again");
  assert.equal(repriced.customer_estimate.savedMarker, undefined, "explicit reprice calculates the customer estimate again");
});
