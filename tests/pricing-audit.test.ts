// End-to-end pricing audit (owner, 8 December 2026). Every figure here is re-derived with arithmetic written in
// this file from the priced lines: outside cost, the 10% reserve, the company rate and the class targets.
// It fails when a tool adds our hours on top of the price, drops a cost, or disagrees with another tool.
import assert from "node:assert/strict";
import test from "node:test";
import { priceEstimate } from "../app/lib/estimator/price.ts";
import { BRAND_CONFIGS } from "../app/lib/estimator/brands.ts";
import { priceScope, withReleasePricing } from "../app/lib/scopes/pricing.ts";
import { DEFAULT_SCOPE_SETTINGS, emptyScope, type ScopeDoc, type ScopeTask } from "../app/lib/scopes/types.ts";
import { calculateP5Estimate, DEFAULT_FINANCE, COST_CATEGORIES, type PricingInput } from "../lib/p5/pricing.ts";
import { NET_POLICY_VERSION } from "../lib/p5/netPricingPolicy.ts";
import { newProjectServices, trueNet } from "../lib/p5/projectServices.ts";

const NOW = new Date("2026-12-08T12:00:00Z");
const finance = { ...DEFAULT_FINANCE, interestRate: 0, companyTaxRate: 0, netCostSource: "Audit fixture" };
const r2 = (n: number) => Math.round(n * 100) / 100;
/** The owner's rule: the larger of the net requirement and the gross requirement, rounded up to a dollar. */
const byHand = (cost: number, reserve: number, rate: number, net: number, gross: number) =>
  Math.ceil(Math.max((cost + reserve) / (1 - rate - net), (cost + reserve) / (1 - gross)) - 1e-8);

test("every instant estimator project, at every finish, is the hand formula and nothing on top", () => {
  const seen = new Set<string>();
  let count = 0;
  for (const [brand, cfg] of Object.entries(BRAND_CONFIGS) as [string, { projects: readonly string[] }][]) for (const project of cfg.projects) {
    if (seen.has(project)) continue; seen.add(project);
    for (const tier of ["builder", "mid", "high", "luxury"] as const) {
      const e = priceEstimate({ brand, project, tier, answers: project === "handyman" ? { tasks: { faucet: 1 } } : {}, address: "100 Example Ave, Boise, ID 83702", property: null } as never, { now: NOW, finance });
      const base = e.pricing.lines.filter((l) => !l.optional), np = e.pricing.netPricing!, profit = e.pricing.totals.profit!;
      const price = r2(base.reduce((s, l) => s + l.price, 0));
      const services = base.filter((l) => l.basis === "project-service");
      const outside = r2(base.filter((l) => l.basis !== "project-service").reduce((s, l) => s + (l.cost ?? 0), 0));
      const owner = r2(services.reduce((s, l) => s + (l.cost ?? 0), 0));
      const where = `${project}/${tier}`;
      assert.equal(base.filter((l) => l.cost === null).length, 0, `${where}: every line has a cost`);
      assert.equal(price, e.pricing.totals.basePrice, `${where}: the lines add up to the total`);
      // Our hours are inside the price: the total is the formula on outside cost, never the formula plus the hours.
      assert.equal(price, byHand(outside, profit.reserve, np.otherCostRate, np.netTarget, np.grossTarget), `${where}: price`);
      // On the pricing basis (whole company rate, our hours at no cost) the class net target is met, and not by more than a dollar's rounding.
      const pricedNet = (price * (1 - np.otherCostRate) - outside - profit.reserve) / price;
      assert.ok(pricedNet + 1e-9 >= np.netTarget, `${where}: net target met`);
      // Owner pay once: the reported profit, less the owner pay the hours do not carry, is the pricing-basis profit.
      if (owner > 0) {
        assert.ok(Math.abs((profit.ownerLabor!.netAfterAllOwnerPay ?? NaN) - r2(price * (1 - np.otherCostRate) - outside - profit.reserve)) <= 0.02, `${where}: after all owner pay`);
        assert.ok(profit.netProfit > (profit.ownerLabor!.netAfterAllOwnerPay ?? 0));
      }
      count++;
    }
  }
  assert.ok(count >= 56);
});

const line = (cost: number) => [{ id: "x", category: "subcontractors", description: "Same cost", unit: "LS", quantity: 1, unitCost: cost, quantitySource: "audit", evidence: { basis: "written-quote", reference: "audit", verifiedAt: "2026-12-01", validUntil: "2027-01-01" } }];
const docInput = (service: string, scopeSummary: string, cost: number): PricingInput => ({ pricingVersion: NET_POLICY_VERSION, service, revision: "a", scopeSummary, locationProvided: true, risks: [], assumptions: [], exclusions: [], allowances: [], missingInformation: [], uncertainty: "low",
  lines: line(cost), coverage: COST_CATEGORIES.map((category) => ({ category, status: category === "subcontractors" ? "included" : "not-applicable", reason: "audit" })), projectServices: newProjectServices() } as never);

