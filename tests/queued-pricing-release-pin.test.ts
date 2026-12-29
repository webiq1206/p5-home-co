/**
 * Owner rule (Jared, 29 December 2026): a queued pricing job with no recorded
 * release is pinned to the release that was active when it was queued.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

const url = process.env.TEST_DATABASE_URL;
if (url) process.env.DATABASE_URL = url;

test("a queued pricing job with no recorded release is pinned to the release active when it was queued", { skip: !url && "TEST_DATABASE_URL not set" }, async () => {
  const db = await import("../app/lib/db.ts");
  const { releaseActiveWhenQueued, PricingReleasePinError } = await import("../lib/p5/backgroundJobs.ts");
  const { baselinePricing } = await import("../lib/p5/pricingReleaseScope.ts");
  const base = baselinePricing();
  const user = await db.queryOne<{ id: string }>("INSERT INTO app_user (email, full_name, role) VALUES ($1, 'Queue Admin', 'administrator') RETURNING id::text AS id", [`queue-admin-${Date.now()}@example.invalid`]);
  const uid = Number(user!.id);
  const stamp = Date.now();
  const oldVersion = `P5-TEST-OLD-${stamp}`;
  const newVersion = `P5-TEST-NEW-${stamp}`;
  const top = await db.queryOne<{ g: string }>("SELECT COALESCE(MAX(generation), 0)::text AS g FROM p5_pricing_release_activation");
  const g1 = Number(top!.g) + 1;
  const g2 = g1 + 1;
  await db.query("INSERT INTO p5_pricing_release (version, digest, schema_version, snapshot, source_workbook, source_revision, staged_by) VALUES ($1, $2, 1, $3::jsonb, 'test', 'test', $4)", [oldVersion, base.digest, JSON.stringify(base.snapshot), uid]);
  await db.query("INSERT INTO p5_pricing_release (version, digest, schema_version, snapshot, source_workbook, source_revision, staged_by) VALUES ($1, $2, 1, $3::jsonb, 'test', 'test', $4)", [newVersion, base.digest, JSON.stringify(base.snapshot), uid]);
  await db.query("INSERT INTO p5_pricing_release_activation (generation, version, digest, action, activated_by, reason, verification_reference, activated_at) VALUES ($1, $2, $3, 'publish', $4, 'test activation', 'test', '2026-12-01T00:00:00Z')", [g1, oldVersion, base.digest, uid]);
  await db.query("INSERT INTO p5_pricing_release_activation (generation, version, digest, action, activated_by, reason, verification_reference, activated_at) VALUES ($1, $2, $3, 'publish', $4, 'test activation', 'test', '2026-12-20T00:00:00Z')", [g2, newVersion, base.digest, uid]);

  assert.deepEqual(await releaseActiveWhenQueued("2026-12-10T00:00:00Z"), { version: oldVersion, digest: base.digest }, "queued before the new release: pinned to the older release and digest");
  assert.deepEqual(await releaseActiveWhenQueued("2026-12-21T00:00:00Z"), { version: newVersion, digest: base.digest }, "queued after the new release: pinned to it");
  assert.deepEqual(await releaseActiveWhenQueued("2026-11-01T00:00:00Z"), { version: base.version, digest: base.digest }, "queued before anything was published: compiled baseline");
  await assert.rejects(() => releaseActiveWhenQueued("not-a-date"), PricingReleasePinError);
});
