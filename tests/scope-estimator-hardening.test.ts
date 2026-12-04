/**
 * The scope estimator must never lose or invent a number on its way from a
 * walkthrough to a QuickBooks estimate (owner, 4 December 2026: "100% complete
 * and accurate"). Each case here is a defect found by reading the whole path.
 */
import assert from "node:assert/strict";
import test from "node:test";

import { sheetNotesText } from "../app/lib/scopes/ai.ts";
import { isAudioSource } from "../app/lib/scopes/engine.ts";
import { buildEstimatePayload, compareEstimate, qboAddress } from "../app/lib/scopes/estimate.ts";
import { cellText } from "../app/lib/scopes/files.ts";
import { applyAnswer, reconcileMeasurements } from "../app/lib/scopes/gaps.ts";
import { COMPANY_COSTS_MESSAGE, taskQuantity } from "../app/lib/scopes/pricing.ts";
import { sheetsSettled } from "../app/lib/scopes/sheets.ts";
import { emptyScope, type Measurement, type ScopeDoc, type ScopeTask } from "../app/lib/scopes/types.ts";

const m = (id: string, label: string, value: number | null, extra: Partial<Measurement> = {}): Measurement =>
  ({ id, label, value, unit: "SF", status: "stated", evidence: [], ...extra }) as Measurement;
const task = (id: string, title: string, extra: Partial<ScopeTask> = {}): ScopeTask =>
  ({ id, title, description: title, phase: "construction", division: "09", bucket: "approved", certainty: "confirmed", costCode: null, quantity: null, performer: "subcontractor", evidence: [], ...extra }) as ScopeTask;
const doc = (extra: Partial<ScopeDoc>): ScopeDoc => ({ ...emptyScope(), ...extra });

test("numbered rooms keep their own measurements", () => {
  const out = reconcileMeasurements(doc({
    measurements: [m("b1", "Bedroom 1 floor area", 120), m("b2", "Bedroom 2 floor area", 180)],
    tasks: [task("t1", "Carpet bedroom 1", { quantity: { measurementId: "b1" } }), task("t2", "Carpet bedroom 2", { quantity: { measurementId: "b2" } })],
  }));
  assert.deepEqual(out.measurements.map((x) => x.value), [120, 180]);
  assert.equal(out.tasks[1].quantity!.measurementId, "b2");
});

test("two equally firm values for the same words are never merged, and one fact said twice still is", () => {
  const two = reconcileMeasurements(doc({ measurements: [m("a", "Floor area", 120, { area: "Den" }), m("b", "Floor area", 180, { area: "Den" })] }));
  assert.deepEqual(two.measurements.map((x) => x.value), [120, 180]);
  const one = reconcileMeasurements(doc({
    measurements: [m("a", "Baseboard length", null, { unit: "LF" }), m("b", "Total linear footage of baseboards", 96, { unit: "LF" })],
    tasks: [task("t", "Install baseboard", { quantity: { measurementId: "a" } })],
  }));
  assert.equal(one.measurements.length, 1);
  assert.equal(one.measurements[0].value, 96);
  assert.equal(one.tasks[0].quantity!.measurementId, "b");
});

test("a quantity of zero or less is missing, never a $0 or negative line", () => {
  const d = doc({ measurements: [m("z", "Tile area", 0)] });
  assert.equal(taskQuantity(task("a", "Tile", { quantity: { value: 0, unit: "SF" } }), d, "SF").state, "missing");
  assert.equal(taskQuantity(task("b", "Tile", { quantity: { value: -4, unit: "SF" } }), d, "SF").state, "missing");
  assert.equal(taskQuantity(task("c", "Tile", { quantity: { measurementId: "z" } }), d, "SF").state, "missing");
  assert.equal(taskQuantity(task("e", "Tile", { quantity: { value: 12, unit: "SF" } }), d, "SF").state, "firm");
});

test("an answered question is protected from regeneration like a hand edit", () => {
  const d = doc({ tasks: [task("t", "Install baseboard", { quantity: { value: null, unit: "LF" } })] });
  const out = applyAnswer(d, "qty:t", { value: 32, unit: "LF" } as never);
  assert.equal(out.tasks[0].quantity!.value, 32);
  assert.ok(out.tasks[0].edited?.includes("quantity"));
});

