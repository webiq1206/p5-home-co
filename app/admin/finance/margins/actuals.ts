/** A job's accrual P&L, in signed USD cents. No customer names, raw reports
 * or provider errors leave this server-side reader. */
export type Posted = {
  revenue: number | null;
  cost: number | null;
  office: number | null;
  reasons: string[];
};

type Cell = { value?: string; id?: string };
type Line = { ColData?: Cell[] };
type Row = Line & {
  type: string;
  group?: string;
  Header?: Line;
  Summary?: Line;
  Rows?: { Row?: Row[] };
};
type Report = {
  Header?: Record<string, unknown> & { Option?: { Name: string; Value: string }[] };
  Columns?: { Column?: { ColType?: string }[] };
  Rows?: { Row?: Row[] };
};

function missing(reason: string): Posted {
  return { revenue: null, cost: null, office: null, reasons: [reason] };
}

function validDay(s: string) {
  return /^\d{4}-\d\d-\d\d$/.test(s) && Number.isFinite(Date.parse(s)) &&
    new Date(s).toISOString().slice(0, 10) === s;
}
const customerId = /^[1-9]\d{0,29}$/;
const checked = (n: number) => {
  if (!Number.isSafeInteger(n)) throw Error("Invalid amount");
  return n;
};

// A broken or missing cell must never be coerced into a zero cost.
function cents(line?: Line): number {
  const v = line?.ColData?.[1]?.value;
  if (line?.ColData?.length !== 2 || typeof v !== "string" ||
      !/^-?(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d{1,2})?$/.test(v)) throw Error("Invalid cell");
  const [whole, fraction = ""] = v.replace(/,/g, "").split(".");
  return checked(Number(whole + fraction.padEnd(2, "0")));
}

// Only a distinct role-specific internal wage account qualifies for the
// addback. Neither a whole division nor an office budget is posted payroll.
function payrollKind(name: string): "office" | "review" | "other" {
  const label = name.toLowerCase().replace(/^\s*\d[\d.-]*\s+/, "")
    .replace(/[^a-z0-9]+/g, " ").trim();
  const role = /\b(?:pm|project manager|project management|admin|administration|administrative|accounting|bookkeeping)\b/;
  const wage = /\b(?:salary|salaries|wages?|payroll)\b/;
  const labor = /\b(?:labor|labour)\b/;
  if (!label || /\bpayroll (administration|services?|processing|provider)\b/.test(label)) return "review";
  if (/\b(?:vendor|subcontractors?|outsourced|external|field|crew|trade|third party)\b/.test(label))
    return role.test(label) && (wage.test(label) || labor.test(label)) ? "review" : "other";
  if (/\b(?:fees?|permits?|inspections?|tax(?:es)?|benefits?|software|supplies|insurance|processing)\b/.test(label))
    return /\b(?:wages?|salaries|salary|labor|labour)\b/.test(label) ? "review" : "other";
  const internal = /\b(?:internal|in house|employee)\b/.test(label);
  if (role.test(label) && (wage.test(label) || (internal && labor.test(label)))) return "office";
  return wage.test(label) || role.test(label) || /\bmanagement\b/.test(label) ||
    (internal && labor.test(label)) ? "review" : "other";
}

const statementGroups = new Set(["Income", "COGS", "Expenses", "OtherIncome", "OtherExpenses"]);
const subtotals = new Set(["GrossProfit", "NetOperatingIncome", "NetOtherIncome", "NetIncome"]);

/** A fresh, single-job report. A missing filter could expose company-wide
 * figures in a job row, so validate scope before touching monetary values. */
