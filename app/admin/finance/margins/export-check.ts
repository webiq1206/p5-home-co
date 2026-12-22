/** The single-sheet QuickBooks Estimate vs Actuals export. Cells and formulas
 * never leave the browser. Amounts returned here are signed USD cents. */
const headings = [
  "Product/Service", "Original Est. Costs", "Est. Cost Change", "Total Est. Costs",
  "Total Act. Costs", "Cost Difference", "Original Est. Income", "Accepted Change Order Income",
  "Total Est. Income", "Total Act. Income", "Income Difference", "Profit", "Profit Margin",
];

type Cell = { value: unknown; formula?: string; result?: unknown; isMerged?: boolean };
type Sheet = {
  rowCount: number;
  columnCount: number;
  getCell(row: number, column: number): Cell;
};
export type ExportTotals = { revenue: number; cost: number; actualIncome: number; actualCost: number };
export type DashboardTotals = { [K in keyof ExportTotals]: number | null };
export class ExportIssue extends Error {}

function cents(value: unknown, address: string) {
  if (typeof value === "number" && Number.isFinite(value)) {
    const rounded = Math.round(value * 100);
    // Accept normal spreadsheet floating point noise, never sub-cent data.
    if (Number.isSafeInteger(rounded) && Math.abs(value * 100 - rounded) < 0.00001) return rounded;
  }
  throw new ExportIssue("Missing or invalid amount in " + address + ". Use the original export with saved totals.");
}

// The native export has a blank left cell on its final sum row. The formulas
// identify this row even when every total is zero. Never evaluate workbook code.
function total(cell: Cell, col: string, row: number, label: string) {
  const formula = cell.formula?.replace(/\s/g, "").toUpperCase();
  if (!formula) {
    if (!label) throw new ExportIssue("The final row is missing a total label or a sum formula.");
    return cents(cell.value, col + row);
  }
  const range = "SUM(" + col + "2:" + col + (row - 1) + ")";
  if (formula !== range && formula !== Array.from({ length: row - 2 }, (_, i) => col + (i + 2)).join("+"))
    throw new ExportIssue("The total in " + col + row + " does not sum the full column.");
  // ExcelJS can omit a zero cached result from cell.value. Read cell.result.
  return cents(cell.result, col + row);
}

export function checkExport(sheets: Sheet[]): ExportTotals & { count: number } {
  const sheet = sheets[0];
  if (sheets.length !== 1 || sheet.columnCount !== headings.length ||
      sheet.rowCount < 3 || sheet.rowCount > 2002)
    throw new ExportIssue("Use a single QuickBooks Estimate vs Actuals worksheet with up to 2,000 detail rows.");
  function cell(row: number, column: number) {
    const c = sheet.getCell(row, column);
    if (c.isMerged) throw new ExportIssue("Merged cells are unsupported. Use the original export.");
    return c;
  }
  if (headings.some((title, i) => cell(1, i + 1).value !== title))
    throw new ExportIssue("The headings do not match the QuickBooks Estimate vs Actuals export.");
  const last = sheet.rowCount;
  const raw = cell(last, 1).value;
  const label = typeof raw === "string" ? raw.trim() : raw == null ? "" : "?";
  if (label && !/^(?:grand )?total$/i.test(label))
    throw new ExportIssue("Could not identify a single final total row.");
  const columns = Array.from("BCDEFGHIJKL");
  const sums = columns.map(() => 0);
  for (let r = 2; r < last; r++) {
    const name = cell(r, 1).value;
    if (typeof name !== "string" || !name.trim() || /^(?:(?:grand )?total|subtotal)(?:\s|$)/i.test(name.trim()))
      throw new ExportIssue("Check row " + r + " for a blank label or an extra total.");
    const values = columns.map((letter, i) => {
      const value = cents(cell(r, i + 2).value, letter + r);
      sums[i] += value;
      if (!Number.isSafeInteger(sums[i])) throw new ExportIssue("A column exceeds the supported amount.");
      return value;
    });
    const [b, c, d, e, f, g, h, i, j, k, l] = values;
    if (b + c !== d || e - d !== f || g + h !== i || j - i !== k || j - e !== l)
      throw new ExportIssue("The estimate, changes or actuals on row " + r + " do not reconcile.");
  }
  for (const [i, letter] of columns.entries()) {
    if (total(cell(last, i + 2), letter, last, label) !== sums[i])
      throw new ExportIssue("The detail rows do not add up to " + letter + last + ". Export a fresh copy from QuickBooks.");
  }
  return { count: last - 2, cost: sums[2], actualCost: sums[3], revenue: sums[7], actualIncome: sums[8] };
}

export function differences(file: ExportTotals, dashboard: DashboardTotals) {
  const fields = [
    ["revenue", "Estimated income"], ["cost", "Estimated cost"],
    ["actualIncome", "Actual income"], ["actualCost", "Actual cost"],
  ] as const;
  return fields.map(([key, title]) => {
    const current = dashboard[key];
    const delta = current === null ? null : file[key] - current;
    return { title, file: file[key], current, delta: Number.isSafeInteger(delta) ? delta : null };
  });
}
