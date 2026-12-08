/**
 * Matching scope lines to the cost book. Every case here is a line from a
 * real P5 scope of work or plan set read on 29 November 2026 (names removed),
 * and the failure it shows is one that reading produced before these rules.
 */
import assert from "node:assert/strict";
import test from "node:test";

import { costBookEntry } from "../app/lib/scopes/costbook.ts";
import { improveMatches } from "../app/lib/scopes/engine.ts";
import {
  applyRematch, correctAssemblyCodes, needsRematch, recoverStatedQuantities, shortlist, statedQuantity, taskUnit, unitsAgree,
} from "../app/lib/scopes/matching.ts";
import { priceScope } from "../app/lib/scopes/pricing.ts";
import { DEFAULT_SCOPE_SETTINGS, emptyScope, type ScopeDoc, type ScopeTask } from "../app/lib/scopes/types.ts";

const ctx = (service = "remodel") => ({ service, finishTier: "mid" as const, settings: { ...DEFAULT_SCOPE_SETTINGS }, acknowledged: new Set<string>(), now: new Date("2026-11-29T18:00:00Z") });
const task = (over: Partial<ScopeTask> & { id: string; title: string }): ScopeTask => ({
  description: over.title, area: null, phase: "construction", division: (over.costCode ?? "01").slice(0, 2), bucket: "approved", certainty: "confirmed",
  costCode: null, quantity: null, performer: "subcontractor", laborHours: null, materials: [], selections: [], notes: null, evidence: [], origin: "generated", ...over,
});
const quote = (text: string) => [{ assetId: 1, t: null, page: 1, quote: text }];
const doc = (tasks: ScopeTask[], measurements: ScopeDoc["measurements"] = []): ScopeDoc => ({ ...emptyScope(), tasks, measurements });
const priced = (d: ScopeDoc, service?: string) => { const p = priceScope(d, ctx(service)); return { p, by: (id: string) => p.lines.filter((l) => l.taskId === id), issue: (id: string) => p.issues.filter((i) => i.taskId === id) }; };

test("a count is a count however it is written, and nothing else is", () => {
  for (const [a, b] of [["LS", "EA"], ["EA", "LS"], ["JOB", "EA"], ["SF", "SF"], ["lf", "LF"]]) assert.ok(unitsAgree(a, b), `${a} ${b}`);
  for (const [a, b] of [["SF", "LF"], ["LS", "SF"], ["HR", "EA"], ["GAL", "SF"], ["", "EA"], [null, "EA"]]) assert.ok(!unitsAgree(a, b), `${a} ${b}`);
});

test("a quantity is read only from an explicit quantity label", () => {
  assert.deepEqual(statedQuantity("Building Permits & Plan Review Fees. Qty 1 LS."), { value: 1, unit: "LS" });
  assert.deepEqual(statedQuantity("7/16in OSB Wall Sheathing. Qty 2,000 SF."), { value: 2000, unit: "SF" });
  assert.deepEqual(statedQuantity("Demo Kitchen Cabinets. Qty 3 HRS."), { value: 3, unit: "HR" });
  assert.deepEqual(statedQuantity("Quantity: 2.5 hours"), { value: 2.5, unit: "HR" });
  for (const text of ["Custom cabinetry to fit 7'-8\" ceiling", "Main level 3401 SF", "Install 4 doors", "Qty TBD", "Qty 0 EA", null]) assert.equal(statedQuantity(text), null, String(text));
});

test("a printed quantity the reader left off is put back, and a value already there is never replaced", () => {
  const d = doc([
    task({ id: "permit", title: "Building permits and plan review", costCode: "00-20-02", evidence: quote("Building Permits & Plan Review Fees. Qty 1 LS.") }),
    task({ id: "demo", title: "Demo kitchen cabinets", costCode: "02-41-01", performer: "internal", evidence: quote("Demo Kitchen Cabinets. Qty 3 HRS.") }),
    task({ id: "kept", title: "Wall sheathing", costCode: "06-16-01", quantity: { value: 1800, unit: "SF" }, evidence: quote("7/16in OSB Wall Sheathing. Qty 2000 SF.") }),
    task({ id: "edited", title: "Flashing", edited: ["quantity"], evidence: quote("Z-Flashing. Qty 300 LF.") }),
    task({ id: "none", title: "Protect floors", evidence: quote("Protect existing floors during work") }),
  ]);
  assert.equal(recoverStatedQuantities(d).recovered, 2);
  assert.deepEqual([d.tasks[0].quantity?.value, d.tasks[0].quantity?.unit], [1, "LS"]);
  assert.deepEqual([d.tasks[1].laborHours?.value, d.tasks[1].laborHours?.basis, d.tasks[1].quantity], [3, "stated", null]);
  assert.equal(d.tasks[2].quantity?.value, 1800);
  assert.equal(d.tasks[3].quantity, null);
  assert.equal(d.tasks[4].quantity, null);
});

