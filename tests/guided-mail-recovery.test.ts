import test from "node:test";
import assert from "node:assert/strict";
import { isolatedDatabase } from "./fixtures/p5-pglite.ts";
import { deliverCustomerOnce, recoverCustomerMail } from "../app/lib/estimator/mailRecovery.ts";
import { checkRow, cases } from "../scripts/guided-mail-check.ts";

test("customer-only email failures retry without repeating a completed send or any other delivery", async () => {
  const db = await isolatedDatabase();
  const before = globalThis.__p5Pool;
  const original = process.env.DATABASE_URL;
  try {
    process.env.DATABASE_URL = "postgresql://example.invalid/local-test";
    globalThis.__p5Pool = db as unknown as typeof globalThis.__p5Pool;
    await db.exec(`CREATE TABLE guided_estimate (id int PRIMARY KEY, brand text DEFAULT 'p5',
      token text DEFAULT 'sample', email text DEFAULT 'test@example.invalid',
      first_name text DEFAULT 'Internal', last_name text DEFAULT 'Test', price_withheld boolean DEFAULT false,
      customer_view jsonb, delivery jsonb, updated_at timestamptz DEFAULT now(),
      created_at timestamptz DEFAULT now() - interval '30 minutes')`);
    const ok = { ok: true };
    const team = { scope: ok, lead: ok, teamEmail: ok };
    const failed = { ok: false, at: "2026-01-01T00:00:00Z" };
    const view = checkRow(cases[0]).customer_view;
    for (const [n, flags] of [{ customerEmail: failed }, {}, { customerEmail: ok }, { qboSend: ok },
      { customerEmail: { ...failed, attempts: 5 } }].entries()) {
      await db.query("INSERT INTO guided_estimate(id,customer_view,delivery) VALUES ($1,$2,$3)",
        [n + 1, JSON.stringify(view), JSON.stringify({ ...team, ...flags })]);
    }
    let calls = 0;
    const transport = { name: "fixture", async send() { calls++; return { ok: true as const }; } };
    const race = await Promise.all([deliverCustomerOnce(1, transport), deliverCustomerOnce(1, transport)]);
    assert.equal(race.filter(Boolean).length, 1);
    assert.deepEqual(await recoverCustomerMail({ name: "down", async send() { return { ok: false, error: "offline" }; } }),
      { sent: 0, failed: 1 });
    assert.deepEqual(await recoverCustomerMail(transport), { sent: 0, failed: 0 });
    await db.exec(`UPDATE guided_estimate SET delivery = jsonb_set(delivery,'{customerEmail,at}',
      to_jsonb(now() - interval '11 minutes')) WHERE id=2`);
    assert.deepEqual(await recoverCustomerMail(transport), { sent: 1, failed: 0 });
    assert.deepEqual(await recoverCustomerMail(transport), { sent: 0, failed: 0 });
    assert.equal(calls, 2);
  } finally {
    globalThis.__p5Pool = before;
    if (original === undefined) delete process.env.DATABASE_URL; else process.env.DATABASE_URL = original;
    await db.close();
  }
});
