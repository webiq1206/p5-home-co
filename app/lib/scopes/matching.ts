/**
 * Matching a line of scope to the cost book, and its quantity to that line.
 *
 * Owner, 29 November 2026: "there is absolutely no reason that line items
 * cannot be matched to our cost book ... the system needs to be intelligent
 * enough to match to the appropriate line item, the most relevant."
 *
 * Found by running real P5 documents through the reader on that day:
 *   - A scope of work with 76 lines was read complete, but 34 went unpriced.
 *     "Building Permits. Qty 1 LS" was refused because the book prices a
 *     permit EACH, and "Demo Kitchen Cabinets. Qty 3 HRS" because the book
 *     prices demolition by the linear foot. The stated quantity had been
 *     dropped, so there was nothing to price.
 *   - A plan set's covered patio and covered porch were priced at the whole
 *     new-home rate per square foot, about $248,000 too much on one house,
 *     although the book has a line for each.
 *
 * What this module does, in order, all on the server and all checked:
 *   1. recoverStatedQuantities: a quantity or hours printed in the document
 *      and quoted as the task's evidence is put back on the task. Nothing is
 *      invented: the number is read from the task's own quoted source text.
 *   2. correctAssemblyCodes: a whole-project rate is only ever applied to what
 *      it names. A porch, patio, garage, bonus room or basement priced at the
 *      new-home living-area rate is moved to its own cost book line.
 *   3. rematch (in engine.ts, with the model): a line with no code, or whose
 *      stated unit the chosen line cannot price, is offered the closest lines
 *      from the WHOLE book and the model picks the most relevant one whose
 *      unit fits. The server accepts the pick only when the code exists and
 *      its unit can price the quantity.
 *
 * unitsAgree() is the one definition of "this quantity can be priced by this
 * rate": the same unit, or a count in either spelling (one lump sum is one
 * each). Square feet never agree with linear feet.
 */
import { allCostBookEntries, costBookEntry, type CostBookEntry } from "./costbook.ts";
import { unit as canonicalUnit } from "./normalize.ts";
import type { ScopeDoc, ScopeTask } from "./types.ts";

/** Units that all mean "this many of the thing": one lump sum is one each. */
const COUNT_UNITS = new Set(["EA", "LS", "JOB", "LOT", "SET", "ALLOW", "ALLOWANCE", "UNIT"]);
const HOUR_UNITS = new Set(["HR", "HRS", "HOUR", "HOURS", "MH"]);

export function unitsAgree(a: string | null | undefined, b: string | null | undefined): boolean {
  const x = (a ?? "").trim().toUpperCase(), y = (b ?? "").trim().toUpperCase();
  if (!x || !y) return false;
  return x === y || (COUNT_UNITS.has(x) && COUNT_UNITS.has(y));
}

export const isHourUnit = (u: string | null | undefined) => HOUR_UNITS.has((u ?? "").trim().toUpperCase());

/** "Qty 300 LF", "Qty. 1 LS", "Qty 2.5 HRS", "QTY: 1,200 SF". Only an explicit quantity label is trusted. */
const STATED = /\bQ(?:ty|uantity)\b\.?\s*:?\s*(\d[\d,]*(?:\.\d+)?)\s*([A-Za-z][A-Za-z.]{0,11})\b/i;

export function statedQuantity(text: string | null | undefined): { value: number; unit: string } | null {
  const match = STATED.exec(text ?? "");
  if (!match) return null;
  const value = Number(match[1].replace(/,/g, ""));
  if (!Number.isFinite(value) || value <= 0) return null;
  return { value, unit: canonicalUnit(match[2].replace(/\.$/, "")) };
}

const hasQuantity = (task: ScopeTask) =>
  Boolean(task.quantity && (task.quantity.measurementId || (typeof task.quantity.value === "number" && Number.isFinite(task.quantity.value))));
const hasHours = (task: ScopeTask) => Boolean(task.laborHours && typeof task.laborHours.value === "number" && task.laborHours.value > 0);

/**
 * Put back a quantity or hours the document printed and the reader left off.
 * Reads only the task's own evidence quotes, and never overwrites a value the
 * reader or a person set.
 */
export function recoverStatedQuantities(doc: ScopeDoc): { recovered: number } {
  let recovered = 0;
  for (const task of doc.tasks) {
    if (task.edited?.includes("quantity") || task.edited?.includes("laborHours")) continue;
    const stated = task.evidence.map((e) => statedQuantity(e.quote)).find(Boolean);
    if (!stated) continue;
    if (isHourUnit(stated.unit)) {
      if (!hasHours(task)) { task.laborHours = { value: stated.value, basis: "stated", note: "Hours as printed in the source document." }; recovered += 1; }
      continue;
    }
    if (!hasQuantity(task)) { task.quantity = { measurementId: null, value: stated.value, unit: stated.unit, factor: null, estimated: false }; recovered += 1; }
  }
  return { recovered };
}

