import { companyAllocation, DEFAULT_FINANCE, type FinancePolicy } from "../../../lib/p5/pricing.ts";
import { projectOverheadCredit } from "../../../lib/p5/projectServices.ts";
import { roundMoney } from "./engines.ts";

// Historical expenses / recognized income measures a period. It is never a bid rate.
// An empty policy uses the estimator's approved default. A failed read stays unknown.
export function planningPolicy(saved: FinancePolicy | null, now = new Date()) {
  const finance = saved ?? DEFAULT_FINANCE;
  try {
    const allocation = companyAllocation(finance, now);
    if (allocation.warnings.some(w => w.severity === "block" && w.code !== "reduced-overhead-unverified")) return null;
    if (!validRate(allocation.overhead)) return null;
    return { rate: allocation.overhead, finance, reviewDue: allocation.warnings.some(w => w.code === "overhead-review-due") };
  } catch {
    return null;
  }
}
export type PlanningPolicy = ReturnType<typeof planningPolicy>;

function validRate(rate: number): boolean {
  return Number.isFinite(rate) && rate > 0 && rate < 1;
}

// A saved project rate is already all-in. Apply the salary adjustment only to
// the company policy and only for explicitly identified, budgeted owner labor.
export function jobAllocation(policy: PlanningPolicy, override: number | null, price: number, ownerLabor: number) {
  if (override !== null) return validRate(override)
    ? { rate: override, credit: 0, basis: "Project rate" } : null;
  if (!policy || !Number.isFinite(ownerLabor) || ownerLabor < 0) return null;
  const { rate, finance } = policy;
  try {
    const credit = ownerLabor > 0 ? projectOverheadCredit(ownerLabor, Math.max(0, price), rate,
      finance.annualOverhead, finance.ownerSalaryOverheadAnnual) : 0;
    return { rate, credit, basis: "P5 pricing policy" };
  } catch {
    return null;
  }
}

export function budgetMargin(price: number, budget: number, companyCost: number) {
  const gross = roundMoney(price - budget);
  const net = roundMoney(gross - companyCost);
  return { gross, net, grossPct: 100 * gross / price, netPct: 100 * net / price };
}
