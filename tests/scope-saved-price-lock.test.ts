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

test("existing scopes keep their saved amount on the store, workspace and PDF unless an administrator reprices", { skip: !url && "TEST_DATABASE_URL not set" }, async () => {
  const db = await import("../app/lib/db.ts");
  const store = await import("../app/lib/scopes/store.ts");
  const engine = await import("../app/lib/scopes/engine.ts");
  const { loadWorkspace } = await import("../app/lib/scopes/workspace.ts");
  const { renderScopeEstimatePdf, usd } = await import("../app/lib/scopes/estimatePdf.ts");
  const { pdfTextLayers } = await import("../lib/p5/pdfText.ts");
  const { emptyScope, DEFAULT_SCOPE_SETTINGS } = await import("../app/lib/scopes/types.ts");
  const { baselinePricing } = await import("../lib/p5/pricingReleaseScope.ts");
  const { digestPricingSnapshot } = await import("../lib/p5/pricingRelease.ts");
  const { DEFAULT_FINANCE } = await import("../lib/p5/pricing.ts");

  const stamp = Date.now();
  const admin = await db.queryOne<{ id: string }>("INSERT INTO app_user (email, full_name, role) VALUES ($1, 'Lock Admin', 'administrator') RETURNING id::text AS id", [`lock-admin-${stamp}@example.invalid`]);
  const staff = await db.queryOne<{ id: string }>("INSERT INTO app_user (email, full_name, role) VALUES ($1, 'Lock Staff', 'manager') RETURNING id::text AS id", [`lock-staff-${stamp}@example.invalid`]);
  const uid = Number(admin!.id);
  const staffId = Number(staff!.id);
  await store.saveScopeSettings({ ...DEFAULT_SCOPE_SETTINGS }, uid);
  await db.query("INSERT INTO p5_estimator_policy(id,payload,updated_by) VALUES('current',$1::jsonb,'lock-admin') ON CONFLICT (id) DO UPDATE SET payload = EXCLUDED.payload", [JSON.stringify({ finance: { ...DEFAULT_FINANCE, interestRate: 0, companyTaxRate: 0, netCostSource: "Confirmed company budget." }, costBooks: [] })]);

  const savedRelease = `P5-BID-2026-12-06-${stamp}`;
  const laterRelease = `P5-TEST-LATER-LOCK-${stamp}`;
  const base = baselinePricing();
  const savedSnapshot = structuredClone(base.snapshot);
  const laterSnapshot = structuredClone(base.snapshot);
  laterSnapshot.lines = laterSnapshot.lines.map((row) => row[0] === "06-20-26" ? [row[0], row[1], row[2], row[3], row[4], row[5], row[6], row[7], row[8], row[9], row[10] * 2, row[11] * 2, row[12] * 2, row[13] * 2, row[14], row[15]] : row);
  const savedDigest = digestPricingSnapshot(savedSnapshot);
  const laterDigest = digestPricingSnapshot(laterSnapshot);
  await db.query("INSERT INTO p5_pricing_release (version, digest, schema_version, snapshot, source_workbook, source_revision, staged_by) VALUES ($1, $2, 1, $3::jsonb, 'test', 'test', $4)", [savedRelease, savedDigest, JSON.stringify(savedSnapshot), uid]);
  await db.query("INSERT INTO p5_pricing_release (version, digest, schema_version, snapshot, source_workbook, source_revision, staged_by) VALUES ($1, $2, 1, $3::jsonb, 'test', 'test', $4)", [laterRelease, laterDigest, JSON.stringify(laterSnapshot), uid]);

  const { registerPricingSource, forgetSitePricing } = await import("../lib/p5/pricingReleaseClient.ts");
  registerPricingSource(async (version) => {
    const row = version
      ? await db.queryOne<{ version: string; digest: string; snapshot: typeof savedSnapshot; generation: string }>(
        `SELECT r.version, r.digest, r.snapshot, a.generation::text
           FROM p5_pricing_release_activation a
           JOIN p5_pricing_release r ON (r.version, r.digest) = (a.version, a.digest)
          WHERE a.version = $1 AND a.action = 'publish'
          ORDER BY a.generation DESC LIMIT 1`, [version])
      : await db.queryOne<{ version: string; digest: string; snapshot: typeof savedSnapshot; generation: string }>(
        `SELECT r.version, r.digest, r.snapshot, a.generation::text
           FROM p5_pricing_release_activation a
           JOIN p5_pricing_release r ON (r.version, r.digest) = (a.version, a.digest)
          ORDER BY a.generation DESC LIMIT 1`);
    if (!row) return base;
    return { version: row.version, digest: row.digest, snapshot: row.snapshot, generation: Number(row.generation), source: "published" as const };
  });
  const activate = async (version: string, digest: string) => {
    const top = await db.queryOne<{ g: string }>("SELECT COALESCE(MAX(generation), 0)::text AS g FROM p5_pricing_release_activation");
    await db.query("INSERT INTO p5_pricing_release_activation (generation, version, digest, action, activated_by, reason, verification_reference) VALUES ($1, $2, $3, 'publish', $4, 'test activation', 'test')", [Number(top!.g) + 1, version, digest, uid]);
    forgetSitePricing();
  };
  await activate(savedRelease, savedDigest);

  const docFor = (length: number) => ({
    ...emptyScope(),
    summary: "Replace baseboard",
    measurements: [{ id: "base-len", label: "Baseboard length", value: length, unit: "LF", status: "confirmed" as const, evidence: [] }],
    tasks: [
      { id: "base", title: "Install baseboard", description: "Install new baseboard.", phase: "construction" as const, division: "06", bucket: "approved" as const, certainty: "confirmed" as const, costCode: "06-20-26", quantity: { measurementId: "base-len" }, performer: "subcontractor" as const, evidence: [] },
    ],
  });

  const newProject = async () => {
    const id = await store.createProject(uid, { title: "Lock test", client_last_name: "Testerson", project_address: "1 Test St", service: "remodel" });
    const project = (await store.getProject(id))!;
    await engine.commitDoc(project, docFor(30) as never, "generated", null, uid);
    return id;
  };
  const current = async (id: number) => store.currentVersion((await store.getProject(id))!);
  const amountOf = async (id: number) => (await current(id))!.pricing!.totals.basePrice;
  const pdfTotal = async (id: number) => {
    const ws = (await loadWorkspace(id, { scopesOnly: false, role: "administrator" }))!;
    const bytes = await renderScopeEstimatePdf({
      kind: "internal",
      project: { title: ws.project.title, clientName: "Testerson" },
      versionNo: ws.version?.versionNo ?? null,
      dateLabel: "December 29, 2026",
      doc: ws.doc,
      pricing: ws.pricing,
      lockNote: ws.priceLock.needsReprice ? ws.priceLock.message : null,
    });
    return { ws, text: (await pdfTextLayers(Buffer.from(bytes))).join("\n") };
  };

  const editId = await newProject();
  const restoreId = await newProject();
  const tierId = await newProject();
  const ageId = await newProject();
  const acceptId = await newProject();
  const explicitId = await newProject();
  const unchangedId = await newProject();
  const samePriceId = await newProject();
  const missingId = await newProject();
  const savedAmount = await amountOf(editId);
  assert.ok(savedAmount > 0, "the saved scope has a price");
  const firstRestoreVersion = (await current(restoreId))!.id;
  await engine.editScope(restoreId, [{ op: "summary", value: "Second version" }], uid);

  const sameBefore = await amountOf(samePriceId);
  await engine.reprice(samePriceId, uid, "Repriced at staff request", { explicit: true });
  assert.equal(await amountOf(samePriceId), sameBefore, "an explicit reprice on the same release keeps the same amount");
  const sameAudit = await db.queryOne<{ detail: { who: number; oldAmount: number; newAmount: number } }>(
    "SELECT detail FROM scope_event WHERE project_id = $1 AND kind = 'explicit-reprice' ORDER BY id DESC LIMIT 1",
    [samePriceId],
  );
  assert.equal(sameAudit!.detail.who, uid);
  assert.equal(sameAudit!.detail.oldAmount, sameBefore);
  assert.equal(sameAudit!.detail.newAmount, sameBefore);

  await activate(laterRelease, laterDigest);

  const unchanged = await pdfTotal(unchangedId);
  assert.equal(await amountOf(unchangedId), savedAmount, "a newer release leaves the saved amount");
  assert.equal(unchanged.ws.pricing.totals.basePrice, savedAmount, "workspace keeps the saved amount when only the release changed");
  assert.equal(unchanged.ws.priceLock.needsReprice, false, "a release-only change does not flag the saved price");
  assert.ok(unchanged.text.includes(usd(savedAmount)), "PDF keeps the saved amount when only the release changed");
  assert.equal(unchanged.text.includes("reprice it explicitly"), false, "PDF does not flag a release-only change");
  const estimateRoute = await import("node:fs").then((fs) => fs.readFileSync(new URL("../app/api/scopes/[id]/estimate/route.ts", import.meta.url), "utf8"));
  const pdfRoute = await import("node:fs").then((fs) => fs.readFileSync(new URL("../app/api/scopes/[id]/estimate/pdf/route.ts", import.meta.url), "utf8"));
  assert.match(estimateRoute, /case "create"[\s\S]*priceLock\?\.needsReprice/);
  assert.match(estimateRoute, /case "send"[\s\S]*priceLock\?\.needsReprice/);
  assert.match(pdfRoute, /kind === "client" && ws\.priceLock\?\.needsReprice/);
  assert.equal(unchanged.ws.priceLock.needsReprice, false, "client PDF, estimate create and estimate send stay open at the saved amount");

  await engine.editScope(editId, [{ op: "measurement", id: "base-len", value: 60 }], uid);
  assert.equal(await amountOf(editId), savedAmount, "edit keeps the saved amount");
  const edited = await pdfTotal(editId);
  assert.equal(edited.ws.pricing.totals.basePrice, savedAmount, "workspace shows the saved amount");
  assert.equal(edited.ws.priceLock.needsReprice, true, "workspace flags that the scope needs an explicit reprice");
  assert.ok(edited.text.includes(usd(savedAmount)), "PDF keeps the saved amount");
  assert.ok(edited.text.includes("reprice it explicitly"), "PDF flags that the scope needs an explicit reprice");
  assert.equal(edited.ws.priceLock.needsReprice, true, "client PDF, estimate create and estimate send are blocked after a scope edit");

  await engine.editScope(restoreId, [{ op: "restore-version", versionId: firstRestoreVersion }], uid);
  assert.equal(await amountOf(restoreId), savedAmount, "restore keeps the restored version's saved amount");
  assert.equal((await loadWorkspace(restoreId, { scopesOnly: false, role: "administrator" }))!.pricing.totals.basePrice, savedAmount);

  await store.updateProjectFields(tierId, { finish_tier: "luxury" });
  await engine.reprice(tierId, uid, "Service or finish tier changed");
  assert.equal(await amountOf(tierId), savedAmount, "tier change keeps the saved amount");
  assert.equal((await loadWorkspace(tierId, { scopesOnly: false, role: "administrator" }))!.priceLock.needsReprice, true, "a tier change flags the saved price");

  const ageKey = (await engine.compute((await store.getProject(ageId))!, (await current(ageId))!.doc)).questions.find((q) => q.key.startsWith("price-age:"))?.key ?? "price-age:test";
  await engine.answerQuestion({ projectId: ageId, key: ageKey, answer: { value: true }, defer: false, assetId: null, userId: uid });
  assert.equal(await amountOf(ageId), savedAmount, "price-age confirmation keeps the saved amount");

  const propose = async () => {
    const cur = (await current(acceptId))!;
    await store.setProjectState(acceptId, { pending_proposal: { changes: [{ id: "c1", kind: "update-list", field: "summary", label: "Summary", after: "Proposed summary" }], generated: cur.doc, createdAt: new Date().toISOString() } });
  };
  await propose();
  await engine.acceptProposal(acceptId, ["c1"], uid);
  assert.equal((await current(acceptId))!.doc.summary, "Proposed summary", "proposal was applied");
  assert.equal(await amountOf(acceptId), savedAmount, "accepting proposed changes keeps the saved amount");

  await assert.rejects(() => engine.reprice(explicitId, staffId, "Repriced at staff request", { explicit: true }), /administrator or owner/);
  assert.equal(await amountOf(explicitId), savedAmount, "a non-admin cannot move the saved amount");

  await engine.reprice(explicitId, uid, "Repriced at staff request", { explicit: true });
  const repricedAmount = await amountOf(explicitId);
  assert.notEqual(repricedAmount, savedAmount, "explicit reprice by an administrator prices the scope again");
  assert.ok(repricedAmount > savedAmount, "the later release prices higher");
  const audit = await db.queryOne<{ detail: { who: number; oldAmount: number; newAmount: number; oldRelease: { version?: string } | null; newRelease: { version?: string } | null } }>(
    "SELECT detail FROM scope_event WHERE project_id = $1 AND kind = 'explicit-reprice' ORDER BY id DESC LIMIT 1",
    [explicitId],
  );
  assert.equal(audit!.detail.who, uid);
  assert.equal(audit!.detail.oldAmount, savedAmount);
  assert.equal(audit!.detail.newAmount, repricedAmount);
  assert.equal(audit!.detail.oldRelease?.version, savedRelease);
  assert.equal(audit!.detail.newRelease?.version, laterRelease);

  await db.query("UPDATE scope_version SET pricing = NULL WHERE id = $1", [(await current(missingId))!.id]);
  await assert.rejects(() => engine.editScope(missingId, [{ op: "summary", value: "Missing price" }], uid), /no saved price/);
});

test("a legacy version with no recorded release is locked", async () => {
  const engine = await import("../app/lib/scopes/engine.ts");
  const { COST_BOOK_VERSION } = await import("../app/lib/scopes/costbook.ts");
  const legacy = { pricing: { lines: [], totals: { price: 1 }, policy: { costBookVersion: COST_BOOK_VERSION } } } as never;
  assert.equal(await engine.lockedPricing(legacy), (legacy as { pricing: unknown }).pricing);
});
