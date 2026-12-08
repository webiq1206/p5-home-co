import test from "node:test";
import assert from "node:assert/strict";
import {newProjectServices,ownerHourCost,nonSalaryOverheadShare,trueNet,projectServiceCode} from "../lib/p5/projectServices.ts";
import {NET_POLICY_VERSION} from "../lib/p5/netPricingPolicy.ts";
import {calculateP5Estimate,DEFAULT_FINANCE,COST_CATEGORIES,type PricingInput} from "../lib/p5/pricing.ts";
import {buildAdminSummary} from "../lib/p5/adminEstimate.ts";

// Owner, 8 December 2026: our own hours carry what an owner hour costs, and owner pay is counted once.
test("an owner hour costs the owner salaries over two owners' working hours", () => {
  // $200,000 of owner salary / 2 owners / 2,080 hours = $48.0769.
  assert.equal(ownerHourCost(200000), 48.08);
  assert.equal(ownerHourCost(), 48.08);
  // $220,000 of the $420,000 overhead is not owner salary.
  assert.equal(Math.round(nonSalaryOverheadShare(420000, 200000) * 10000) / 10000, 0.5238);
});

test("true net takes owner salaries out of overhead only when our hours carry their cost", () => {
  // Worked by hand. Price 22,728; outside cost 12,810.30; reserve 1,281.03; our hours 492.73.
  // Gross profit 22,728 - 12,810.30 - 492.73 = 9,424.97.
  // Overhead rate 20% x 220,000 / 420,000 = 10.476%: 22,728 x 0.10476 = 2,381.03.
  // Net 9,424.97 - 2,381.03 - 1,281.03 = 5,762.91 = 25.36% of the price.
  const real = trueNet({ price: 22728, outsideCost: 12810.3, reserve: 1281.03, ownerLabor: 492.73, companyRate: 0.2, overheadRate: 0.2, annualOverhead: 420000, ownerSalaryOverheadAnnual: 200000 });
  assert.equal(real.grossProfit, 9424.97);
  assert.equal(real.overhead, 2381.03);
  assert.equal(real.netProfit, 5762.91);
  assert.equal(real.netMargin, 0.2536);
  assert.equal(real.ownerSalariesInOverhead, false);
  // With no costed hours the whole rate applies: 22,728 x 20% = 4,545.60; 9,917.70 - 4,545.60 - 1,281.03 = 4,091.07 = 18%.
  const whole = trueNet({ price: 22728, outsideCost: 12810.3, reserve: 1281.03, ownerLabor: 0, companyRate: 0.2, overheadRate: 0.2 });
  assert.equal(whole.overhead, 4545.6);
  assert.equal(whole.netProfit, 4091.07);
  assert.equal(whole.netMargin, 0.18);
  assert.equal(whole.ownerSalariesInOverhead, true);
});

const finance = { ...DEFAULT_FINANCE, interestRate: 0, companyTaxRate: 0, netCostSource: "Confirmed company budget." };
const doc: PricingInput = { pricingVersion: NET_POLICY_VERSION, service: "bathroom", revision: "test", scopeSummary: "Hall bathroom remodel, same layout", locationProvided: true, risks: [], assumptions: [], exclusions: [], allowances: [], missingInformation: [], uncertainty: "low",
  lines: [{ id: "trade", category: "subcontractors", description: "Bathroom trades", unit: "LS", quantity: 1, unitCost: 10000, quantitySource: "Signed scope", evidence: { basis: "written-quote", reference: "Trade quote", verifiedAt: "2026-12-01", validUntil: "2027-01-01" } }],
  coverage: COST_CATEGORIES.map((category) => ({ category, status: category === "subcontractors" ? "included" : "not-applicable", reason: "Explicitly reviewed" })) };