test("spreadsheet cells read as their words, not [object Object]", () => {
  assert.equal(cellText({ richText: [{ text: "Demo " }, { text: "kitchen" }] }), "Demo kitchen");
  assert.equal(cellText({ text: "Spec sheet", hyperlink: "https://example.com" }), "Spec sheet");
  assert.equal(cellText({ formula: "A1*2", result: 48 }), "48");
  assert.equal(cellText({ formula: "A1", result: { richText: [{ text: "x" }] } }), "x");
  assert.equal(cellText(new Date("2026-12-04T00:00:00Z")), "2026-12-04");
  assert.equal(cellText(null), "");
  assert.equal(cellText(12.5), "12.5");
  assert.equal(cellText({ error: "#REF!" }), "");
});

test("audio or video uploaded as a file is transcribed, a plan is not", () => {
  assert.equal(isAudioSource({ kind: "document", file_name: "walkthrough.mp4", mime_type: "video/mp4" }), true);
  assert.equal(isAudioSource({ kind: "document", file_name: "memo.m4a", mime_type: "" }), true);
  assert.equal(isAudioSource({ kind: "recording", file_name: null, mime_type: null }), true);
  assert.equal(isAudioSource({ kind: "document", file_name: "plans.pdf", mime_type: "application/pdf" }), false);
  assert.equal(isAudioSource({ kind: "photo", file_name: "a.jpg", mime_type: "image/jpeg" }), false);
});

test("one page that will not read does not hold back the rest, and a cut-off page says so", () => {
  assert.equal(sheetsSettled({ total: 40, read: 40, failed: 0, complete: true }), true);
  assert.equal(sheetsSettled({ total: 40, read: 39, failed: 1, complete: false, unreadable: [] }), false, "a first failure is tried again");
  assert.equal(sheetsSettled({ total: 40, read: 39, failed: 1, complete: false, unreadable: [17] }), true);
  assert.equal(sheetsSettled({ total: 40, read: 30, failed: 1, complete: false, unreadable: [17] }), false, "pages not yet attempted still wait");
  assert.equal(sheetsSettled({ total: 2, read: 0, failed: 2, complete: false, unreadable: [1, 2] }), false, "nothing read is nothing to build from");
  assert.equal(sheetNotesText({ text: " Door schedule ", incomplete: false }), "Door schedule");
  assert.match(sheetNotesText({ text: "Door schedule", incomplete: true }), /NOT LEGIBLE: the notes for this page were cut off/);
});

test("QuickBooks gets the address as street, city, state and ZIP, and the job site on the estimate", () => {
  assert.deepEqual(qboAddress("2002 Primrose Dr, Nampa, ID 83686"), { Line1: "2002 Primrose Dr", City: "Nampa", CountrySubDivisionCode: "ID", PostalCode: "83686" });
  assert.deepEqual(qboAddress("410 W Main St #4, Boise, id 83702-1234, USA"), { Line1: "410 W Main St #4", City: "Boise", CountrySubDivisionCode: "ID", PostalCode: "83702-1234" });
  assert.deepEqual(qboAddress("123 Test St, Boise"), { Line1: "123 Test St, Boise" }, "an address not in that shape is kept whole");
  const payload = buildEstimatePayload({
    customerId: "42",
    pricing: { lines: [], totals: { basePrice: 0 } } as never,
    itemIds: {} as never,
    taxable: [],
    exclusions: [],
    privateNote: "n",
    billingAddress: null,
    projectAddress: "2002 Primrose Dr, Nampa, ID 83686",
  } as never);
  assert.equal((payload.ShipAddr as { City?: string }).City, "Nampa");
  assert.equal((payload.BillAddr as { PostalCode?: string }).PostalCode, "83686");
  assert.match(payload.CustomerMemo!.value, /Job site: 2002 Primrose Dr, Nampa, ID 83686/);
});

test("a rate QuickBooks stored with fewer decimals is not a change; a different amount is", () => {
  const line = (rate: number, amount: number) => ({ DetailType: "SalesItemLineDetail", Description: "Install baseboard", Amount: amount, SalesItemLineDetail: { Qty: 32, UnitPrice: rate } });
  const sent = { Line: [line(52.49 / 32, 52.49)] };
  assert.equal(compareEstimate(sent, { Line: [line(1.64031, 52.49)], TotalAmt: 52.49 }).changed, false);
  assert.equal(compareEstimate(sent, { Line: [line(1.7, 54.4)], TotalAmt: 54.4 }).changed, true);
});

test("the company cost blocker tells a person where to clear it", () => {
  assert.match(COMPANY_COSTS_MESSAGE, /^Company costs are not confirmed yet/);
  assert.match(COMPANY_COSTS_MESSAGE, /P5 estimator setup/);
  assert.doesNotMatch(COMPANY_COSTS_MESSAGE, /\u2014/);
});
