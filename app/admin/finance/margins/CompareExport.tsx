"use client";

import { useState } from "react";
import { checkExport, differences, ExportIssue, type DashboardTotals } from "./export-check.ts";

type Props = DashboardTotals & { name: string };
const usd = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
const money = (n: number | null) => n === null ? "Unavailable" : usd.format(n / 100);

export default function CompareExport(props: Props) {
  // Drop the previous file when navigating to a different job.
  return <LocalCheck key={props.name} {...props} />;
}

function LocalCheck({ name, ...values }: Props) {
  const [checked, setChecked] = useState<ReturnType<typeof checkExport> | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  async function compare(file: File) {
    setChecked(null);
    setError("");
    setBusy(true);
    try {
      if (!/\.xlsx$/i.test(file.name) || file.size < 100 || file.size > 1024 * 1024)
        throw new ExportIssue("Choose an original .xlsx export up to 1 MB.");
      const bytes = await file.arrayBuffer();
      if (new DataView(bytes).getUint32(0) !== 0x504b0304)
        throw new ExportIssue("This file is not an Excel workbook.");
      const { default: ExcelJS } = await import("exceljs");
      const book = new ExcelJS.Workbook();
      await book.xlsx.load(bytes as Parameters<typeof book.xlsx.load>[0]);
      setChecked(checkExport(book.worksheets));
    } catch (problem) {
      setError(problem instanceof ExportIssue ? problem.message : "Could not read this workbook. Choose a fresh .xlsx export from QuickBooks.");
    } finally {
      setBusy(false);
    }
  }
  const rows = checked ? differences(checked, values) : [];
  const matches = rows.filter(r => r.delta === 0).length;
  const unavailable = rows.filter(r => r.delta === null).length;
  return <details className="margin-compare" style={{ marginBlock: "1rem", overflowWrap: "anywhere" }}>
    <summary style={{ cursor: "pointer", fontWeight: 600 }}>Compare a QuickBooks export · Job lifetime</summary>
    <p>Choose the full Estimates vs. actuals export for <strong>{name}</strong>. This format does not identify the job or dates. Confirm both in QuickBooks before comparing.</p>
    <p>The file stays in your browser. This check changes no records.</p>
    <label>Choose an Excel file (up to 1 MB)
      <input type="file" accept=".xlsx" disabled={busy} style={{ display: "block", maxWidth: "100%", marginBlock: ".6rem" }}
        onChange={event => {
          const file = event.currentTarget.files?.[0];
          event.currentTarget.value = "";
          if (file) void compare(file);
        }} />
    </label>
    {busy && <p role="status">Checking the file…</p>}
    {error && <p role="alert">{error}</p>}
    {checked && <>
      <p role="status"><strong>{matches} of {4-unavailable} comparable amounts match.</strong> Checked {checked.count} detail {checked.count === 1 ? "row" : "rows"}.
        {unavailable > 0 && " Some dashboard amounts are unavailable."}</p>
      <div style={{ overflowX: "auto" }} tabIndex={0} role="region" aria-label="Job lifetime export comparison">
        <table style={{ width: "100%", fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap", textAlign: "right", borderSpacing: "0.6rem" }}>
          <thead><tr><th scope="col" style={{ textAlign: "left" }}>Job lifetime</th>
            <th scope="col">Excel</th><th scope="col">Dashboard</th><th scope="col">Excel less dashboard</th></tr></thead>
          <tbody>{rows.map(row => <tr key={row.title}>
            <th scope="row" style={{ textAlign: "left" }}>{row.title}</th>
            <td>{money(row.file)}</td><td>{money(row.current)}</td>
            <td>{row.delta === null ? "Cannot compare" : row.delta === 0 ? "Match" : <strong>{money(row.delta)}</strong>}</td>
          </tr>)}</tbody>
        </table>
      </div>
      <p>Review differences in dates, cost allocations and advances. These totals cannot verify the office labor split.</p>
      <button type="button" onClick={() => setChecked(null)}>Clear comparison</button>
    </>}
  </details>;
}
