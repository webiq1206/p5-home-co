import test from "node:test";
import assert from "node:assert/strict";
import {
  rosterDigest,
  inOnboardingWindow,
} from "../app/lib/portal/onboarding.ts";

const example = Array.from({ length: 8 }, (_, i) => ({
  id: String(i),
  project: "Demo" + i,
  customer: "Job" + i,
  parent: "Family" + (i % 7),
  name: "Demo household " + (i % 7),
  email: "test" + (i % 7) + "@example.invalid",
  consistent: true,
  invoices: [[String(i), "Invoice" + i, true]] as [string, string, boolean][],
}));

test("onboarding locks the entire batch including both projects of a household", () => {
  const expected = rosterDigest(example);
  assert.ok(expected);
  for (const patch of [
    { project: "X" },
    { parent: "Y" },
    { customer: "Z" },
    { email: "diff@example.invalid" },
    { invoices: [["1", "10", false]] as [string, string, boolean][] },
  ]) {
    assert.notEqual(
      rosterDigest([{ ...example[0], ...patch }, ...example.slice(1)]),
      expected,
    );
  }
  assert.equal(rosterDigest(example.slice(1)), null);
  assert.equal(
    rosterDigest([{ ...example[0], consistent: false }, ...example.slice(1)]),
    null,
  );
  assert.equal(rosterDigest([...example.slice(0, -1), example[0]]), null);
});
test("the approved onboarding window expires", () => {
  assert.equal(inOnboardingWindow(Date.parse("2026-12-14T00:00:00Z")), false);
  assert.equal(inOnboardingWindow(Date.parse("2026-12-16T03:30:00Z")), true);
  assert.equal(inOnboardingWindow(Date.parse("2026-12-17T07:00:00Z")), false);
});