export function parsePosted(raw: unknown, id: string, start: string, end: string, now: number): Posted {
  const report = raw as Report | null;
  const h = report?.Header;
  const columns = report?.Columns?.Column;
  const noData=Array.isArray(h?.Option)&&h.Option.some(o=>o.Name==="NoReportData"&&o.Value==="true");
  const columnsOK=columns?.[0]?.ColType==="Account"&&
    ((columns.length===2&&columns[1]?.ColType==="Money")||(columns.length===1&&noData));
  const generated = typeof h?.Time === "string" ? Date.parse(h.Time) : NaN;
  if (!h || !customerId.test(id) || h.Customer !== id || h.ReportName !== "ProfitAndLoss" ||
      h.ReportBasis !== "Accrual" || h.Currency !== "USD" || h.SummarizeColumnsBy !== "Total" ||
      h.StartPeriod !== start || h.EndPeriod !== end || !validDay(start) || !validDay(end) || start > end ||
      ["Vendor", "Class", "Department", "Employee", "Item"].some(k => h[k]) ||
      !columnsOK)
    return missing("QuickBooks did not confirm the job, period and accrual report.");
  if (!Number.isFinite(generated) || generated > now + 300_000 || generated < now - 900_000)
    return missing("QuickBooks did not return a current report.");
  try {
    const empty = noData;
    const rows = report?.Rows?.Row;
    if (empty && !rows?.length && report?.Rows) return { revenue: 0, cost: 0, office: 0, reasons: [] };
    if (!Array.isArray(rows) || !rows.length) throw Error("Missing rows");
    // With no activity, Intuit can return an account-only skeleton with no
    // money column. Require the explicit flag AND no detail or amount cells.
    if(empty&&columns?.length===1){
      if(!rows.some(r=>r.group==="NetIncome") || rows.some(r=>
        r.type!=="Section"||r.Rows?.Row?.length||r.ColData||r.Summary?.ColData?.length!==1||
        (r.Header&&r.Header.ColData?.length!==1)))throw Error("Conflicting empty report");
      return {revenue:0,cost:0,office:0,reasons:[]};
    }
    const totals = new Map<string, number>();
    const accounts = new Set<string>();
    let office = 0;
    let review = false;
    function posting(line: Line, expense: boolean) {
      const amount = cents(line);
      if (!amount) return 0;
      if (empty) throw Error("Conflicting activity");
      const account = line.ColData?.[0];
      if (account?.id) {
        if (accounts.has(account.id)) throw Error("Duplicate account");
        accounts.add(account.id);
      }
      if (expense) {
        const kind = payrollKind(account?.value ?? "");
        if (kind === "office" && account?.id) office = checked(office + amount);
        else if (kind !== "other") review = true;
      }
      return amount;
    }
    function section(row: Row, expense: boolean): number {
      if (row.type === "Data") return posting(row, expense);
      if (row.type !== "Section") throw Error("Unexpected row");
      // Nested parent accounts can carry their own postings in the header.
      // The summary includes both those and the child rows, so never add it twice.
      let sum = row.Header?.ColData?.[1]?.value ? posting(row.Header, expense) : 0;
      for (const child of row.Rows?.Row ?? []) sum = checked(sum + section(child, expense));
      // Some jobs have activity but no expense or income accounts. A
      // structural empty section has two explicit blank cells, no detail.
      if(row.group && statementGroups.has(row.group) && row.Rows===undefined &&
        row.Header?.ColData?.length===2 && row.Header.ColData[1]?.value==="" &&
        row.Summary?.ColData?.length===2 && row.Summary.ColData[1]?.value==="")return 0;
      const expected = cents(row.Summary);
      if (sum !== expected) throw Error("Unreconciled section");
      return expected;
    }
    for (const row of rows) {
      const group = row.group;
      if (!group || totals.has(group) || row.type !== "Section") throw Error("Unexpected group");
      if (statementGroups.has(group))
        totals.set(group, section(row, group !== "Income" && group !== "OtherIncome"));
      else if (subtotals.has(group)) totals.set(group, cents(row.Summary));
      else throw Error("Unknown section");
    }
    const amount = (group: string) => totals.get(group) ?? 0;
    const gross = checked(amount("Income") - amount("COGS"));
    const operating = checked(gross - amount("Expenses"));
    const other = checked(amount("OtherIncome") - amount("OtherExpenses"));
    const revenue = checked(amount("Income") + amount("OtherIncome"));
    const cost = checked(checked(amount("COGS") + amount("Expenses")) + amount("OtherExpenses"));
    if ((totals.has("GrossProfit") && totals.get("GrossProfit") !== gross) ||
        (totals.has("NetOperatingIncome") && totals.get("NetOperatingIncome") !== operating) ||
        (totals.has("NetOtherIncome") && totals.get("NetOtherIncome") !== other) ||
        totals.get("NetIncome") !== checked(revenue - cost)) throw Error("Net income mismatch");
    return { revenue, cost, office: review ? null : office,
      reasons: review ? ["Separate office payroll from mixed QuickBooks accounts."] : [] };
  } catch {
    return missing("The QuickBooks statement did not reconcile.");
  }
}

type ReadReport = (path: string, options: RequestInit) => Promise<unknown>;

/** Input IDs are verified leaf jobs. Use each once and never request an
 * unfiltered company report, even when a job has no QuickBooks link. */
export async function loadPosted(ids: string[], start: string, end: string, read: ReadReport): Promise<Map<string, Posted>> {
  const result = new Map<string, Posted>();
  const jobs = [...new Set(ids)];
  const dates = validDay(start) && validDay(end) && start <= end;
  let next = 0;
  async function worker() {
    while (next < jobs.length) {
      const id = jobs[next++];
      if (!dates || !customerId.test(id)) {
        result.set(id, missing("Verify the QuickBooks job and date range."));
        continue;
      }
      const params = new URLSearchParams({ customer: id, start_date: start, end_date: end,
        accounting_method: "Accrual", summarize_column_by: "Total" });
      try {
        const raw = await read("/reports/ProfitAndLoss?" + params, {
          cache: "no-store", signal: AbortSignal.timeout(12_000),
        });
        result.set(id, parsePosted(raw, id, start, end, Date.now()));
      } catch {
        result.set(id, missing("QuickBooks could not return this job's statement. Retry the report."));
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(3, jobs.length) }, worker));
  return result;
}

export async function postedMargins(customerIds: string[], start: string, end: string): Promise<Map<string, Posted>> {
  if (!customerIds.length) return new Map();
  const { qboRequest } = await import("../../../lib/finance/qbo/client.ts");
  return loadPosted(customerIds, start, end, qboRequest);
}
