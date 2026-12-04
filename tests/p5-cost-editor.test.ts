import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { COST_CATEGORIES, RISK_FACTORS } from "../lib/p5/pricing.ts";

// The cost editor is a client component and cannot import the pricing engine,
// so its lists are written out. They must stay the engine's own, in order.
const editor = readFileSync(new URL("../components/P5CostEditor.tsx", import.meta.url), "utf8");
const page = readFileSync(new URL("../app/admin/p5-estimators/page.tsx", import.meta.url), "utf8");
const keys = (name: string) => {
  const block = editor.slice(editor.indexOf(`export const ${name}`)).split("\n")[0];
  return [...block.matchAll(/\["([a-z-]+)","/g)].map(m => m[1]);
};

test("cost editor: every cost category and risk the engine knows has a name, and no other", () => {
  assert.deepEqual(keys("CATEGORY_WORDS"), [...COST_CATEGORIES]);
  assert.deepEqual(keys("RISK_WORDS"), [...RISK_FACTORS]);
});

test("cost editor: every evidence basis the engine accepts can be chosen", () => {
  const pricing = readFileSync(new URL("../lib/p5/pricing.ts", import.meta.url), "utf8");
  const basis = pricing.slice(pricing.indexOf("basis:"), pricing.indexOf("reference: string"));
  const accepted = [...basis.matchAll(/"([a-z-]+)"/g)].map(m => m[1]).sort();
  assert.deepEqual(keys("BASIS_WORDS").sort(), accepted);
});

test("cost editor: the estimate screen uses it, and the text box lives only inside it", () => {
  assert.match(page, /<P5CostEditor json=\{costInput\}/);
  assert.doesNotMatch(page, /id="p5-review-costs"/);
  assert.match(editor, /id="p5-review-costs"/);
  // A change to the costs clears the priced review, exactly as typing in the box did.
  assert.match(page, /P5CostEditor json=\{costInput\} onChange=\{value=>\{setCostInput\(value\);setReview\(null\);setConfirmed\(false\);\}\}/);
});

test("cost editor: a breakdown and its unit cost stay one figure, and a removed line leaves nothing pointing at it", () => {
  assert.match(editor, /unitCost:Number\(sumOf\(parts,keys\)\.toFixed\(6\)\)/);
  assert.match(editor, /manualAdjustments:adjustments\.filter\(a=>a\.costLineId!==id\)/);
  assert.match(editor, /costLineIds:\(a\.costLineIds\?\?\[\]\)\.filter\(\(x:string\)=>x!==id\)/);
  assert.doesNotMatch(editor, /style=\{\{/);
  assert.doesNotMatch(editor, /\u2014/);
});
