/**
 * Owner rule (Jared, 29 December 2026): pricing changes must never alter an
 * existing project. Existing scopes keep their saved price and release when
 * staff edit, restore, change service or tier, confirm price age, or accept
 * proposed changes. Only an explicit staff reprice prices a saved scope again.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

const url = process.env.TEST_DATABASE_URL;
if (url) process.env.DATABASE_URL = url;

test("existing scopes keep their saved price unless staff explicitly reprice", { skip: !url && "TEST_DATABASE_URL not set" }, async () => {
  const db = await import("../app/lib/db.ts");
  const store = await import("../app/lib/scopes/store.ts");
  const engine = await import("../app/lib/scopes/engine.ts");
  const { emptyScope, DEFAULT_SCOPE_SETTINGS } = await import("../app/lib/scopes/types.ts");
  const { baselinePricing } = await import("../lib/p5/pricingReleaseScope.ts");

  const user = await db.queryOne<{ id: string }>("INSERT INTO app_user (email, full_name, role) VALUES ('lock-admin@example.invalid', 'Lock Admin', 'administrator') RETURNING id::text AS id");
  const uid = Number(user!.id);
  await store.saveScopeSettings({ ...DEFAULT_SCOPE_SETTINGS }, uid);

  // A release published after the scope was saved, with a different digest.
  const base = baselinePricing();
  const later = structuredClone(base.snapshot) as typeof base.snapshot;
  const { digestPricingSnapshot } = await import("../lib/p5/pricingRelease.ts");
  later.lines = later.lines.map((row, i) => (i === 0 ? row : row));
  const digest = digestPricingSnapshot(later);
  await db.query("INSERT INTO p5_pricing_release (version, digest, schema_version, snapshot, source_workbook, source_revision, staged_by) VALUES ($1, $2, 1, $3::jsonb, 'test', 'test', $4) ON CONFLICT DO NOTHING", ["P5-TEST-LATER", digest, JSON.stringify(later), uid]);

  const activateLater = async () => {
    const top = await db.queryOne<{ g: string }>("SELECT COALESCE(MAX(generation), 0)::text AS g FROM p5_pricing_release_activation");
    await db.query("INSERT INTO p5_pricing_release_activation (generation, version, digest, action, activated_by, reason, verification_reference) VALUES ($1, 'P5-TEST-LATER', $2, 'publish', $3, 'test activation', 'test')", [Number(top!.g) + 1, digest, uid]);
    const { forgetActiveRelease } = await import("../app/lib/pricing-release/runtime.ts");
    forgetActiveRelease();
  };

  const doc = {
    ...emptyScope(),
    summary: "Replace baseboard",
    measurements: [{ id: "base-len", label: "Baseboard length", value: 30, unit: "LF", status: "confirmed" as const, evidence: [] }],
    tasks: [
      { id: "base", title: "Install baseboard", description: "Install new baseboard.", phase: "construction" as const, division: "06", bucket: "approved" as const, certainty: "confirmed" as const, costCode: "06-20-26", quantity: { measurementId: "base-len" }, performer: "subcontractor" as const, evidence: [] },
    ],
  };

  const newProject = async () => {
    const id = await store.createProject(uid, { title: "Lock test", client_last_name: "Testerson", project_address: "1 Test St", service: "remodel" });
    const project = (await store.getProject(id))!;
    await engine.commitDoc(project, doc as never, "generated", null, uid);
    return id;
  };
  const current = async (id: number) => store.currentVersion((await store.getProject(id))!);
  const markSql = "UPDATE scope_version SET pricing = jsonb_set(pricing, '{totals,savedPriceLockMarker}', to_jsonb('kept'::text)) WHERE id = $1";
  const mark = async (id: number) => { await db.query(markSql, [(await current(id))!.id]); };
  const marked = async (id: number) => ((await current(id))!.pricing as { totals?: { savedPriceLockMarker?: string } }).totals?.savedPriceLockMarker;

  // Save scopes before the later release is active.
  const editId = await newProject();
  const restoreId = await newProject();
  const tierId = await newProject();
  const ageId = await newProject();
  const explicitId = await newProject();
  const firstRestoreVersion = (await current(restoreId))!.id;
  await engine.editScope(restoreId, [{ op: "summary", value: "Second version" }], uid);
  await db.query(markSql, [firstRestoreVersion]);
  for (const id of [editId, tierId, ageId, explicitId]) await mark(id);

  await activateLater();

  // Staff edit keeps the saved price and release.
  await engine.editScope(editId, [{ op: "summary", value: "Edited summary" }], uid);
  assert.equal(await marked(editId), "kept", "edit keeps the saved price");

  // Restore keeps the restored version's saved price.
  await engine.editScope(restoreId, [{ op: "restore-version", versionId: firstRestoreVersion }], uid);
  assert.equal(await marked(restoreId), "kept", "restore keeps the restored version's saved price");

  // Service or finish tier change goes through reprice, which respects the lock by default.
  await store.updateProjectFields(tierId, { finish_tier: "luxury" });
  await engine.reprice(tierId, uid, "Service or finish tier changed");
  assert.equal(await marked(tierId), "kept", "tier change keeps the saved price");

  // Price-age confirmation records the answer and does not reprice.
  const ageKey = (await engine.compute((await store.getProject(ageId))!, (await current(ageId))!.doc)).questions.find((q) => q.key.startsWith("price-age:"))?.key ?? "price-age:test";
  await engine.answerQuestion({ projectId: ageId, key: ageKey, answer: { value: true }, defer: false, assetId: null, userId: uid });
  assert.equal(await marked(ageId), "kept", "price-age confirmation keeps the saved price");

  // Accepting proposed changes keeps the saved price unless repriced explicitly.
  const acceptId = await newProject();
  await mark(acceptId);
  const propose = async () => {
    const cur = (await current(acceptId))!;
    await store.setProjectState(acceptId, { pending_proposal: { changes: [{ id: "c1", kind: "update-list", field: "summary", label: "Summary", after: "Proposed summary" }], generated: cur.doc, createdAt: new Date().toISOString() } });
  };
  await propose();
  await engine.acceptProposal(acceptId, ["c1"], uid);
  assert.equal((await current(acceptId))!.doc.summary, "Proposed summary", "proposal was applied");
  assert.equal(await marked(acceptId), "kept", "accepting proposed changes keeps the saved price");
  await propose();
  await engine.acceptProposal(acceptId, ["c1"], uid, { reprice: true });
  assert.equal(await marked(acceptId), undefined, "explicit reprice on accept prices the scope again");

  // Explicit staff reprice prices the saved scope again on the release in force.
  await engine.reprice(explicitId, uid, "Repriced at staff request", { explicit: true });
  assert.equal(await marked(explicitId), undefined, "explicit reprice prices the scope again");

  // Explicit reprice through an edit.
  await engine.editScope(editId, [{ op: "summary", value: "Edited and repriced" }], uid, { reprice: true });
  assert.equal(await marked(editId), undefined, "explicit reprice on edit prices the scope again");
});

test("a legacy version with no recorded release is locked", async () => {
  const engine = await import("../app/lib/scopes/engine.ts");
  const { COST_BOOK_VERSION } = await import("../app/lib/scopes/costbook.ts");
  const legacy = { pricing: { lines: [], totals: { price: 1 }, policy: { costBookVersion: COST_BOOK_VERSION } } } as never;
  assert.equal(await engine.lockedPricing(legacy), (legacy as { pricing: unknown }).pricing);
});
