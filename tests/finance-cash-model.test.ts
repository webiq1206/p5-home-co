import { test } from "node:test";
import assert from "node:assert/strict";
import { balanceByAccount } from "../app/lib/finance/qbo/balance.ts";
import { schema } from "../app/admin/finance/cash-forecast/store.ts";
import { blank, defaults, month, monthsUntil, periods, plan, recurring, spread, sum, views, type Snapshot, type Move, type Entry } from "../app/admin/finance/cash-forecast/model.ts";
const snapshot: Snapshot = { today: "2026-12-16", sync: "", connected: true, fresh: true, warnings: [], bank: 100000, operating: 100000, savings: 0, undeposited: 3000, held: 0, tax: 0, reserve: 25000, cards: 0, taxDue: 0, burn: 0, ar: 0, ap: 0, overdue: 0, ytd: null, jobs: [], moves: [], pipeline: [], accounts: [], actuals: [] };
const move: Move = { id: "a", amount: -10000, job: 0, label: "Expense", source: "QuickBooks", date: "2026-12-20", kind: "Bill", estimated: false };
const entry: Entry = { id: "b", amount: -10000, job: 0, label: "Renewal", date: "2026-12-31", kind: "Subscription", estimated: false, included: false, repeat: "Monthly", end: "" };
test("calendar anchors never drift after a short month", () => {
    assert.equal(month("2028-01-31", 1), "2028-02-29");
    assert.equal(month("2028-02-29", 12), "2029-02-28");
    assert.equal(monthsUntil("2027-01-31", "2027-02-28"), 1);
    const r = recurring({ ...move, repeat: "Monthly", date: "2026-12-31" }, "2027-02-01", "2027-04-30");
    assert.deepEqual(r.map(x => x.date), ["2027-02-28", "2027-03-31", "2027-04-30"]);
    for (const [repeat, count] of [["Weekly", 5], ["Biweekly", 3], ["Quarterly", 1], ["Annual", 1]] as const)
        assert.equal(recurring({ ...move, date: "2026-12-01", end: "2026-12-30", repeat }, "2026-12-01", "2028-01-01").length, count);
});
test("intramonth low and first cash exhaustion survive a positive month end", () => {
    const b = defaults();
    b.rules.gross = 25;
    b.rules.size = 150000;
    const result = plan({ ...snapshot, moves: [{ ...move, amount: -120000 }, { ...move, id: "r", date: "2026-12-30", amount: 140000 }] }, b, "Expected");
    assert.equal(result.zero, "2026-12-20");
    assert.equal(result.breach, result.zero);
    assert.equal(result.low, -20000);
    assert.equal(result.cash, 120000);
    assert.equal(result.gap, 45000);
    assert.equal(result.salesNeeded, 180000);
    assert.equal(result.jobsNeeded, 2);
    assert.equal(result.sign, "2026-11-06");
    assert.equal(result.lead, "2026-10-07");
    for (const group of views) {
        const rows = periods(result.days, group);
        assert.equal(rows.at(-1)?.cash, result.cash);
        assert.equal(rows.reduce((s, x) => s + x.incoming - x.outgoing, 0), 20000);
    }
});
test("late AR stays out, late AP appears once, unsupported dates do not become cash", () => {
    const b = defaults(), d = { ...snapshot, moves: [{ ...move, date: "2026-10-01" }, { ...move, id: "r", date: "2026-11-30", amount: 5000 }, { ...move, id: "v", date: "" }] };
    const base = plan(d, b, "Expected");
    assert.equal(base.pending.length, 2);
    assert.equal(base.events[0].date, snapshot.today);
    assert.equal(base.cash, 90000);
    b.base.changes = [{ id: "r", date: "2026-12-25", skip: false }];
    assert.equal(plan(d, b, "Expected").cash, 95000);
    assert.equal(plan(d, b, "Conservative").events[1].date, "2027-01-08");
    assert.equal(plan(d, b, "Optimistic").events[1].date, "2026-12-18");
});
test("operating burn covers existing spend, incremental payroll stays incremental", () => {
    const b = defaults();
    b.rules.burn = 31000;
    b.base.entries = [{ ...entry, included: true }];
    const s = blank("Hire", "c");
    s.entries = [{ ...entry, id: "d", kind: "Payroll" }];
    const base = plan(snapshot, b, "Expected");
    assert.equal(sum(base.events.filter(e => e.date.startsWith("2026-12"))), -16000);
    assert.equal(sum(base.events.filter(e => e.date.startsWith("2027-01"))), -31000);
    assert.equal(plan(snapshot, b, "Expected", s).cash, base.cash - 240000);
    assert.equal(plan(snapshot, b, "Expected").cash, base.cash);
    assert.equal(spread(31001, "2027-01-01", "2027-12-31").reduce((n, x) => n + x[1], 0), 31001);
});
test("skip one occurrence, preserve schedule and source amounts", () => {
    const b = defaults();
    b.base.entries = [entry];
    const s = blank("Pause", "c");
    s.changes = [{ id: "b@2027-01-31", date: "", skip: true }];
    assert.equal(plan(snapshot, b, "Expected", s).events.length, 23);
    assert.equal(plan(snapshot, b, "Expected").events.length, 24);
    assert.equal(plan({ ...snapshot, moves: [move, move] }, defaults(), "Expected").events.length, 1);
    assert.equal(plan({ ...snapshot, moves: [{ ...move, date: entry.date }] }, b, "Expected").pending.length, 1);
});
test("no unsupported spend, zero and unbounded runway are distinct", () => {
    const base = plan({ ...snapshot, held: 90000, ap: 1500, cards: 10000, taxDue: 500 }, defaults(), "Expected");
    assert.equal(base.free, -27000);
    assert.equal(base.safe, 0);
    assert.equal(base.runway, null);
    assert.equal(plan({ ...snapshot, bank: 0 }, defaults(), "Expected").runway, 0);
    assert.equal(plan({ ...snapshot, bank: -1 }, defaults(), "Expected").salesNeeded, null);
});
test("reject invalid dates, non-cent values, mismatched directions and duplicate IDs", () => {
    const b = defaults();
    b.base.entries = [entry];
    assert.ok(schema.safeParse(b).success);
    for (const v of [{ amount: 1 }, { amount: 0 }, { amount: -10.33 }, { date: "2026-02-29" }, { end: "2025-01-01" }, { amount: -Infinity }])
        assert.equal(schema.safeParse({ ...b, base: { ...b.base, entries: [{ ...entry, ...v }] } }).success, false);
    assert.equal(schema.safeParse({ ...b, cases: [b.base] }).success, false);
});
test("balance sheet ignores parent and subtotal duplication and retains credit signs", () => {
    const amounts = balanceByAccount({ Rows: { Row: [{ Header: { ColData: [{ id: "a" }, { value: "0.00" }] }, Rows: { Row: [{ ColData: [{ id: "b" }, { value: "1,234.56" }] }, { ColData: [{ id: "c" }, { value: "-2.01" }] }] }, Summary: { ColData: [{ id: "a" }, { value: "1,232.55" }] } }] } });
    assert.deepEqual([...amounts.values()], [0, 1234.56, -2.01]);
});
