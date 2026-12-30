import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { cardSchedule } from "../app/admin/finance/cash-forecast/card-schedule.ts";
import { defaults, plan, sum } from "../app/admin/finance/cash-forecast/model.ts";
import { readSources } from "../app/admin/finance/cash-forecast/sources.ts";

const today = "2027-03-01";
const first = { id: "11", name: "Example Visa", balance: 10000, card: true };
const second = { id: "12", name: "Example Amex", balance: 8005, card: true };
const bank = { id: "13", name: "Checking", balance: 80000, card: false };
const cards = [first, second, bank];
const payment = { id: "debt:1", label: "Vendor", reference: "12", date: "2027-03-04", amount: 3000 };

test("a named hold reserves each unpaid card once with no assumed due date", () => {
    const { moves } = cardSchedule(today, 18005, cards, []);
    assert.deepEqual(moves.map(m => [m.id, m.amount]), [["cards:11", -10000], ["cards:12", -8005]]);
    assert.ok(moves.every((m, i) => m.label.startsWith(cards[i].name) && m.source === "Reserve hold" &&
        m.needsDate && m.date === today && m.estimated && m.repeat === "Once"));
});

test("a linked payment consumes only its own card's balance, including partial payments", () => {
    const { moves, issues } = cardSchedule(today, 18005, cards, [payment]);
    assert.deepEqual(issues, []);
    assert.equal(sum(moves), -18005);
    assert.deepEqual(moves.map(m => [m.id, m.amount]), [["cards:11", -10000], ["debt:1", -3000], ["cards:12", -5005]]);
    const planned = moves[1];
    assert.ok(planned.label.startsWith(second.name) && planned.date === payment.date && planned.estimated);
    const capped = cardSchedule(today, 18005, cards, [{ ...payment, amount: 12000 }]);
    assert.equal(capped.moves.find(m => m.id === payment.id)?.amount, -8005);
    assert.equal(capped.moves.find(m => m.id === "cards:11")?.amount, -10000);
    assert.ok(capped.issues.length);
    assert.equal(sum(capped.moves), -18005);
});

test("missing links, invalid dates and competing instruments cannot create extra payments", () => {
    for (const rows of [
        [{ ...payment, reference: null }], [{ ...payment, reference: bank.id }],
        [{ ...payment, reference: "missing" }], [{ ...payment, date: null }],
        [{ ...payment, date: "2027-02-29" }], [{ ...payment, date: "2027-02-26" }],
        [{ ...payment, amount: null }], [{ ...payment, amount: -10 }],
        [payment, { ...payment, id: "debt:2" }], [payment, { ...payment, reference: first.id }],
    ]) {
        const { moves, issues } = cardSchedule(today, 18005, cards, rows);
        assert.ok(issues.length);
        assert.ok(moves.every(m => m.source === "Reserve hold" && m.needsDate));
        assert.equal(sum(moves), -18005);
    }
});

test("unreconciled cards retain exactly one provisional total, never a fabricated allocation", () => {
    for (const accounts of [
        [], [first], [first, { ...second, balance: null }], [first, { ...second, id: first.id }],
    ]) {
        const { moves, issues } = cardSchedule(today, 18005, accounts, [payment]);
        assert.ok(issues.length);
        assert.deepEqual(moves.map(m => [m.id, m.amount, m.needsDate]), [["cards", -18005, true]]);
    }
});

test("an issuer credit cannot reduce another card's payment, even when the net is negative", () => {
    for (const credit of [-200, -8005, -9000]) {
        const result = cardSchedule(today, credit + 8005, [{ ...first, balance: credit }, second], [payment]);
        assert.equal(result.owed, 8005);
        assert.equal(sum(result.moves), -8005);
        assert.deepEqual(result.moves.map(m => [m.id, m.amount]), [["debt:1", -3000], ["cards:12", -5005]]);
        assert.deepEqual(result.issues, []);
    }
});

test("imperfect source details flag review without understating a known positive debt", () => {
    const mismatch = cardSchedule(today, 100, cards, [payment]);
    assert.ok(mismatch.issues.length);
    assert.equal(mismatch.owed, 18005);
    const missing = cardSchedule(today, 8000, [{ ...first, balance: -5, fromReport: false }, second], []);
    assert.ok(missing.issues.some(issue => issue.includes("balance sheet")));
    assert.equal(missing.owed, 8010);
    assert.equal(missing.moves.find(m => m.id === "cards:12")?.amount, -8005);
});

test("subaccount totals never repeat a payment and separately posted parent amounts survive", () => {
    const child = { ...second, parent: first.id };
    const parent = { ...first, balance: second.balance, fromReport: false, rollup: second.balance };
    const suspect = cardSchedule(today, 16010, [parent, child], [payment]);
    assert.equal(suspect.owed, 8005);
    assert.equal(suspect.moves.some(m => m.id === "cards:11"), false);
    assert.ok(suspect.issues.some(issue => issue.includes("subaccounts")));
    const separate = cardSchedule(today, 16010, [{ ...parent, rollup: 16010, fromReport: true }, child], [payment]);
    assert.equal(separate.owed, 16010);
    assert.deepEqual(separate.issues, []);
    const missing = cardSchedule(today, 8005, [child], []);
    assert.ok(missing.issues.length);
    assert.equal(missing.owed, 8005);
});