test("one lump sum prices a line the book sells each, and stated hours price a line the book sells by the foot", () => {
  const each = ["00-20-02", "00-20-03", "00-20-01"].find((code) => costBookEntry(code)?.uom === "EA")!;
  const d = doc([
    task({ id: "permit", title: "Building permit", costCode: each, division: "00", phase: "pre-construction", quantity: { value: 1, unit: "LS" } }),
    task({ id: "demo", title: "Demo interior partition walls", costCode: "06-10-05", performer: "internal", laborHours: { value: 24, basis: "stated" } }),
    task({ id: "guess", title: "Demo drop-in ceilings", costCode: "06-10-05", performer: "internal", laborHours: { value: 12, basis: "proposed" } }),
  ]);
  const { by, issue } = priced(d);
  assert.equal(by("permit").length, 1, "1 LS against an EA line is priced");
  assert.equal(issue("permit").length, 0);
  assert.deepEqual([by("demo")[0].basis, by("demo")[0].quantity, by("demo")[0].price], ["internal-labor", 24, 3000], "24 stated hours at $125");
  assert.ok(by("demo")[0].source.includes("06-10-05"));
  // Hours somebody proposed are not a price: the line still asks.
  assert.equal(by("guess").length, 0);
  assert.ok(issue("guess").some((i) => i.kind === "missing-quantity" && i.blocking));
});

test("square feet are never priced by a linear-foot rate", () => {
  const d = doc([task({ id: "wall", title: "Interior partition walls", costCode: "06-10-05", quantity: { value: 400, unit: "SF" } })]);
  const { by, issue } = priced(d);
  assert.equal(by("wall").length, 0);
  assert.ok(issue("wall")[0].message.includes("priced per LF"));
});

test("labor and materials listed apart are charged once when one measured line prices the work", () => {
  const d = doc([
    task({ id: "board", title: "1/2in gypsum board, walls and ceilings", costCode: "09-29-01", quantity: { value: 6500, unit: "SF" } }),
    task({ id: "mud", title: "Joint compound, tape, screws and corner bead", costCode: "09-29-01", quantity: { value: 1, unit: "LS" } }),
    task({ id: "hang", title: "Drywall hang, finish and texture labor", costCode: "09-29-01", performer: "internal", laborHours: { value: 130, basis: "stated" } }),
  ]);
  const { p, by, issue } = priced(d);
  assert.equal(by("board").length, 1);
  assert.equal(by("mud").length + by("hang").length, 0, "the measured line already carries labor and material");
  for (const id of ["mud", "hang"]) {
    assert.equal(issue(id).length, 1);
    assert.equal(issue(id)[0].blocking, false);
    assert.ok(issue(id)[0].message.includes("not priced separately") && issue(id)[0].message.includes("09-29-01"));
  }
  // Without the measured line the hours are the only price there is, so they are billed.
  const alone = priced(doc([d.tasks[2]]));
  assert.deepEqual([alone.by("hang")[0]?.basis, alone.by("hang")[0]?.quantity], ["internal-labor", 130]);
  assert.ok(p.lines.every((l) => l.price >= 0));
});