/**
 * Whole-project rates and the parts of a house they must never be applied to.
 * Each entry: when a task carries one of `from` and its words name the part,
 * it is priced from `to` instead. Every `to` is a line in the cost book; a
 * code the active book does not hold is skipped, never guessed.
 */
const LIVING_AREA_RATES = ["90-10-01", "90-40-01", "90-50-01"];
const ASSEMBLY_PARTS: { part: RegExp; not?: RegExp; from: string[]; to: string; name: string }[] = [
  { part: /\bbonus\s+room\b/i, from: ["90-10-01"], to: "90-10-06", name: "bonus room over garage" },
  { part: /\b(?:covered\s+)?(?:front\s+|back\s+|rear\s+)?porch\b/i, from: [...LIVING_AREA_RATES, "90-10-03"], to: "06-15-06", name: "covered front porch" },
  { part: /\b(?:covered\s+)?patio\b/i, not: /\bpatio\s+door\b/i, from: [...LIVING_AREA_RATES, "90-10-03"], to: "06-15-05", name: "covered patio" },
  { part: /\bunfinished\s+basement\b/i, from: ["90-10-01"], to: "90-10-04", name: "unfinished basement" },
  { part: /\bfinished\s+basement\b/i, not: /\bunfinished\b/i, from: ["90-10-01"], to: "90-10-05", name: "finished basement" },
  { part: /\b(?:garage|shop)\b/i, not: /\bbonus\b|\bover\s+(?:the\s+)?garage\b|\bgarage\s+door\b/i, from: ["90-10-01"], to: "90-10-03", name: "garage area" },
];

export function correctAssemblyCodes(doc: ScopeDoc): { corrected: { taskId: string; from: string; to: string }[] } {
  const corrected: { taskId: string; from: string; to: string }[] = [];
  for (const task of doc.tasks) {
    if (!task.costCode || task.edited?.includes("costCode")) continue;
    // The title names the part. A description such as "home with attached garage and covered porch" does not.
    const words = `${task.title} ${task.area ?? ""}`;
    for (const rule of ASSEMBLY_PARTS) {
      if (!rule.from.includes(task.costCode) || !rule.part.test(words) || rule.not?.test(words)) continue;
      const target = costBookEntry(rule.to);
      if (!target) continue;
      corrected.push({ taskId: task.id, from: task.costCode, to: rule.to });
      task.costCode = rule.to;
      task.division = target.division;
      task.notes = [task.notes, `Priced as ${rule.name}, not at the whole-house rate.`].filter(Boolean).join(" ");
      break;
    }
  }
  return { corrected };
}

// ---------------------------------------------------------------------------
// The closest lines in the whole book, for the second matching pass.
// ---------------------------------------------------------------------------

const STOP = new Set(["the", "and", "for", "with", "per", "new", "all", "any", "from", "into", "onto", "over", "under", "typ", "misc", "incl", "including", "install", "installation", "installed", "provide", "supply", "labor", "material", "materials", "complete", "existing", "work", "area", "areas", "affected", "general"]);
/** Words that mean the same thing in a scope and in the book. */
const SAME: Record<string, string> = {
  demo: "demolition", demolish: "demolition", remove: "demolition", removal: "demolition", tearout: "demolition",
  gypsum: "drywall", sheetrock: "drywall", gyp: "drywall", gwb: "drywall",
  permits: "permit", fees: "fee", cabinets: "cabinet", cabinetry: "cabinet", countertops: "countertop", tops: "countertop",
  windows: "window", doors: "door", toilets: "toilet", sinks: "sink", faucets: "faucet", outlets: "outlet", receptacle: "outlet", receptacles: "outlet",
  painting: "paint", repaint: "paint", flooring: "floor", floors: "floor", tiles: "tile", tiling: "tile", roofing: "roof", siding: "siding",
  framing: "frame", framed: "frame", insulate: "insulation", insulated: "insulation", electrical: "electric", plumbing: "plumb",
  dumpster: "disposal", haul: "disposal", debris: "disposal", engineer: "engineering", structural: "structural", stucco: "stucco",
  sheathing: "sheathing", osb: "sheathing", trim: "trim", baseboard: "base", baseboards: "base", hvac: "hvac", ducts: "duct", ductwork: "duct",
};

export function words(text: string): string[] {
  return text.toLowerCase().replace(/[^a-z0-9/ ]+/g, " ").split(/[\s/]+/)
    .map((w) => SAME[w] ?? (w.length > 4 && w.endsWith("s") && !w.endsWith("ss") ? w.slice(0, -1) : w))
    .filter((w) => w.length > 2 && !STOP.has(w));
}

type Indexed = { entry: CostBookEntry; item: Set<string>; section: Set<string> };
const INDEX = new WeakMap<object, { rows: Indexed[]; weight: Map<string, number> }>();

