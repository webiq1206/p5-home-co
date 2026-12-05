/**
 * Cabinetry supplier rule (owner, 5 December 2026).
 *
 * ProCraft Cabinetry is the standard pricing source for every cabinetry product on every
 * estimate, quote and bid: kitchen cabinets, vanities, built-ins, laundry, mudroom, office,
 * pantry and storage cabinetry, and their accessories, trim, fillers and panels. A ProCraft
 * dealer quote by SKU takes precedence over a cost book rate, a past estimate, an industry
 * average or a price per foot.
 *
 * Until a job carries a ProCraft quote, its cabinetry is priced from the released cost book
 * (owner, 5 December 2026: "Price and flag"; the cost book's cabinet lines are kept current
 * from ProCraft quotes as they come in). The price still shows, and the TEAM is told, on every
 * internal surface, that the cabinetry is not yet on a ProCraft quote. Nothing here changes a
 * price or reaches a customer.
 *
 * This file imports nothing, so the browser, the shared engine and both site estimators can
 * use it.
 */

export const CABINET_SUPPLIER = "ProCraft Cabinetry";

/**
 * Cost book sections that are cabinetry PRODUCT. Not in the list on purpose: 12-01 (labor
 * rates), 12-36 and 12-37 (countertops), 12-39 (refacing, painting, install labor, design and
 * measurement: work on or around cabinets, not product bought from the supplier).
 */
const PRODUCT_SECTIONS = new Set([
  "12-31", // kitchen cabinets
  "12-32", // components and specialty units
  "12-33", // per-box pricing
  "12-34", // finish upgrades, crown, light rail, panels, fillers, toe kick
  "12-35", // accessories and hardware
  "12-38", // cabinet hardware
  "12-41", // vanities and bath storage
  "12-42", // mudroom built-ins
  "12-43", // laundry cabinetry
  "12-44", // built-ins and millwork
  "12-45", // closet systems
  "12-46", // commercial casework
]);

/** Product that is bought, not built: replacement doors come from the supplier too. */
const PRODUCT_CODES = new Set(["12-39-05"]);

const bare = (code: string) => code.trim().toUpperCase().replace(/^PB-/, "").replace(/-[ML]$/, "");

/** True when a cost book code is a cabinetry product line. Accepts "PB-" codes and the -M and -L components. */
export function isCabinetryCode(code: string | null | undefined): boolean {
  if (!code) return false;
  const c = bare(code);
  if (!/^\d{2}-\d{2}-\d{2}$/.test(c)) return false;
  return PRODUCT_CODES.has(c) || PRODUCT_SECTIONS.has(c.slice(0, 5));
}

const WORDS = /\b(cabinet(s|ry)?|vanit(y|ies)|casework|built[- ]ins?|pantry (unit|cabinet)|linen tower|toe[- ]kick|filler(s)?|end panel(s)?|light rail|scribe mold(ing)?)\b/i;
/** Work on or beside cabinets that is not product from the supplier. */
const NOT_PRODUCT = /\b(remov(e|al)|demo(lition)?|haul|paint(ing)?|refac(e|ing)|restain|refinish|install(ation)? labor|labor only|design fee|measurement|countertop|under[- ]cabinet (led|light))/i;

/** For a line with no cost book code: its words. Removal, painting and labor-only lines are not product. */
export function isCabinetryText(text: string | null | undefined): boolean {
  if (!text) return false;
  return WORDS.test(text) && !NOT_PRODUCT.test(text);
}

export type CabinetLine = { code?: string | null; text?: string | null; supplier?: string | null };

/** A line counts when its code says so, or, with no usable code, when its words do. */
export function isCabinetryLine(line: CabinetLine): boolean {
  if (line.code && /\d{2}-\d{2}-\d{2}/.test(line.code)) return isCabinetryCode(line.code);
  return isCabinetryText(line.text);
}

/** Cabinetry lines that are not on a supplier quote yet. */
export function cabinetryWithoutQuote<T extends CabinetLine>(lines: readonly T[]): T[] {
  return lines.filter((line) => isCabinetryLine(line) && !/procraft/i.test(line.supplier ?? ""));
}

/**
 * The one sentence the team reads. Null when the job has no cabinetry, or all of it is on a
 * ProCraft quote. Internal only: never print it for a customer.
 */
export function cabinetSourceNote(lines: readonly CabinetLine[]): string | null {
  const open = cabinetryWithoutQuote(lines).length;
  if (!open) return null;
  return `Cabinetry (${open} line${open === 1 ? "" : "s"}) is priced from the cost book, not a ${CABINET_SUPPLIER} quote. Before a firm price or a purchase, price it in the ProCraft dealer account by SKU with freight, tax, assembly and delivery, and record the SKUs, quantities and costs on the job. Anything ProCraft does not carry needs another source and a price check.`;
}
