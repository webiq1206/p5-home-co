/** CSV for the dashboard downloads. Pure. */

export type Cell = string | number | null | undefined;

/** A leading =, +, - or @ would run as a formula when the file is opened; a quote stops it. */
export function csv(rows: Cell[][]): string {
  const cell = (v: Cell): string => {
    if (v === null || v === undefined) return "";
    let s = typeof v === "number" ? String(v) : v;
    if (typeof v === "string" && /^[=+\-@\t\r]/.test(s)) s = `'${s}`;
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return rows.map((r) => r.map(cell).join(",")).join("\r\n") + "\r\n";
}