function index() {
  const all = allCostBookEntries();
  const key = all[0] ?? INDEX; // one index per catalog in scope
  let built = INDEX.get(key as object);
  if (!built) {
    const rows = all.map((entry) => ({ entry, item: new Set(words(entry.item)), section: new Set(words(`${entry.section} ${entry.divisionName}`)) }));
    const seen = new Map<string, number>();
    for (const row of rows) for (const w of row.item) seen.set(w, (seen.get(w) ?? 0) + 1);
    // A word on few lines says more than a word on hundreds.
    const weight = new Map([...seen].map(([w, count]) => [w, Math.log(1 + rows.length / count)]));
    built = { rows, weight };
    INDEX.set(key as object, built);
  }
  return built;
}

/** The lines of the whole cost book closest to this task's words, best first. A unit that fits the quantity ranks higher. */
export function shortlist(task: Pick<ScopeTask, "title" | "description" | "area" | "division">, quantityUnit: string | null, limit = 14): CostBookEntry[] {
  const { rows, weight } = index();
  const title = new Set(words(task.title)), rest = new Set(words(`${task.description ?? ""} ${task.area ?? ""}`));
  const scored: { entry: CostBookEntry; score: number }[] = [];
  for (const row of rows) {
    if (row.entry.percentage) continue;
    let score = 0;
    for (const w of row.item) score += title.has(w) ? 2 * (weight.get(w) ?? 1) : rest.has(w) ? 0.6 * (weight.get(w) ?? 1) : 0;
    for (const w of row.section) if (title.has(w)) score += 0.3;
    if (score <= 0) continue;
    // Shorter book names that are fully covered are better matches than long ones half covered.
    score *= [...row.item].filter((w) => title.has(w) || rest.has(w)).length / Math.max(1, row.item.size) + 0.5;
    if (row.entry.division === task.division) score *= 1.15;
    if (quantityUnit && unitsAgree(quantityUnit, row.entry.uom)) score *= 1.6;
    scored.push({ entry: row.entry, score });
  }
  return scored.sort((a, b) => b.score - a.score || a.entry.code.localeCompare(b.entry.code)).slice(0, limit).map((s) => s.entry);
}

/** The unit a task's own quantity is in, when it has one (a linked measurement's unit wins). */
export function taskUnit(task: ScopeTask, doc: ScopeDoc): string | null {
  const q = task.quantity;
  if (!q) return null;
  const measurement = q.measurementId ? doc.measurements.find((m) => m.id === q.measurementId) : null;
  return (q.unit || measurement?.unit || null) ?? null;
}

/** A line the second pass should look at again: no code, or a quantity its code cannot price and no stated hours to fall back on. */
export function needsRematch(task: ScopeTask, doc: ScopeDoc): boolean {
  if (task.dismissed || task.quote || task.allowance || task.edited?.includes("costCode")) return false;
  if (task.bucket !== "approved" && task.bucket !== "optional") return false;
  const entry = costBookEntry(task.costCode);
  if (!entry) return true;
  if (entry.percentage) return false;
  const unit = taskUnit(task, doc);
  if (!unit || !hasQuantity(task)) return false;
  return !unitsAgree(unit, entry.uom) && !hasHours(task);
}

export type RematchChoice = { taskId: string; code: string | null; reason?: string | null };

/**
 * Apply the model's picks. A pick is used only when the code is in the cost
 * book AND it was on the list offered for that task AND, when the task has a
 * quantity, the line's unit can price it. Anything else leaves the task as it was.
 */
export function applyRematch(doc: ScopeDoc, offered: Map<string, string[]>, choices: readonly RematchChoice[]): { changed: { taskId: string; from: string | null; to: string }[] } {
  const changed: { taskId: string; from: string | null; to: string }[] = [];
  for (const choice of choices) {
    const task = doc.tasks.find((t) => t.id === choice.taskId);
    const code = (choice.code ?? "").trim();
    if (!task || !code || code === task.costCode || !offered.get(task.id)?.includes(code)) continue;
    const entry = costBookEntry(code);
    if (!entry || entry.percentage) continue;
    const unit = taskUnit(task, doc);
    if (unit && hasQuantity(task) && !unitsAgree(unit, entry.uom)) continue;
    changed.push({ taskId: task.id, from: task.costCode ?? null, to: code });
    task.costCode = code;
    task.division = entry.division;
    // Said on the task, so whoever reviews the scope sees which lines the second pass chose and why.
    const why = (choice.reason ?? "").replace(/\s+/g, " ").trim().slice(0, 160);
    task.notes = [task.notes, `Matched to cost book line ${code} (${entry.item}) on a second pass${why ? `: ${why}` : ""}.`].filter(Boolean).join(" ");
  }
  return { changed };
}