test("the document estimator costs our hours, keeps its price, and reports the true net", () => {
  const now = new Date("2026-12-08");
  const priced = calculateP5Estimate({ ...doc, projectServices: newProjectServices() }, finance, [], now);
  const services = priced.lines.filter((line) => projectServiceCode(line.id));
  assert.equal(services.length, 3, "project management, administration and accounting are on the estimate");
  let cost = 0, billed = 0;
  for (const line of services) {
    assert.equal(line.unitCost, 48.08);
    assert.equal(line.cost, Math.round(line.quantity * 48.08 * 100) / 100);
    assert.equal(line.sellingUnitPrice, 125);
    cost += line.cost; billed += line.sellingAmount;
  }
  cost = Math.round(cost * 100) / 100;
  const own = priced.ownerLabor!;
  assert.equal(own.cost, cost);
  assert.equal(own.billed, Math.round(billed * 100) / 100);
  // The price is set from the work's own cost: costing our hours leaves the direct cost and every line total alone.
  assert.equal(priced.directCost, 10000);
  assert.equal(Math.round(priced.lines.reduce((n, l) => n + l.sellingAmount, 0) * 100) / 100, Math.round(priced.contractPrice * 100) / 100);
  assert.ok(Math.abs(priced.reconciliation) < 0.00001);
  // By hand from the figures above: overhead without owner salaries is 20% x 220/420 of the price.
  const overhead = Math.round(priced.contractPrice * 0.2 * 220000 / 420000 * 100) / 100;
  assert.equal(own.overhead, overhead);
  const net = Math.round((priced.contractPrice - 10000 - cost - overhead - priced.contingency) * 100) / 100;
  assert.ok(Math.abs(own.netProfit - net) <= 0.01);
  assert.ok(own.netMargin > priced.targetOperatingProfit, "owner pay counted once leaves more than the target");
  // The internal summary says it in words.
  const summary = buildAdminSummary({ id: "t", record: priced, brand: { name: "P5 Home Co" } as never });
  assert.ok(summary.build.some(([k]) => k.startsWith("Our own hours")));
  assert.ok(summary.build.some(([k]) => k.startsWith("Overhead without owner salaries")));
  assert.ok(summary.build.some(([k]) => k.startsWith("Profit after overhead")));
});

test("an older plan keeps its hours at no cost and its overhead whole", () => {
  const older = calculateP5Estimate({ ...doc, projectServices: { version: "project-services-v2" } as never }, finance, [], new Date("2026-12-08"));
  for (const line of older.lines.filter((l) => projectServiceCode(l.id))) assert.equal(line.cost, 0);
  assert.equal(older.ownerLabor, undefined);
});

test("a fixed handyman hour costs the owner hour, never the book's own cost cells, and is not withheld", () => {
  // Two hours of handyman labor from the cost book. The book's cost cells for a fixed selling price are historical
  // conversions and are never read: at $70 an hour the $95 hour would fail its margin and block the estimate.
  // By hand: price 2 x $95 = $190; our cost 2 x $48.08 = $96.16; gross 49.4%, above the 40% short service target.
  const hours = (basis: string, unitCost: number): PricingInput => ({
    pricingVersion: NET_POLICY_VERSION, service: "handyman", revision: "a", scopeSummary: "Two hours of handyman work", locationProvided: true,
    risks: [], assumptions: [], exclusions: [], allowances: [], missingInformation: [], uncertainty: "low", estimatePurpose: "preliminary",
    lines: [{ id: "h", bookCode: "01-01-01", category: "field-labor", description: "Handyman labor", unit: "hour", quantity: 2, unitCost, quantitySource: "scope",
      estimatingBasis: "owner-average-cost", evidence: { basis, reference: "PB-01-01-01", verifiedAt: "2026-12-01", validUntil: "2027-12-01" } }],
    coverage: COST_CATEGORIES.map((category) => ({ category, status: category === "field-labor" ? "included" : "not-applicable", reason: "test" })),
    projectServices: newProjectServices(),
  } as never);
  const book = calculateP5Estimate(hours("owner-estimating-schedule", 70), finance, [], new Date("2026-12-08"));
  assert.equal(book.contractPrice, 190);
  assert.equal(book.directCost, 96.16);
  assert.equal(book.lines[0].unitCost, 48.08);
  assert.equal(book.warnings.some((w) => w.code === "fixed-rate-conflict" || w.code === "fixed-rate-cost"), false);
  assert.equal(book.publishable, true);
  // A real cost with evidence is kept as entered, and a loss on it is still withheld.
  const quoted = calculateP5Estimate(hours("written-quote", 70), finance, [], new Date("2026-12-08"));
  assert.equal(quoted.directCost, 140);
  assert.ok(quoted.warnings.some((w) => w.code === "fixed-rate-conflict"));
});
