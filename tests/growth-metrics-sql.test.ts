/** Offline fixture. No connection to a hosted database or any client integration. */
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { growthRecords } from "../app/admin/growth/store.ts";
import { placementRedirect } from "../app/lib/growth/open.ts";
import { loadGrowthMetrics } from "../app/admin/growth/metrics.ts";

test("growth SQL scopes deals, deduplicates outcomes and separates a reply from a future task", async () => {
  const db = new PGlite();
  const oldUrl = process.env.DATABASE_URL;
  const oldPool = globalThis.__p5Pool;
  process.env.DATABASE_URL = "isolated-pglite-not-a-network-database";
  const query = (sql: string, params: unknown[] = []) => db.query(sql, params);
  globalThis.__p5Pool = { query } as unknown as NonNullable<typeof globalThis.__p5Pool>;
  try {
    for (const file of ["001_init.sql", "002_gmail.sql", "039_growth.sql"]) {
      await db.exec(await readFile(new URL("../migrations/" + file, import.meta.url), "utf8"));
    }
    await db.exec(`
      INSERT INTO app_user (email, full_name, role) VALUES ('rep@example.invalid','Rep','sales_rep');
      INSERT INTO contact (identity_key) VALUES ('offline-fixture');
      INSERT INTO deal (contact_id, name, brand, lead_source, stage, received_at, owner_user_id, utm)
      VALUES
        (1,'one','P5 Home Co','Organic Website','Estimate Sent','2025-01-02 07:05Z',1,
          '{"utm_medium":"print","utm_content":"m01"}'),
        (1,'two','P5 Home Co','Phone','Contacting','2025-01-02 06:55Z',NULL,NULL),
        (1,'three','P5 Home Co','Phone','Closed Lost','2025-01-02 09:00Z',NULL,NULL),
        (1,'test','P5 Home Co','Facebook Lead Ad','New Lead','2025-01-02 10:00Z',1,'{"meta_test_lead":"true"}'),
        (1,'qa','P5 Home Co','Other','New Lead','2025-01-02 11:00Z',1,NULL);
      UPDATE deal SET original_form = 'p5-estimator-synthetic-qa' WHERE name = 'qa';
      UPDATE deal SET first_attempt_at = received_at + interval '2 minutes',
                      sla_deadline = received_at + interval '5 minutes',
                      next_action_at = '2025-01-02 08:00Z',
                      snoozed_until = '2025-01-03 08:00Z'
      WHERE name = 'one';
      INSERT INTO activity (deal_id, kind, outcome, direction)
      VALUES (1,'note','Qualified',NULL), (1,'note','Appointment Held',NULL),
             (1,'note','Appointment Held',NULL), (1,'email',NULL,'inbound');
    `);
    const period = { start: "2025-01-02", end: "2025-01-02", dueDay: "2025-01-03" };
    const team = await loadGrowthMetrics({ownerId: null, ...period});
    assert.equal(team.open, 2);
    assert.equal(team.total.leads, 2, "Jan 1 local receipt and test leads excluded");
    assert.equal(team.total.lost, 1);
    assert.equal(team.needsReply, 1, "snoozing a follow-up does not dismiss a customer reply");
    assert.equal(team.dueOnDay, 1);
    assert.equal(team.dueInRange, 0);
    assert.equal(team.missingDate, 1);
    assert.equal(team.total.qualified, 1);
    assert.equal(team.total.held, 1);
    assert.equal(team.medianMinutes, 2);
    assert.equal(team.onTime, 1);
    const rep = await loadGrowthMetrics({ownerId: 1, ...period});
    assert.equal(rep.open, 1);
    assert.equal(rep.total.leads, 1);
    assert.equal(rep.sources[0].code, "m01");
    assert.equal(rep.sources[0].source, "USPS");
    assert.equal(rep.missingDate, 0);
    assert.equal(rep.activeProjects, null);
    assert.equal(rep.total.wonValue, null);

    // Selecting a historical week must never suppress the current monthly target.
    await db.query(`INSERT INTO deal (contact_id,name,brand,lead_source,stage,received_at)
        VALUES (1,'monthly','Boise Cabinet Co','Phone','Contacting',$1::timestamptz)`, [new Date().toISOString()]);
    await db.exec(`INSERT INTO activity (deal_id,kind,outcome)
        SELECT id,'note','Qualified' FROM deal WHERE name='monthly'`);
    const historic = await loadGrowthMetrics({ownerId:null, ...period});
    assert.equal(historic.total.leads, 2);
    assert.equal(historic.monthByBrand.find(row => row.brand === "Boise Cabinet Co")?.qualified, 1);
    await db.exec(`
      INSERT INTO growth_week(monday,item,progress,owner_name,updated_by)
      VALUES ('2024-12-30','agents',2,'Jared',1);
      INSERT INTO growth_placement(code,source,label,owner_name,active,review_on,updated_by)
      VALUES ('ys001','jobsite','Boise','Nick',true,'2025-01-06',1);
      INSERT INTO growth_effort(monday,channel,code,spend_cents,minutes,rate_cents,updated_by)
      VALUES ('2024-12-30','Jobsite','ys001',0,20,12500,1);
    `);
    const req = new Request('https://p5homeco.com/r/p5/ys001',{headers: {'user-agent':'Mobile Safari'}});
    const response=await placementRedirect(req,'ys001',async (sql,args)=>
      (await db.query<Record<string,unknown>>(sql,[...args])).rows);
    assert.match(response.headers.get("location")??"",/utm_content=ys001/);
    const count=await db.query<{opens:number}>("SELECT opens FROM growth_open WHERE code='ys001'");
    assert.equal(count.rows[0].opens,1);
    const saved = await growthRecords("2024-12-30");
    assert.equal(saved.week[0].progress,2);
    assert.equal(saved.placements[0].code,"ys001");
    assert.equal(saved.efforts[0].spend_cents,0);
    assert.equal((await growthRecords("2025-01-06")).week.length,0);
  } finally {
    globalThis.__p5Pool = oldPool;
    if (oldUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = oldUrl;
    await db.close();
  }
});
