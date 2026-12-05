/**
 * Division 90 assembly cabinet portions (Hank, 4 December 2026, book v3.2.1).
 *
 * Seeded from div90-derivation.json. Each assembly rate is
 * nonCabinetBase + sum(qty x component row rate), by finish tier.
 * Quantities are the derivation's own parts (and, for 90-20-02, the sheet
 * formula coefficients in that file). Nothing here is a new quantity.
 *
 * Compiler use is off until P5_DIV90_COMPILE=on. Until then a release whose
 * Division 90 literal differs from this composition by more than 1% is refused.
 */
import type { PriceBookRow } from "../priceBookData.ts";

export type Div90Part = { code: string; qty: readonly [number, number, number, number] };
export type Div90Assembly = {
  code: string;
  name: string;
  unit: string;
  source: string;
  nonCabinet: readonly [number, number, number, number];
  parts: readonly Div90Part[];
};

const qty = (n: number): readonly [number, number, number, number] => [n, n, n, n];
const part = (code: string, n: number | readonly [number, number, number, number]): Div90Part =>
  ({ code, qty: typeof n === "number" ? qty(n) : n });

/** 90-20-02 keeps 90-20-01's cabinet share. Coefficients are the derivation formulas. */
const PER_SF: readonly [readonly [number, number, number, number], string][] = [
  [[0.07218045, 0.05686275, 0.03943006, 0.03865481], "12-32-01"],
  [[0.05774436, 0.0454902, 0.03154405, 0.03092385], "12-32-02"],
  [[0.00360902, 0.00284314, 0.0019715, 0.00193274], "12-32-04"],
  [[0.05774436, 0.0454902, 0.03154405, 0.03092385], "12-34-04"],
  [[0.00360902, 0.00284314, 0.0019715, 0.00193274], "12-34-07"],
  [[0.00360902, 0.00284314, 0.0019715, 0.00193274], "12-38-02"],
];

