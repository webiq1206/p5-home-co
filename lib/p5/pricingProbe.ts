/**
 * A fixed set of calculations, priced from the approved release this site is
 * using right now. Server only.
 *
 * Why it exists: a site answering 200, or showing the right version label, is
 * not proof that it prices from the right book. Every site runs these same
 * cases through the same shared book and bid rules and reports a SHA-256 of the
 * results. p5homeco.com runs them on the release it published and compares.
 * Two sites agree only when the catalog rows, the class targets, the fixed
 * selling prices and the arithmetic all agree.
 *
 * The public answer is the count and the hash. The figures themselves are
 * internal (book costs and targets) and are returned only to a caller holding
 * the pricing release token.
 *
 * PROBE_OTHER_COST_RATE is a constant of the probe, not the company's overhead:
 * the real rate is a setting on p5homeco.com and must not make two sites that
 * hold the same release disagree.
 */
import { createHash } from "node:crypto";

import { fixedBookCharge, quoteForScope, releasedJobPolicies, releasedRushFloors } from "./netPricingPolicy.ts";
import { activeBookRow, sharedBookRate, type FinishTier } from "./priceBook.ts";
import type { ActivePricing } from "./pricingContext.ts";
import { runWithPricing } from "./pricingReleaseScope.ts";

/** Bump when a case is added or changed: two builds with different probes must not be compared. */
export const PRICING_PROBE_VERSION = 1;
export const PROBE_OTHER_COST_RATE = 0.2;

type RateCase = { id: string; code: string; tier: FinishTier; remodel: boolean; quantity: number; service: string; scope: string };
const TIERS: readonly FinishTier[] = ["builder", "mid", "high", "luxury"];
const everyTier = (id: string, rest: Omit<RateCase, "id" | "tier">): RateCase[] => TIERS.map(tier => ({ id: `${id}-${tier}`, tier, ...rest }));

/** Final selling prices the release fixes: sold as they stand, never marked up. */
export const PROBE_FIXED_CODES = ["01-01-01", "01-01-04", "01-01-05", "01-01-07", "01-01-08", "01-31-02"] as const;

export const PROBE_RATE_CASES: readonly RateCase[] = [
  // Cabinets, every finish tier: installed, supply only and per box.
  ...everyTier("installed-base-cabinets-10lf", { code: "12-32-01", remodel: false, quantity: 10, service: "cabinet-install", scope: "Install base cabinets" }),
  ...everyTier("supply-wall-cabinets-12lf", { code: "12-32-02", remodel: false, quantity: 12, service: "cabinet-product", scope: "Supply wall cabinets" }),
  { id: "installed-sink-base", code: "12-33-03", tier: "high", remodel: false, quantity: 1, service: "cabinet-install", scope: "Install one sink base" },
  { id: "supply-end-panels", code: "12-34-06", tier: "luxury", remodel: false, quantity: 2, service: "cabinet-product", scope: "Supply finished end panels" },
  // Assemblies whose cabinet part follows Division 12, every tier.
  ...everyTier("kitchen-refresh", { code: "90-20-07", remodel: false, quantity: 1, service: "kitchen", scope: "Kitchen refresh, same layout" }),
  ...everyTier("kitchen-complete-structural", { code: "90-20-01", remodel: false, quantity: 1, service: "kitchen", scope: "Complete kitchen, moving walls" }),
  { id: "powder-room", code: "90-30-01", tier: "mid", remodel: false, quantity: 1, service: "bathroom", scope: "Powder room remodel" },
  { id: "laundry-room", code: "90-45-01", tier: "mid", remodel: false, quantity: 1, service: "remodel", scope: "Laundry room remodel" },
  { id: "whole-home-1800sf", code: "90-40-01", tier: "mid", remodel: false, quantity: 1800, service: "whole-home", scope: "Whole-home renovation" },
  { id: "new-home-2400sf", code: "90-10-01", tier: "mid", remodel: false, quantity: 2400, service: "new-construction", scope: "New home" },
  { id: "garage-conversion-480sf", code: "90-40-03", tier: "mid", remodel: false, quantity: 480, service: "adu", scope: "Garage conversion, slab and utilities confirmed" },
  { id: "in-law-addition", code: "90-50-05", tier: "mid", remodel: false, quantity: 1, service: "addition", scope: "In-law suite addition" },
  // A line with a remodel premium, and a material-only line on a short visit.
  { id: "shower-curb-remodel", code: "09-30-14", tier: "mid", remodel: true, quantity: 1, service: "bathroom", scope: "Tiled shower curb in an existing bath" },
  { id: "toilet-short-visit", code: "22-41-01", tier: "builder", remodel: false, quantity: 1, service: "handyman", scope: "Replace one toilet" },
  { id: "interior-paint-900sf", code: "09-91-01", tier: "mid", remodel: true, quantity: 900, service: "remodel", scope: "Repaint walls and ceilings" },
];