test("a possible parent payment holds the subaccount once for review, even with a matching registry payment", () => {
    const parent = { ...first, balance: -10000, rollup: 0, fromReport: true };
    const child = { ...second, parent: first.id, balance: 10000, fromReport: true };
    for (const rows of [[], [{ ...payment, amount: 10000 }]]) {
        const result = cardSchedule(today, 0, [parent, child], rows);
        assert.ok(result.issues.some(issue => issue.includes("parent statement")));
        assert.equal(result.owed, 10000);
        assert.deepEqual(result.moves.map(m => [m.id, m.amount, m.source, m.needsDate]),
            [["cards:12", -10000, "Reserve hold", true]]);
    }
});

test("a linked partial payment does not suppress a separate issuer's planned payment", () => {
    const parent = { ...first, balance: -2000, rollup: 8000, fromReport: true };
    const child = { ...second, parent: first.id, balance: 10000, fromReport: true };
    const other = { id: "21", name: "Other issuer", balance: 3000, card: true };
    const rows = [payment, { ...payment, id:"debt:2", reference:other.id }];
    const result = cardSchedule(today, 11000, [child, other, parent], rows);
    assert.ok(result.issues.some(issue => issue.includes("parent statement")));
    assert.deepEqual(result.moves.map(m => [m.id, m.amount, m.source]),
        [["cards:12", -10000, "Reserve hold"], ["debt:2", -3000, "Registry"]]);
    assert.equal(result.owed, 13000);
});

test("posted payoffs and credit balances cannot create another cash outflow", () => {
    for (const balance of [0, -25]) {
        const { moves, issues } = cardSchedule(today, balance, [{ ...second, balance }], [payment]);
        assert.deepEqual(moves, []);
        assert.ok(issues.length);
    }
});

test("the isolated QuickBooks mirror and debt registry create a single payoff per card across the forecast", async () => {
    const db = new PGlite();
    const url = process.env.DATABASE_URL;
    const old = globalThis.__p5Pool;
    try {
        process.env.DATABASE_URL = "postgres://isolated";
        const pool = { query: (sql: string, args?: unknown[]) => db.query(sql, args) };
        globalThis.__p5Pool = pool as unknown as typeof old;
        for (const f of ["001_init", "003_finance","040_qbo_receipts", "005_webhooks", "006_lender_draws", "008_qbo_writes", "009_assets_subcontracts", "034_finance_dashboard"])
            await db.exec(readFileSync(new URL("../migrations/" + f + ".sql", import.meta.url), "utf8"));
        await db.exec(`
          SET TIME ZONE 'America/Boise';
          INSERT INTO qbo_account(qbo_id,name,account_type,current_balance,raw) VALUES
            ('11','Example Visa','Credit Card',100,'{}'), ('12','Example Amex','Credit Card',80.05,'{}'),
            ('13','Checking','Bank',800,'{}');
          INSERT INTO debt_instrument(lender,kind,current_balance,scheduled_payment,payment_cadence,next_payment_on,qbo_account_id)
            VALUES ('Issuer','card',80.05,30,'Monthly',current_date+5,'12');
        `);
        const d = await readSources();
        assert.equal(d.cards, 18005);
        const f = plan(d, defaults(), "Expected");
        const events = f.events.filter(m => m.kind === "Card payment");
        assert.equal(events.length, 3);
        assert.equal(sum(events), -18005);
        assert.deepEqual(events.filter(m => m.source === "Registry").map(m => m.amount), [-3000]);
        assert.equal(events.find(m => m.id === "cards:12")?.amount, -5005);
        await db.exec("UPDATE qbo_account SET current_balance=0 WHERE qbo_id='12'");
        const refreshed = await readSources();
        const after = plan(refreshed, defaults(), "Expected").events.filter(m => m.kind === "Card payment");
        assert.deepEqual(after.map(m => [m.id, m.amount]), [["cards:11", -10000]]);
        await db.exec(`
          INSERT INTO qbo_connection (realm_id,access_cipher,refresh_cipher,access_expires_at,refresh_expires_at)
            VALUES ('test','fixture','fixture',now(),now()+interval '1 day');
          INSERT INTO qbo_account(qbo_id,name,account_type,current_balance,raw) VALUES
            ('14','Business cards','Credit Card',100,'{"CurrentBalanceWithSubAccounts":100}');
          UPDATE qbo_account SET raw='{"SubAccount":true,"ParentRef":{"value":"14"}}' WHERE qbo_id='11';
        `);
        const provisional = await readSources();
        assert.equal(provisional.cards, 10000);
        assert.ok(provisional.integrityChecks?.some(issue => issue.includes("subaccounts")));
        const raw = { Rows: { Row: [
            { Header: { ColData: [{ id: "14" }, { value: "0.00" }] },
                Rows: { Row: [{ ColData: [{ id:"11" }, { value:"100.00" }] }] },
                Summary: { ColData: [{ id:"14" }, { value:"100.00" }] } },
            { ColData: [{ id:"12" }, { value:"-20.01" }] },
        ] } };
        await db.query("INSERT INTO qbo_report(report_key,period_end,raw) VALUES ('cash-balance',$1,$2::jsonb)", [d.today, JSON.stringify(raw)]);
        const reconciled = await readSources();
        assert.equal(reconciled.cards, 10000);
        assert.equal(reconciled.reconciliation?.find(a => a.id === "12")?.balance, -2001);
        const final = plan(reconciled, defaults(), "Expected").events.filter(m => m.kind === "Card payment");
        assert.deepEqual(final.map(m => [m.id, m.amount]), [["cards:11", -10000]]);
    } finally {
        globalThis.__p5Pool = old;
        if (url === undefined) delete process.env.DATABASE_URL;
        else process.env.DATABASE_URL = url;
        await db.close();
    }
});