test("the document estimator gives the instant estimator's price for the same cost, class by class", () => {
  // Outside costs are the instant estimator's own at mid finish; prices worked by hand: cost x 1.1 / (1 - 20% - net), rounded up.
  const cases: [string, string, number, number][] = [
    ["bathroom", "Hall bathroom remodel, same layout", 12810.3, 22728],      // 14,091.33 / 0.62
    ["kitchen", "Kitchen remodel, same layout", 27479.16, 48754],            // 30,227.08 / 0.62
    ["whole-home", "Whole-home renovation", 220000, 403334],                 // 242,000 / 0.60
    ["cabinet-install", "Install kitchen cabinets", 15243.24, 27946],        // 16,767.56 / 0.60
    ["new-construction", "New home", 541940, 993557],                        // 596,134 / 0.60
    ["handyman", "Replace one faucet", 165, 303],                            // 181.50 / 0.60 (40% gross governs)
  ];
  for (const [service, scope, cost, price] of cases) {
    const q = calculateP5Estimate(docInput(service, scope, cost), finance, [], NOW);
    assert.equal(q.contractPrice, price, service);
    assert.equal(r2(q.lines.reduce((n, l) => n + l.sellingAmount, 0)), price, `${service}: lines add up`);
    assert.equal(q.directCost, cost, `${service}: our hours never join the cost the price is set from`);
  }
});

const task = (o: Partial<ScopeTask>): ScopeTask => ({ id: "t", title: "Work", description: "Work.", phase: "construction", division: "06", bucket: "approved", certainty: "confirmed", performer: "subcontractor", evidence: [], ...o });
const scope = (summary: string, tasks: ScopeTask[]): ScopeDoc => withReleasePricing({ ...emptyScope(), summary, tasks, projectServices: newProjectServices() });
const ctx = (service: string, settings = {}) => ({ service, finishTier: "mid" as const, settings: { ...DEFAULT_SCOPE_SETTINGS, ...settings }, acknowledged: new Set<string>(), now: NOW, finance });

test("Scopes prices a job as the document estimator does, and P5 labor never adds overhead twice", () => {
  // A written quote of $4,200 and $1,700 of painting: 5,900 x 1.1 / 0.62 = 10,467.74, so $10,468.
  const quoted = priceScope(scope("Hall bathroom remodel, same layout", [task({ id: "a", title: "Paint", costCode: "09-91-01", quantity: { value: 400, unit: "SF" } }), task({ id: "tile", title: "Tile shower", quote: { amount: 4200, vendor: "Tile Co" } })]), ctx("bathroom") as never);
  assert.equal(quoted.totals.baseCost! - quoted.totals.profit!.ownerLabor!.cost, 5900);
  assert.equal(quoted.totals.basePrice, 10468);
  assert.equal(calculateP5Estimate(docInput("bathroom", "Hall bathroom remodel, same layout", 5900), finance, [], NOW).contractPrice, 10468);
  // Eight P5 hours costing $45 and billed at $125, beside $1,700 of painting. The reserve is on the painting only:
  // (1,700 + 360 + 170) / 0.62 = 3,596.77, so $3,597. The labor line shows $1,000 and the total is still the formula.
  const labor = priceScope(scope("Hall bathroom remodel, same layout", [task({ id: "a", title: "Paint", costCode: "09-91-01", quantity: { value: 400, unit: "SF" } }), task({ id: "lab", title: "Set fixtures", performer: "internal", costCode: null, laborHours: { value: 8, basis: "confirmed", note: null } })]), ctx("bathroom", { laborLoadedCost: 45 }) as never);
  assert.equal(labor.totals.basePrice, 3597);
  assert.equal(labor.lines.find((l) => l.basis === "internal-labor")?.price, 1000);
  assert.equal(r2(labor.lines.filter((l) => !l.optional).reduce((s, l) => s + l.price, 0)), 3597);
  // A new home in Scopes at 2,400 sq ft: 480,000 x 1.1 / 0.60 = $880,000, the document estimator's figure too.
  const home = priceScope(scope("New home", [task({ id: "a", title: "New home", costCode: "90-10-01", quantity: { value: 2400, unit: "SF" } })]), ctx("new-construction") as never);
  assert.equal(home.totals.basePrice, 880000);
  assert.equal(calculateP5Estimate(docInput("new-construction", "New home", 480000), finance, [], NOW).contractPrice, 880000);
});

test("owner pay is counted once at the job and once at the company, never twice and never dropped", () => {
  // Bathroom at $22,728. Owner salaries are 200/420 of the 20% overhead: 9.524% of the price = $2,164.57.
  // The hours on the job carry $492.73 of it; $1,671.84 is paid all the same. 5,762.91 - 1,671.84 = 4,091.07 = 18%.
  const real = trueNet({ price: 22728, outsideCost: 12810.3, reserve: 1281.03, ownerLabor: 492.73, companyRate: 0.2, overheadRate: 0.2, annualOverhead: 420000, ownerSalaryOverheadAnnual: 200000 });
  assert.equal(real.netProfit, 5762.91);
  assert.equal(real.ownerPayNotOnJob, 1671.84);
  assert.equal(real.netAfterAllOwnerPay, 4091.07);
  assert.equal(real.marginAfterAllOwnerPay, 0.18);
});
