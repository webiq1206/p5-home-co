import test from "node:test";
import assert from "node:assert/strict";
import { checkExport, differences, ExportIssue } from "../app/admin/finance/margins/export-check.ts";

type Cell = { value: unknown; result?: unknown; formula?: string; isMerged?: boolean };
function fixture() {
  const header = ["Product/Service", "Original Est. Costs", "Est. Cost Change", "Total Est. Costs",
    "Total Act. Costs", "Cost Difference", "Original Est. Income", "Accepted Change Order Income",
    "Total Est. Income", "Total Act. Income", "Income Difference", "Profit", "Profit Margin"];
  const a = [10.10, 0.1, 10.2, 5, -5.2, 20, 3, 23, 9, -14, 4];
  const b = [0, 0, 0, 0.4, 0.4, -1, 0, -1, -9, -8, -9.4];
  const raw = (values: unknown[]): Cell[] => values.map(value => ({ value }));
  const cells: Cell[][] = [
    raw(header), raw(["Sample", ...a, 0.4444]), raw(["Adjustment", ...b, 1.0444]),
    [{ value: "" }, ...Array.from("BCDEFGHIJKL", (col, i) => ({
      value: {}, formula: col + "2+" + col + "3", result: a[i] + b[i],
    }))],
  ];
  return { rowCount: 4, columnCount: 13, getCell: (row: number, col: number) => cells[row - 1][col - 1] };
}

test("Native blank-label total, negative changes, offsetting income and cached zero", () => {
  const sheet = fixture();
  const expected = { count: 2, revenue: 2200, cost: 1020, actualIncome: 0, actualCost: 540 };
  assert.deepEqual(checkExport([sheet]), expected);
  sheet.getCell(4, 4).formula = "SUM(D2:D3)";
  sheet.getCell(4, 10).result = 0;
  assert.deepEqual(checkExport([sheet]), expected);
  sheet.getCell(4, 1).value = "Grand Total";
  delete sheet.getCell(4, 10).formula;
  sheet.getCell(4, 10).value = 0;
  assert.deepEqual(checkExport([sheet]), expected);
});

test("Unsupported, duplicated and ambiguous layouts fail closed", () => {
  assert.throws(() => checkExport([]), ExportIssue);
  assert.throws(() => checkExport([fixture(), fixture()]), ExportIssue);
  for (const [row, col, value] of [[1, 4, "Cost"], [2, 1, "Subtotal"], [3, 1, null],
    [4, 1, "Additional line"], [2, 9, ""], [3, 10, null], [2, 5, 5.001], [2, 4, "10.20"],
    [2, 7, { formula: "B2", result: 20 }]] as const) {
    const sheet = fixture();
    sheet.getCell(row, col).value = value;
    assert.throws(() => checkExport([sheet]), ExportIssue);
  }
  const oversized = fixture();
  oversized.rowCount = 2003;
  assert.throws(() => checkExport([oversized]), ExportIssue);
});

test("Reject wrong addition, stale totals, gaps in ranges and missing caches", () => {
  for (const replacement of [{ result: 10.21 }, { result: null }, { formula: "D2+D2" },
    { formula: "SUM(D2:D2)" }, { formula: "C2+C3" }, { formula: "" }, { isMerged: true }]) {
    const sheet = fixture();
    Object.assign(sheet.getCell(4, 4), replacement);
    assert.throws(() => checkExport([sheet]), ExportIssue);
  }
  const sheet = fixture();
  sheet.getCell(2, 2).value = 10.11;
  sheet.getCell(4, 2).result = 10.11;
  assert.throws(() => checkExport([sheet]), /row 2/);
});

test("Comparison distinguishes unavailable, genuine zero and signed one-cent differences", () => {
  const totals = checkExport([fixture()]);
  const result = differences(totals, { revenue: 2201, cost: 1019, actualIncome: 0, actualCost: null });
  assert.deepEqual(result.map(r => r.delta), [-1, 1, 0, null]);
});
