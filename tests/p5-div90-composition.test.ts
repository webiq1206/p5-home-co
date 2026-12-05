/**
 * Division 90 assemblies follow their cabinet rows. The quantities and the
 * non-cabinet bases are the v3.2.1 derivation. A release whose literal is more
 * than 1% away is refused until compiler use is switched on.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { PRICE_BOOK, type PriceBookRow } from "../lib/p5/priceBookData.ts";
import {
  DIV90_COMPOSITION, DIV90_OWNER_REVIEW, compileDivision90, composeDivision90, division90Assembly, division90Issues,
} from "../lib/p5/pricing/div90Composition.ts";

const copy = (): PriceBookRow[] => PRICE_BOOK.map(line => line.slice() as PriceBookRow);

test("the derivation seeds the kitchen assembly and leaves the undetermined assemblies out", () => {
  const kitchen = division90Assembly("90-20-01")!;
  assert.equal(kitchen.nonCabinet[0], 19108.08);
  assert.deepEqual(kitchen.parts.map(item => [item.code, item.qty[0]]), [
    ["12-32-01", 20], ["12-32-02", 16], ["12-32-04", 1], ["12-34-04", 16], ["12-34-07", 1], ["12-38-02", 1],
  ]);
  assert.equal(DIV90_COMPOSITION.length, 24);
  assert.equal(division90Assembly("90-30-11"), undefined);
  assert.match(DIV90_OWNER_REVIEW["90-30-11"], /owner review/);
});

test("changing a 12-32-01 rate changes the kitchen assembly by that quantity", () => {
  const lines = copy();
  const by = () => new Map(lines.map(line => [line[0], line]));
  const assembly = division90Assembly("90-20-01")!;
  const before = composeDivision90(assembly, by())!;
  lines.find(line => line[0] === "12-32-01")![10] += 10;
  const after = composeDivision90(assembly, by())!;
  assert.equal(after[0] - before[0], 200);
  assert.equal(after[1], before[1]);
  const compiled = compileDivision90(lines).find(line => line[0] === "90-20-01")!;
  assert.equal(compiled[10], after[0]);
  assert.equal(compiled[11], before[1]);
});

test("a Division 90 literal more than 1% from its composition cannot be published", () => {
  assert.equal(division90Issues(PRICE_BOOK).length, 0, "the book in this build still matches its composition");
  const lines = copy();
  const row = lines.find(line => line[0] === "90-20-01")!;
  row[10] = Math.round(row[10] * 1.02 * 100) / 100;
  const issues = division90Issues(lines);
  assert.ok(issues.some(issue => issue.startsWith("90-20-01 Essential") && /more than 1%/.test(issue)), issues.join("\n"));
  const near = copy();
  const close = near.find(line => line[0] === "90-20-01")!;
  close[10] = Math.round(close[10] * 1.005 * 100) / 100;
  assert.equal(division90Issues(near).some(issue => issue.startsWith("90-20-01")), false);
});
