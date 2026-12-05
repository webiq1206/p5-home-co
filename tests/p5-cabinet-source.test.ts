/**
 * Cabinetry supplier rule (owner, 5 December 2026): ProCraft Cabinetry is the pricing source
 * for cabinetry product, and cabinetry still on a cost book rate is said so to the team.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { CABINET_SUPPLIER, cabinetSourceNote, cabinetryWithoutQuote, isCabinetryCode, isCabinetryLine, isCabinetryText } from "../lib/p5/cabinetSource.ts";
import { buildAdminSummary } from "../lib/p5/adminEstimate.ts";

test("cabinetry product codes: every kind the owner listed, and nothing beside it", () => {
  for (const code of ["12-31-01", "12-32-04", "12-33-01", "12-34-06", "12-34-07", "12-35-03", "12-38-02", "12-41-03", "12-42-01", "12-43-02", "12-44-06", "12-44-08", "12-45-01", "12-39-05", "PB-12-32-01", "12-32-01-M", "pb-12-32-01-l"]) {
    assert.equal(isCabinetryCode(code), true, code);
  }
  // Labor rates, countertops, refacing, painting, install labor, design, measurement, demolition, trim carpentry.
  for (const code of ["12-01-01", "12-01-05", "12-36-02", "12-39-01", "12-39-02", "12-39-06", "12-39-08", "12-39-09", "02-41-06", "06-20-04", "09-91-01", "", null, undefined, "kitchen"]) {
    assert.equal(isCabinetryCode(code), false, String(code));
  }
});

test("a line with no code is read by its words; work on or beside cabinets is not product", () => {
  for (const text of ["Base cabinets, installed", "Custom vanity cabinet", "Built-in bookshelves", "Finished end panels", "Fillers and toe kick", "Laundry cabinetry"]) {
    assert.equal(isCabinetryText(text), true, text);
  }
  for (const text of ["Remove and haul away the existing cabinets", "Professional spray painting of your cabinets", "Cabinet refacing", "Cabinet install labor only", "Quartz countertop", "Under-cabinet LED lighting", "Interior painting", ""]) {
    assert.equal(isCabinetryText(text), false, text);
  }
  // A usable code decides, whatever the words say.
  assert.equal(isCabinetryLine({ code: "12-39-02", text: "Cabinets" }), false);
  assert.equal(isCabinetryLine({ code: "12-32-01", text: "Remove" }), true);
});

test("the note: counted, internal, silent without cabinetry or once ProCraft priced it", () => {
  assert.equal(cabinetSourceNote([{ code: "09-91-01", text: "Paint" }]), null);
  const one = cabinetSourceNote([{ code: "12-32-01" }, { code: "09-91-01" }]);
  assert.match(one ?? "", /^Cabinetry \(1 line\) is priced from the cost book, not a ProCraft Cabinetry quote\./);
  assert.match(cabinetSourceNote([{ code: "12-32-01" }, { code: "12-41-03" }]) ?? "", /^Cabinetry \(2 lines\)/);
  for (const need of ["by SKU", "freight", "tax", "assembly", "delivery", "SKUs, quantities and costs", "another source"]) assert.ok(one?.includes(need), need);
  assert.ok(!one?.includes("—"), "no em dash");
  assert.equal(CABINET_SUPPLIER, "ProCraft Cabinetry");
  // A line already on a ProCraft quote is not flagged.
  assert.equal(cabinetSourceNote([{ code: "12-32-01", supplier: "ProCraft Cabinetry quote 1234" }]), null);
  assert.equal(cabinetryWithoutQuote([{ code: "12-32-01", supplier: "procraft" }, { code: "12-41-03" }]).length, 1);
});

test("document estimator: the team's summary carries the note and the customer's document does not", () => {
  const record = (description: string, category = "cabinets") => ({
    service: "kitchen-remodel", publishable: false, warnings: [], contact: { name: "Test Person" },
    lines: [{ id: "a", description, quantity: 12, unit: "LF", unitCost: 100, cost: 1200, category }, { id: "b", description: "Interior painting", quantity: 1, unit: "LS", unitCost: 500, cost: 500, category: "paint" }],
    customer: { range: null },
  });
  const brand = { id: "p5", name: "P5 Home Co", phone: "(208) 555-0100", email: "hello@example.invalid", site: "p5homeco.com" } as never;
  const withCabinets = buildAdminSummary({ id: "t1", record: record("Base cabinets, installed"), brand });
  assert.equal(withCabinets.checks.filter((c) => c.includes(CABINET_SUPPLIER)).length, 1);
  assert.match(withCabinets.checks.find((c) => c.includes(CABINET_SUPPLIER)) ?? "", /^Review: Cabinetry \(1 line\)/);
  assert.ok(!JSON.stringify(withCabinets.doc).includes("ProCraft"), "the customer document never names the supplier");
  const without = buildAdminSummary({ id: "t2", record: record("Drywall repair", "drywall"), brand });
  assert.equal(without.checks.some((c) => c.includes(CABINET_SUPPLIER)), false);
});