test("a whole-house rate prices living area only: porch, patio, garage and bonus room take their own lines", () => {
  const d = doc([
    task({ id: "home", title: "New home construction, complete (excluding land)", description: "Two-story home with attached garage, covered porch and patio", costCode: "90-10-01", quantity: { value: 3401, unit: "SF" } }),
    task({ id: "porch", title: "Covered porch construction", costCode: "90-10-01", quantity: { value: 253, unit: "SF" } }),
    task({ id: "patio", title: "Covered patio construction", costCode: "90-10-01", quantity: { value: 462, unit: "SF" } }),
    task({ id: "garage", title: "3-car garage", costCode: "90-10-01", quantity: { value: 1234, unit: "SF" } }),
    task({ id: "bonus", title: "Bonus room over garage", costCode: "90-10-01", quantity: { value: 459, unit: "SF" } }),
    task({ id: "door", title: "Sliding patio door", costCode: "08-16-02", quantity: { value: 1, unit: "EA" } }),
    task({ id: "person", title: "Covered porch construction", costCode: "90-10-01", edited: ["costCode"], quantity: { value: 100, unit: "SF" } }),
  ]);
  const before = priceScope(structuredClone(d), ctx("new-construction")).totals.basePrice;
  const { corrected } = correctAssemblyCodes(d);
  assert.deepEqual(Object.fromEntries(d.tasks.map((t) => [t.id, t.costCode])), {
    home: "90-10-01", porch: "06-15-06", patio: "06-15-05", garage: "90-10-03", bonus: "90-10-06", door: "08-16-02", person: "90-10-01",
  });
  assert.equal(corrected.length, 4);
  assert.equal(d.tasks[1].division, "06");
  assert.ok(d.tasks[1].notes?.includes("not at the whole-house rate"));
  const after = priceScope(d, ctx("new-construction")).totals.basePrice;
  assert.ok(after < before, "pricing a porch as a house costs more than pricing it as a porch");
  assert.equal(correctAssemblyCodes(d).corrected.length, 0, "running it again changes nothing");
});

test("the closest lines come from the whole book, and a line whose unit fits ranks first", () => {
  const island = shortlist(task({ id: "i", title: "Custom kitchen island cabinetry", division: "12" }), "LS", 6).map((e) => e.code);
  assert.ok(island.includes("12-32-06"), island.join(","));
  const wall = shortlist(task({ id: "w", title: "Interior partition walls, 2x4 framing", division: "06" }), "LF", 6);
  assert.equal(wall[0].uom, "LF");
  assert.ok(wall.some((e) => e.code === "06-10-05"));
  // A task filed under the wrong division still reaches the right line.
  const porch = shortlist(task({ id: "p", title: "Covered front porch", division: "90" }), "SF", 5).map((e) => e.code);
  assert.ok(porch.includes("06-15-06"), porch.join(","));
  assert.deepEqual(shortlist(task({ id: "x", title: "Zzzz qqqq" }), null), []);
});

test("which lines go to the second pass", () => {
  const d = doc([
    task({ id: "nocode", title: "Metal lath and corner beads", quantity: { value: 2000, unit: "SF" } }),
    task({ id: "wrongunit", title: "Custom kitchen island cabinetry", costCode: "12-31-01", quantity: { value: 1, unit: "LS" } }),
    task({ id: "fine", title: "Kitchen cabinets", costCode: "12-31-01", quantity: { value: 95, unit: "LF" } }),
    task({ id: "hours", title: "Demo walls", costCode: "06-10-05", laborHours: { value: 24, basis: "stated" }, quantity: null }),
    task({ id: "quoted", title: "Stucco", quote: { amount: 9000 } }),
    task({ id: "edited", title: "Anything", edited: ["costCode"] }),
    task({ id: "later", title: "Future deck", bucket: "future" }),
  ]);
  assert.deepEqual(d.tasks.filter((t) => needsRematch(t, d)).map((t) => t.id), ["nocode", "wrongunit"]);
  assert.equal(taskUnit(d.tasks[1], d), "LS");
});

