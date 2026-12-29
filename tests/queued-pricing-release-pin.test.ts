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
  const { releaseActiveWhenQueued } = await import("../lib/p5/backgroundJobs.ts");
  const { baselinePricing } = await import("../lib/p5/pricingReleaseScope.ts");
  const base = baselinePricing();
  const user = await db.queryOne<{ id: string }>("INSERT INTO app_user (email, full_name, role) VALUES ('queue-admin@example.invalid', 'Queue Admin', 'administrator') RETURNING id::text AS id");
  const uid = Number(user!.id);
  await db.query("INSERT INTO p5_pricing_release (version, digest, schema_version, snapshot, source_workbook, source_revision, staged_by) VALUES ('P5-TEST-OLD', $1, 1, $2::jsonb, 'test', 'test', $3)", [base.digest, JSON.stringify(base.snapshot), uid]);
  await db.query("INSERT INTO p5_pricing_release (version, digest, schema_version, snapshot, source_workbook, source_revision, staged_by) VALUES ('P5-TEST-NEW', $1, 1, $2::jsonb, 'test', 'test', $3)", [base.digest, JSON.stringify(base.snapshot), uid]);
  await db.query("INSERT INTO p5_pricing_release_activation (generation, version, digest, action, activated_by, reason, verification_reference, activated_at) VALUES (101, 'P5-TEST-OLD', $1, 'publish', $2, 'test activation', 'test', '2026-12-01T00:00:00Z')", [base.digest, uid]);
  await db.query("INSERT INTO p5_pricing_release_activation (generation, version, digest, action, activated_by, reason, verification_reference, activated_at) VALUES (102, 'P5-TEST-NEW', $1, 'publish', $2, 'test activation', 'test', '2026-12-20T00:00:00Z')", [base.digest, uid]);

  assert.equal(await releaseActiveWhenQueued("2026-12-10T00:00:00Z"), "P5-TEST-OLD", "queued before the new release: pinned to the older release");
  assert.equal(await releaseActiveWhenQueued("2026-12-21T00:00:00Z"), "P5-TEST-NEW", "queued after the new release: pinned to it");
  assert.equal(await releaseActiveWhenQueued("2026-11-01T00:00:00Z"), base.version, "queued before anything was published: compiled baseline");
});