export const DIV90_COMPOSITION: readonly Div90Assembly[] = [
  { code: "90-20-01", name: "Kitchen remodel, complete", unit: "EA", source: "recipes.ts KITCHEN.medium cabinet set (20 base, 16 upper, 1 pantry, crown, fillers, hardware pkg); the estimator cross-checks kitchen remodels against this assembly", nonCabinet: [19108.08, 38470.76, 90913.76, 122478.8], parts: [part("12-32-01", 20), part("12-32-02", 16), part("12-32-04", 1), part("12-34-04", 16), part("12-34-07", 1), part("12-38-02", 1)] },
  { code: "90-20-02", name: "Kitchen remodel, per SF of kitchen", unit: "SF", source: "same cabinet set as 90-20-01, scaled per tier by (90-20-02 / 90-20-01) so the per-SF row keeps the complete row's cabinet share (the literal 150 SF scale-down would imply a 52-73% cabinet share)", nonCabinet: [68.96, 109.38, 179.24, 236.72], parts: PER_SF.map(([amounts, code]) => part(code, amounts)) },
  { code: "90-20-03", name: "Add kitchen island (cabinet, top, power)", unit: "EA", source: "one 8 ft island cabinetry (recipes.ts island line)", nonCabinet: [2360, 4430, 8430, 12810], parts: [part("12-32-06", 1)] },
  { code: "90-20-06", name: "Pantry conversion", unit: "EA", source: "ASSUMED 8 LF walk-in pantry shelving (built-ins default width 8 ft, recipes.ts)", nonCabinet: [400, 1600, 2800, 4000], parts: [part("12-32-16", 8)] },
  { code: "90-20-07", name: "Kitchen refresh (paint cabinets, tops, backsplash, hardware)", unit: "EA", source: "kitchen refresh recipe: hardware package (painting 12-39-02 unchanged in v3.2)", nonCabinet: [9750, 15400, 22600, 32000], parts: [part("12-38-02", 1)] },
  { code: "90-20-08", name: "Scullery / prep kitchen", unit: "EA", source: "ASSUMED 8 LF butler/scullery cabinetry (built-ins default width 8 ft)", nonCabinet: [11800, 20200, 32800, 49600], parts: [part("12-32-15", 8)] },
  { code: "90-20-09", name: "Outdoor kitchen, complete", unit: "EA", source: "ASSUMED 8 LF outdoor kitchen cabinetry (built-ins default width 8 ft)", nonCabinet: [8000, 15600, 30400, 55600], parts: [part("12-31-02", 8)] },
  { code: "90-20-10", name: "Wet bar / beverage station", unit: "EA", source: "shares.ts BAR profile: 8 LF wet bar cabinetry", nonCabinet: [2800, 5200, 9240, 15400], parts: [part("12-44-08", 8)] },
  { code: "90-30-01", name: "Powder room remodel", unit: "EA", source: "bath recipe: single vanity with top", nonCabinet: [2210, 3440, 6370, 6930], parts: [part("12-41-01", 1)] },
  { code: "90-30-02", name: "Hall / guest bath remodel", unit: "EA", source: "bath recipe: single vanity with top", nonCabinet: [9980, 13750, 19320, 26640], parts: [part("12-41-01", 1)] },
  { code: "90-30-03", name: "Primary bath remodel", unit: "EA", source: "bath recipe: double vanity with top for a primary bath", nonCabinet: [11120, 13770, 28320, 46250], parts: [part("12-41-02", 1)] },
  { code: "90-30-08", name: "Basement bathroom add (incl. ejector)", unit: "EA", source: "shares.ts BASEMENT_BATH profile: one vanity", nonCabinet: [7970, 12110, 18450, 24430], parts: [part("12-41-01", 1)] },
  { code: "90-30-09", name: "Bathroom refresh (vanity, toilet, fixtures, paint)", unit: "EA", source: "bath refresh: one vanity", nonCabinet: [4150, 6510, 9870, 13030], parts: [part("12-41-01", 1)] },
  { code: "90-30-12", name: "Jack-and-Jill bath", unit: "EA", source: "Jack-and-Jill: one double vanity", nonCabinet: [27520, 41090, 64320, 90760], parts: [part("12-41-02", 1)] },
  { code: "90-10-01", name: "New home construction, complete (excl. land)", unit: "SF", source: "shares.ts HOUSE profile per SF (30 LF kitchen, 3 vanities per 2,200 SF)", nonCabinet: [146.63, 194.21, 259.6, 287.58], parts: [part("12-31-01", 0.013636363636363636), part("12-41-01", 0.0013636363636363637)] },
  { code: "90-40-01", name: "Whole-home renovation", unit: "SF", source: "shares.ts RENOVATION profile per SF", nonCabinet: [57.29, 103.63, 128.56, 165.84], parts: [part("12-31-01", 0.015), part("12-41-01", 0.0015)] },
  { code: "90-50-05", name: "In-law suite addition", unit: "EA", source: "shares.ts CONVERSION kitchenette (10 LF) plus one vanity", nonCabinet: [66377.3, 87551.4, 118592.2, 153617.9], parts: [part("12-31-01", 10), part("12-41-01", 1)] },
  { code: "90-50-09", name: "ADU, garage conversion", unit: "EA", source: "shares.ts CONVERSION profile: 10 LF kitchenette, one vanity", nonCabinet: [62127.3, 77351.4, 90972.2, 106227.9], parts: [part("12-31-01", 10), part("12-41-01", 1)] },
  { code: "90-50-10", name: "ADU, new detached (600 SF)", unit: "EA", source: "one ADU kitchenette (10 LF) plus one vanity, as shares.ts CONVERSION", nonCabinet: [97497.3, 119851.4, 144052.2, 176827.9], parts: [part("12-31-01", 10), part("12-41-01", 1)] },
  { code: "90-50-11", name: "ADU, attached", unit: "EA", source: "one ADU kitchenette (10 LF) plus one vanity, as shares.ts CONVERSION", nonCabinet: [88727.3, 124951.4, 167172.2, 215227.9], parts: [part("12-31-01", 10), part("12-41-01", 1)] },
  { code: "90-45-01", name: "Laundry room remodel", unit: "EA", source: "laundry room cabinetry, complete (one package)", nonCabinet: [4500, 8000, 12500, 21000], parts: [part("12-43-04", 1)] },
  { code: "90-45-02", name: "Mudroom remodel (existing space)", unit: "EA", source: "mudroom benches and lockers package (one)", nonCabinet: [5500, 8500, 14000, 22000], parts: [part("12-42-05", 1)] },
  { code: "90-45-04", name: "Home office build-out", unit: "EA", source: "built-ins recipe default width 8 ft of desk + uppers", nonCabinet: [1680, 4200, 8960, 17600], parts: [part("12-44-06", 8)] },
  { code: "90-45-05", name: "Basement bar", unit: "EA", source: "shares.ts BAR profile: 8 LF wet bar cabinetry", nonCabinet: [1900, 3360, 7520, 9440], parts: [part("12-44-08", 8)] },
];