test("a pick from the second pass is used only when it is real, was offered and can price the quantity", async () => {
  const build = () => doc([
    task({ id: "island", title: "Custom kitchen island cabinetry", costCode: "12-31-01", division: "12", quantity: { value: 1, unit: "LS" } }),
    task({ id: "lath", title: "Metal lath and corner beads", division: "09", quantity: { value: 2000, unit: "SF" } }),
  ]);
  const offered = new Map([["island", ["12-32-06", "12-31-01"]], ["lath", ["09-01-13", "07-46-06"]]]);
  const d = build();
  const { changed } = applyRematch(d, offered, [
    { taskId: "island", code: "12-32-06", reason: "island cabinetry, complete" },
    { taskId: "lath", code: "09-01-13", reason: "corner bead" },              // EA line against 2,000 SF: refused
    { taskId: "ghost", code: "12-32-06" },                                     // no such task
  ]);
  assert.deepEqual(changed, [{ taskId: "island", from: "12-31-01", to: "12-32-06" }]);
  assert.ok(d.tasks[0].notes?.includes("12-32-06") && d.tasks[0].notes?.includes("second pass"));
  assert.equal(d.tasks[1].costCode, null);
  for (const bad of ["99-99-99", "12-01-05", "", null]) {
    const fresh = build();
    assert.equal(applyRematch(fresh, offered, [{ taskId: "island", code: bad }]).changed.length, 0, `not offered or not real: ${bad}`);
  }

  // End to end with a stand-in for the model: it sees only lines that need it and only real candidates.
  const whole = build();
  whole.tasks.push(task({ id: "porch", title: "Covered porch construction", costCode: "90-10-01", quantity: { value: 253, unit: "SF" } }));
  whole.tasks.push(task({ id: "permit", title: "Building permit", evidence: quote("Building Permit. Qty 1 LS."), costCode: "00-20-02", division: "00" }));
  const seen: string[] = [];
  const report = await improveMatches(whole, async (requests) => {
    for (const r of requests) { seen.push(r.taskId); assert.ok(r.candidates.length > 0 && r.candidates.every((c) => costBookEntry(c.split(" | ")[0]))); }
    return requests.map((r) => ({ taskId: r.taskId, code: r.taskId === "island" ? "12-32-06" : null, reason: "test" }));
  });
  assert.deepEqual(seen.sort(), ["island", "lath"]);
  assert.deepEqual(report, { recovered: 1, corrected: 1, offered: 2, rematched: 1, split: 0, sized: 0 });
  assert.equal(whole.tasks.find((t) => t.id === "porch")?.costCode, "06-15-06");
  assert.equal(whole.tasks.find((t) => t.id === "permit")?.quantity?.value, 1);
});

test("the reader is told to keep stated quantities, to match by meaning and to keep whole-project rates to what they name", async () => {
  const { readFileSync } = await import("node:fs");
  const ai = readFileSync(new URL("../app/lib/scopes/ai.ts", import.meta.url), "utf8");
  for (const phrase of ["most relevant cost book code", "exactly as the source states them", "\"1 LS\" (lumpsum)".replace("lumpsum", "lump sum"), "prices only what its name says", "Never pick a line for different work only because its unit fits"]) {
    assert.ok(ai.includes(phrase), phrase);
  }
  const engine = readFileSync(new URL("../app/lib/scopes/engine.ts", import.meta.url), "utf8");
  assert.ok(engine.indexOf("improveMatches(generated)") > engine.indexOf("normalizeScope(raw"), "matching runs on every freshly read scope");
});

test("doors and trim written as one line become two: doors counted each, trim by the foot", async () => {
  // Owner, 8 December 2026: the wizard asked how many linear feet of doors.
  const { splitCombinedLines } = await import("../app/lib/scopes/matching.ts");
  const d = doc([task({ id: "t1", title: "Repaint all doors and trim throughout the house", area: "Whole house", costCode: "09-91-04" })]);
  const { split } = splitCombinedLines(d);
  assert.equal(split.length, 1);
  assert.deepEqual(d.tasks.map((t) => [t.id, t.costCode]), [["t1", "09-91-04"], ["t1-doors", "09-91-05"]]);
  assert.equal(costBookEntry(d.tasks[0].costCode)?.uom, "LF");
  assert.equal(costBookEntry(d.tasks[1].costCode)?.uom, "EA");
  assert.match(d.tasks[0].title, /^Paint trim throughout the house$/);
  assert.match(d.tasks[1].title, /^Paint interior doors, both sides throughout the house$/);
  assert.ok(!/door/i.test(d.tasks[0].title), "the trim line no longer names doors");
  // Reading the same scope again gives the same two lines, not a third.
  assert.equal(splitCombinedLines(d).split.length, 0);
  assert.equal(d.tasks.length, 2);

  // A quantity already on the line stays with the part that can price it.
  const lf = doc([task({ id: "a", title: "Paint doors and trim", costCode: "09-91-04", quantity: { measurementId: null, value: 400, unit: "LF", factor: null, estimated: false } })]);
  splitCombinedLines(lf);
  assert.equal(lf.tasks.find((t) => t.id === "a")?.quantity?.value, 400);
  assert.equal(lf.tasks.find((t) => t.id === "a-doors")?.quantity, null);
  const ea = doc([task({ id: "b", title: "Paint doors and trim", costCode: "09-91-05", quantity: { measurementId: null, value: 12, unit: "EA", factor: null, estimated: false } })]);
  splitCombinedLines(ea);
  assert.equal(ea.tasks.find((t) => t.id === "b")?.quantity, null);
  assert.equal(ea.tasks.find((t) => t.id === "b-doors")?.quantity?.value, 12);

  // Exterior work takes the exterior lines.
  const ext = doc([task({ id: "x", title: "Paint exterior doors and trim" })]);
  splitCombinedLines(ext);
  assert.deepEqual(ext.tasks.map((t) => t.costCode), ["09-91-09", "09-91-10"]);

  // Left alone: a line a person edited, cabinet doors, doors alone, trim alone.
  for (const t of [
    task({ id: "e", title: "Repaint all doors and trim", edited: ["title"] }),
    task({ id: "c", title: "Paint cabinet doors and trim" }),
    task({ id: "o", title: "Paint interior doors" }),
    task({ id: "r", title: "Paint trim and baseboard" }),
    task({ id: "i", title: "Install doors and trim" }),
  ]) {
    const one = doc([t]);
    assert.equal(splitCombinedLines(one).split.length, 0, t.title);
    assert.equal(one.tasks.length, 1, t.title);
  }

  // It runs on every freshly read scope, and the reader is told the rule.
  const fresh = doc([task({ id: "t1", title: "Repaint all doors and trim throughout the house", costCode: "09-91-04" })]);
  const done = await improveMatches(fresh, async () => []);
  assert.equal(done.split, 1);
  const { readFileSync } = await import("node:fs");
  assert.ok(readFileSync(new URL("../app/lib/scopes/ai.ts", import.meta.url), "utf8").includes("One task is one cost book line"));
  const gaps = readFileSync(new URL("../app/lib/scopes/gaps.ts", import.meta.url), "utf8");
  assert.ok(gaps.includes("How many for ${t.title.toLowerCase()}?"), "a count is not asked as 'how many each'");
});