const cents = (value: number) => Math.round(value * 100) / 100;

export type ProbeLine =
  | { id: string; code: string; kind: "fixed"; price: number | null }
  | { id: string; code: string; kind: "rate"; tier: FinishTier; quantity: number; unitCost: number | null; direct: number | null;
      jobClass: string | null; netTarget: number | null; grossTarget: number | null; price: number | null };

export type ProbeResult = {
  probeVersion: number; cases: number; digest: string; missing: string[];
  /** Internal figures. Never returned to an unauthenticated caller. */
  lines: ProbeLine[];
};

/** Price every case inside the given release and hash the results. Never throws. */
export function runPricingProbe(release: ActivePricing): ProbeResult {
  return runWithPricing(release, () => {
    const missing: string[] = [];
    const lines: ProbeLine[] = [];
    for (const code of PROBE_FIXED_CODES) {
      const charge = activeBookRow(code) ? fixedBookCharge(code) : undefined;
      if (!charge) missing.push(code);
      lines.push({ id: `fixed-${code}`, code, kind: "fixed", price: charge ? cents(charge.price) : null });
    }
    for (const item of PROBE_RATE_CASES) {
      const empty: ProbeLine = { id: item.id, code: item.code, kind: "rate", tier: item.tier, quantity: item.quantity,
        unitCost: null, direct: null, jobClass: null, netTarget: null, grossTarget: null, price: null };
      try {
        const rate = sharedBookRate(item.code, item.tier, item.remodel);
        if (!rate) { missing.push(item.code); lines.push(empty); continue; }
        const direct = cents(rate.amount * item.quantity);
        const quote = quoteForScope(item.service, item.scope, [], direct, PROBE_OTHER_COST_RATE, 0, 0);
        lines.push({ ...empty, unitCost: rate.amount, direct, jobClass: quote.jobClass, netTarget: quote.netTarget, grossTarget: quote.grossTarget, price: quote.price });
      } catch { missing.push(item.code); lines.push(empty); }
    }
    const policies = releasedJobPolicies();
    // Persisted JSON can reorder object keys. Keep the legacy probe unchanged
    // and serialize each new control in an explicit, deterministic order.
    const model = release.snapshot.rules.directPolicy;
    const controls = model ? {
      directPolicy: [model.version, model.ownerUnitCost, model.remainingOverhead,
        Object.entries(model.variants).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)],
    } : {};
    const rules = { ...controls, policies: Object.keys(policies).sort().map(key => [key, policies[key as keyof typeof policies]]), rush: releasedRushFloors(), minimumNet: release.snapshot.rules.minimumNetMargin,
      services: release.snapshot.rules.projectServices.map(s => [s.code, s.rate, s.minimumHours, s.hoursPer1000]) };
    const digest = createHash("sha256").update(JSON.stringify({ probe: PRICING_PROBE_VERSION, lines, rules })).digest("hex");
    return { probeVersion: PRICING_PROBE_VERSION, cases: lines.length, digest, missing: [...new Set(missing)], lines };
  });
}
