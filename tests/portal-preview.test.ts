import test from "node:test";
import assert from "node:assert/strict";
import { PGlite } from "@electric-sql/pglite";
import { assignedProjects, previewAssignment } from "../app/lib/portal/assignments.ts";
import { clientPreview, resourceUrl } from "../app/lib/portal/navigation.ts";
import { isPrivatePath } from "../app/lib/privacy.ts";

const admin = {
  id: 7, email: "staff@example.invalid", fullName: "Test", role: "administrator", isActive: true,
} as const;

test("preview requires active administrator and unambiguous IDs", async () => {
  for (const user of [null, { ...admin, isActive: false }, { ...admin, role: "manager" as const }])
    assert.equal(await previewAssignment(user, "1", "11"), null);
  for (const id of ["", "0", "-2", "1.5", "0001", "1e1", "9".repeat(32), undefined, ["1"] as never]) {
    assert.equal(await previewAssignment(admin, id, "11"), null);
    assert.equal(await previewAssignment(admin, "1", id), null);
  }
});

test("preview is read-only and matches active client assignments across projects", async () => {
  const db = new PGlite();
  const { DATABASE_URL } = process.env;
  const old = globalThis.__p5Pool;
  process.env.DATABASE_URL = "postgres://synthetic.invalid/preview";
  globalThis.__p5Pool = {
    query(sql: string, params: unknown[]) {
      assert.match(sql, /^SELECT /);
      return db.query(sql, params);
    },
  } as never;
  try {
    await db.exec(`
      CREATE TABLE p5_project (id bigint PRIMARY KEY, name text);
      INSERT INTO p5_project VALUES (1,'Kitchen'),(2,'Bathroom'),(3,'Garage');
      CREATE TABLE portal_contact (id bigint PRIMARY KEY, project_id bigint, full_name text,
        email text, kind text, is_active boolean);
      INSERT INTO portal_contact VALUES
        (11,1,'Alex','A@example.invalid','client',true),
        (12,2,'Alex','a@example.invalid','client',true),
        (13,3,'Alex','a@example.invalid','client',false),
        (14,3,'Vendor','a@example.invalid','vendor',true),
        (15,1,'Jamie','j@example.invalid','client',true),
        (16,3,'Other','o@example.invalid','client',true);
    `);
    const preview = await previewAssignment(admin,"1","11");
    assert.deepEqual(preview, await assignedProjects("11","1","1"));
    assert.deepEqual(preview?.projects.map(p => [p.id,p.contact]), [["1","11"],["2","12"]]);
    assert.equal((await assignedProjects("11","1","2"))?.contact, 12);
    assert.equal(await assignedProjects("11","1","3"),null);
    assert.equal((await previewAssignment(admin,"1","15"))?.projects.length,1);
    for (const [p,c] of [["2","11"],["3","13"],["3","14"],["1","16"],["1","99"]])
      assert.equal(await previewAssignment(admin,p,c),null);
    await db.exec("UPDATE portal_contact SET is_active=false WHERE id=11");
    assert.equal(await previewAssignment(admin,"1","11"),null);
    assert.equal((await previewAssignment(admin,"2","12"))?.projects.length,1);
  } finally {
    globalThis.__p5Pool = old;
    if (DATABASE_URL === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = DATABASE_URL;
    await db.close();
  }
});

test("preview URLs are private and distinct from regular client downloads", () => {
  assert.equal(clientPreview(1,11),"/portal/preview?project=1&contact=11");
  assert.equal(isPrivatePath("/portal/preview"), true);
  for (const asset of ["invoice","file","record"] as const) {
    assert.equal(resourceUrl(asset,1), "/portal/client/" + asset + "?project=1");
    assert.equal(resourceUrl(asset,1,11), resourceUrl(asset,1) + "&previewContact=11");
  }
});