test("a size in the wording is never priced as a count", async () => {
  // Owner, 8 December 2026: one 5-foot island was priced as 5 EA, $58,899.99.
  const { correctSizeAsCount } = await import("../app/lib/scopes/matching.ts");
  const q = (value: number, unit: string | null = null) => ({ measurementId: null, value, unit, factor: null, estimated: false });
  const island = doc([task({ id: "i", title: "Install a new 5-foot kitchen island.", costCode: "90-20-03", quantity: q(5) })]);
  assert.deepEqual(correctSizeAsCount(island).corrected, [{ taskId: "i", from: 5, to: 1 }]);
  assert.equal(island.tasks[0].quantity?.value, 1);
  assert.equal(island.tasks[0].quantity?.unit, "EA");
  const { p, by } = priced(island);
  void p;
  assert.ok(by("i").every((l) => l.quantity === 1), "one island is priced once");

  // No "a" or "one" in the title: the count is asked, never guessed.
  const vague = doc([task({ id: "v", title: "Kitchen island, 8 ft", costCode: "90-20-03", quantity: q(8, "EA") })]);
  assert.deepEqual(correctSizeAsCount(vague).corrected, [{ taskId: "v", from: 8, to: null }]);
  assert.equal(vague.tasks[0].quantity, null);

  // Left alone: a real count, a count that happens to equal a size, a person's quantity, a line sold by the foot.
  for (const t of [
    task({ id: "a", title: "Paint 5 interior doors", costCode: "09-91-05", quantity: q(5) }),
    task({ id: "b", title: "Install 5 islands, each 5 feet long", costCode: "90-20-03", quantity: q(5) }),
    task({ id: "c", title: "Install a new 5-foot kitchen island", costCode: "90-20-03", quantity: q(5), edited: ["quantity"] }),
    task({ id: "d", title: "Paint 400 ft of trim", costCode: "09-91-04", quantity: q(400, "LF") }),
    task({ id: "e", title: "Install a new 5-foot kitchen island", costCode: "90-20-03", quantity: q(1) }),
  ]) {
    const one = doc([t]);
    assert.equal(correctSizeAsCount(one).corrected.length, 0, t.title);
    assert.equal(one.tasks[0].quantity?.value, t.quantity?.value, t.title);
  }

  const fresh = doc([task({ id: "i", title: "Install a new 5-foot kitchen island.", costCode: "90-20-03", quantity: q(5) })]);
  assert.equal((await improveMatches(fresh, async () => [])).sized, 1);
  const { readFileSync } = await import("node:fs");
  assert.ok(readFileSync(new URL("../app/lib/scopes/ai.ts", import.meta.url), "utf8").includes("A size is not a count"));
});