/** Assemblies the derivation left unchanged because the cabinet quantity is not determined. */
export const DIV90_OWNER_REVIEW: Readonly<Record<string, string>> = {
  "90-45-06": "home theater: media wall not necessarily included; owner review",
  "90-45-07": "wine room: racking quantity undefined; owner review",
  "90-50-02": "kitchen bump-out: share of cabinets undefined; owner review",
  "90-40-05": "mudroom conversion per SF: built-in quantity per SF undefined; owner review",
  "90-30-11": "aging-in-place package: no vanity named; owner review",
};

const TIER_NAMES = ["Essential", "Signature", "Premium", "Luxury"] as const;
const round = (n: number) => Math.round(n * 100) / 100;
function tierAmount(row: PriceBookRow, tier: number): number | null {
  const value = row[10 + tier];
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

export function division90Assembly(code: string): Div90Assembly | undefined {
  return DIV90_COMPOSITION.find(entry => entry.code === code);
}

/** Four finish rates for one assembly from the component rows in this book. Null when a component row is missing. */
export function composeDivision90(assembly: Div90Assembly, byCode: ReadonlyMap<string, PriceBookRow>): [number, number, number, number] | null {
  const tiers: number[] = [];
  for (let tier = 0; tier < 4; tier++) {
    let sum = assembly.nonCabinet[tier];
    for (const item of assembly.parts) {
      const row = byCode.get(item.code);
      const rate = row ? tierAmount(row, tier) : null;
      if (rate === null) return null;
      sum += item.qty[tier] * rate;
    }
    tiers.push(round(sum));
  }
  return tiers as [number, number, number, number];
}

/** Replace mapped Division 90 book costs with the composition. Other rows are copied unchanged. */
export function compileDivision90(lines: readonly PriceBookRow[]): PriceBookRow[] {
  const byCode = new Map(lines.map(line => [line[0], line]));
  return lines.map(line => {
    const assembly = division90Assembly(line[0]);
    if (!assembly) return line;
    const tiers = composeDivision90(assembly, byCode);
    if (!tiers) return line;
    const next = line.slice() as PriceBookRow;
    next[10] = tiers[0]; next[11] = tiers[1]; next[12] = tiers[2]; next[13] = tiers[3];
    return next;
  });
}

/** True when compiler use is switched on. Off until every publish path is ready to write the composition. */
export function division90CompileEnabled(env: Readonly<Record<string, string | undefined>> = process.env): boolean {
  return env.P5_DIV90_COMPILE === "on";
}

/**
 * Assemblies whose published book cost differs from the composition by more than 1%.
 * Codes in DIV90_OWNER_REVIEW are not checked. A missing component row is a failure.
 */
export function division90Issues(lines: readonly PriceBookRow[]): string[] {
  const byCode = new Map(lines.map(line => [line[0], line]));
  const issues: string[] = [];
  for (const assembly of DIV90_COMPOSITION) {
    const row = byCode.get(assembly.code);
    if (!row) continue;
    const composed = composeDivision90(assembly, byCode);
    if (!composed) {
      issues.push(`${assembly.code}: its composition names a cabinet row that is not in this release.`);
      continue;
    }
    for (let tier = 0; tier < 4; tier++) {
      const literal = tierAmount(row, tier);
      const expected = composed[tier];
      if (literal === null) {
        issues.push(`${assembly.code} ${TIER_NAMES[tier]}: the book cost is not a number.`);
        continue;
      }
      const base = Math.abs(expected) > 0.005 ? Math.abs(expected) : Math.abs(literal);
      if (!(base > 0)) continue;
      const pct = Math.abs(literal - expected) / base;
      if (pct > 0.01) {
        issues.push(`${assembly.code} ${TIER_NAMES[tier]}: book cost ${literal} differs from its composition ${expected} by ${Math.round(pct * 1000) / 10}%, which is more than 1%.`);
      }
    }
  }
  return issues;
}
