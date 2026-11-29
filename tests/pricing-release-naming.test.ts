import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { chooseReleaseVersion, DEFAULT_CHECK, defaultReason, releaseAudit, releaseDay } from "../app/lib/pricing-release/naming.ts";
import { validPricingVersion } from "../lib/p5/pricingRelease.ts";

const noon = new Date("2026-11-29T19:00:00Z");

test("a release is named for the Boise day it is published", () => {
  assert.equal(releaseDay(noon), "2026-11-29");
  // 05:30 UTC on the 30th is still the evening of the 29th in Boise.
  assert.equal(releaseDay(new Date("2026-11-30T05:30:00Z")), "2026-11-29");
  const chosen = chooseReleaseVersion("a".repeat(64), [], noon);
  assert.deepEqual(chosen, { version: "P5-BID-2026-11-29", reuse: false });
  assert.ok(validPricingVersion(chosen.version));
});

test("a second release on one day takes the next free name", () => {
  const known = [
    { version: "P5-BID-2026-11-29", digest: "b".repeat(64), approved: true },
    { version: "P5-BID-2026-11-29-2", digest: "c".repeat(64), approved: true },
  ];
  assert.equal(chooseReleaseVersion("a".repeat(64), known, noon).version, "P5-BID-2026-11-29-3");
});

test("a candidate saved earlier and never published keeps its name, so a retry makes no second copy", () => {
  const known = [{ version: "P5-BID-2026-11-20", digest: "a".repeat(64), approved: false }];
  assert.deepEqual(chooseReleaseVersion("a".repeat(64), known, noon), { version: "P5-BID-2026-11-20", reuse: true });
  // The same digest already approved is a version of its own; publishing it again needs a new name.
  const approved = [{ version: "P5-BID-2026-11-20", digest: "a".repeat(64), approved: true }];
  assert.equal(chooseReleaseVersion("a".repeat(64), approved, noon).reuse, false);
});

test("the audit note is written from the preview and always satisfies the store", () => {
  const counts = { rates: 0, rules: 0, wording: 1, lines: 1487 };
  const blank = releaseAudit(counts, "   ");
  assert.equal(blank.reason, "Published from the P5 Cost Book.");
  assert.equal(blank.verification, "Previewed 1487 catalog lines: 0 rate changes, 0 rule changes, 1 wording change.");
  assert.ok(blank.reason.length >= 8 && blank.verification.length >= 3 && blank.verification.length <= 500);
  assert.equal(releaseAudit(counts, "ok").reason, "Published from the P5 Cost Book. Note: ok");
  assert.equal(releaseAudit(counts, "Winter  rate\nupdate").reason, "Winter rate update");
  assert.ok(releaseAudit(counts, "x".repeat(5000)).reason.length <= 1000);
});

test("the pricing screen fills in the version name, reason and check, and requires none of them", () => {
  const screen = readFileSync(new URL("../app/admin/pricing/PricingReleases.tsx", import.meta.url), "utf8");
  assert.ok(!/\brequired\b|minLength|pattern=|window\.confirm/.test(screen));
  assert.ok(screen.includes("preview?.suggested?.version") && screen.includes("fields.reason") && screen.includes("fields.check"));
  assert.ok(screen.includes(defaultReason("publish")) && screen.includes(defaultReason("rollback")) && screen.includes(DEFAULT_CHECK));
  assert.ok(screen.includes('action: "release"') && screen.includes("Publish this pricing"));
  const route = readFileSync(new URL("../app/api/admin/pricing-release/route.ts", import.meta.url), "utf8");
  assert.ok(route.includes('action === "release"') && route.includes("chooseReleaseVersion") && route.includes("suggested:"));
  for (const file of ["../app/admin/pricing/PricingReleases.tsx", "../app/admin/AdminChrome.tsx", "../app/admin/admin.css"]) {
    assert.ok(!readFileSync(new URL(file, import.meta.url), "utf8").includes("—"), `${file} has an em dash`);
  }
});
