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

test("staff review publish keeps a submitted draft's saved amounts unless an administrator explicitly reprices", { skip: !url && "TEST_DATABASE_URL not set" }, async () => {
  const db = await import("../app/lib/db.ts");
  const review = await import("../lib/p5/manualReview.ts");
  await review.ensureReviewSchema();
  const stamp = Date.now();
  const adminEmail = `review-admin-${stamp}@example.invalid`;
  const staffEmail = `review-staff-${stamp}@example.invalid`;
  await db.query("INSERT INTO app_user (email, full_name, role) VALUES ($1, 'Review Admin', 'administrator')", [adminEmail]);
  await db.query("INSERT INTO app_user (email, full_name, role) VALUES ($1, 'Review Staff', 'manager')", [staffEmail]);
  const id = crypto.randomUUID();
  const input = { service: "kitchen", scopeSummary: "Kitchen refresh", revision: "r1", locationProvided: true, risks: [], assumptions: [], exclusions: [], allowances: [], missingInformation: [], uncertainty: "low", coverage: COST_CATEGORIES.map((category) => ({ category, status: category === "subcontractors" ? "included" : "not-applicable", reason: "Explicitly reviewed" })), lines: [{ id: "trade", category: "subcontractors", description: "Kitchen trades", unit: "LS", quantity: 1, unitCost: 1000, quantitySource: "Signed scope", evidence: { basis: "written-quote", reference: "Trade quote", verifiedAt: "2026-12-01", validUntil: "2027-01-01" } }] };
  await db.query("INSERT INTO p5_estimator_policy(id,payload,updated_by) VALUES('current',$1::jsonb,'review-admin') ON CONFLICT (id) DO UPDATE SET payload = EXCLUDED.payload", [JSON.stringify({ finance: { ...DEFAULT_FINANCE, interestRate: 0, companyTaxRate: 0, netCostSource: "Confirmed company budget." }, costBooks: [] })]);
  const actor = { id: "review-admin", email: adminEmail };
  const staff = { id: "review-staff", email: staffEmail };
  const finance = { ...DEFAULT_FINANCE, interestRate: 0, companyTaxRate: 0, netCostSource: "Confirmed company budget." };
  const { calculateP5Estimate, customerEstimate } = await import("../lib/p5/pricing.ts");
  const savedInternal = calculateP5Estimate({ ...input, pricingVersion: undefined } as never, finance, []);
  const savedCustomer = customerEstimate(savedInternal, input.scopeSummary);
  const savedAmount = savedInternal.contractPrice;
  await db.query("INSERT INTO p5_estimator_drafts(id,key_hash,brand,revision,status,payload,internal_estimate,customer_estimate,submitted_at) VALUES($1,'k','p5',3,'submitted',$2::jsonb,$3::jsonb,$4::jsonb,now())",
    [id, JSON.stringify({ contact: { name: "Test Person", email: "test@example.invalid" } }), JSON.stringify(savedInternal), JSON.stringify(savedCustomer)]);
  type Row = { internal_estimate: { contractPrice: number; publishable?: boolean }; customer_estimate: { total?: number; price?: number }; revision: number };
  const row = () => db.queryOne<Row>("SELECT internal_estimate, customer_estimate, revision FROM p5_estimator_drafts WHERE id=$1", [id]);
  const amount = (value: Row) => value.internal_estimate.contractPrice;

  const first = await review.saveManualReview({ id, expectedRevision: 3, notes: "Reviewed scope, uploads, allowances, exclusions and risks.", input }, actor);
  assert.equal(first.estimate.publishable, true);
  await review.publishManualReview({ reviewId: first.reviewId, confirmed: true }, actor);
  const kept = (await row())!;
  assert.equal(kept.revision, 4);
  assert.equal(amount(kept), savedAmount, "publish keeps the saved amount");

  const second = await review.saveManualReview({ id, expectedRevision: 4, notes: "Reviewed scope, uploads, allowances, exclusions and risks.", input: { ...input, lines: [{ ...input.lines[0], unitCost: 2000 }] } }, actor);
  await assert.rejects(() => review.publishManualReview({ reviewId: second.reviewId, confirmed: true, reprice: true }, staff), /administrator or owner/);
  await review.publishManualReview({ reviewId: second.reviewId, confirmed: true, reprice: true }, actor);
  const repriced = (await row())!;
  assert.equal(repriced.revision, 5);
  assert.notEqual(amount(repriced), savedAmount, "explicit reprice by an administrator calculates the estimate again");
});
