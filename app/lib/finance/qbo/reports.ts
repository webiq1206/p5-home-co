/**
 * QuickBooks reports the dashboard reads: profit and loss by month.
 *
 * A report is QuickBooks' own arithmetic on its own ledger (accrual basis,
 * every account, every adjustment), so it is stored as returned and parsed on
 * read, never rebuilt from transactions here. `parseProfitAndLoss()` is pure.
 */

import { query, queryOne } from "../../db.ts";
import { qboRequest } from "./client.ts";

type Col = { value?: string; id?: string };
type Row = {
  type?: string;
  group?: string;
  Header?: { ColData?: Col[] };
  ColData?: Col[];
  Rows?: { Row?: Row[] };
  Summary?: { ColData?: Col[] };
};
export type RawReport = {
  Header?: { StartPeriod?: string; EndPeriod?: string; ReportBasis?: string; Time?: string };
  Columns?: { Column?: { ColTitle?: string; ColType?: string; MetaData?: { Name?: string; Value?: string }[] }[] };
  Rows?: { Row?: Row[] };
};

export type PnlGroup =
  | "Income" | "COGS" | "GrossProfit" | "Expenses" | "NetOperatingIncome"
  | "OtherIncome" | "OtherExpenses" | "NetOtherIncome" | "NetIncome";

export type PnlAccount = { group: PnlGroup; id: string | null; name: string; amounts: number[] };

export type ProfitAndLoss = {
  basis: string | null;
  start: string | null;
  end: string | null;
  /** One entry per period column, oldest first. The report's own Total column is left out. */
  periods: { label: string; start: string | null; end: string | null }[];
  totals: Partial<Record<PnlGroup, number[]>>;
  accounts: PnlAccount[];
};

const money = (v: string | undefined): number => {
  const n = Number(String(v ?? "").replace(/,/g, ""));
  return Number.isFinite(n) ? n : 0;
};

export function parseProfitAndLoss(raw: RawReport | null | undefined): ProfitAndLoss {
  const columns = raw?.Columns?.Column ?? [];
  // Column 0 is the account name. A "Total" column, when present, is last.
  const keep: number[] = [];
  const periods: ProfitAndLoss["periods"] = [];
  columns.forEach((c, i) => {
    if (i === 0 || c.ColType !== "Money") return;
    const meta = new Map((c.MetaData ?? []).map((m) => [m.Name ?? "", m.Value ?? ""]));
    const title = c.ColTitle ?? "";
    if (/^total$/i.test(title.trim()) && columns.length > 2) return;
    keep.push(i);
    periods.push({ label: title, start: meta.get("StartDate") || null, end: meta.get("EndDate") || null });
  });
  const pick = (cols: Col[] | undefined): number[] => keep.map((i) => money(cols?.[i]?.value));

  const totals: ProfitAndLoss["totals"] = {};
  const accounts: PnlAccount[] = [];
  const walk = (rows: Row[] | undefined, group: PnlGroup | null): void => {
    for (const row of rows ?? []) {
      const g = (row.group as PnlGroup | undefined) ?? group;
      if (row.group && row.Summary?.ColData) totals[row.group as PnlGroup] = pick(row.Summary.ColData);
      if (row.type === "Data" && row.ColData && g) {
        accounts.push({ group: g, id: row.ColData[0]?.id ?? null, name: row.ColData[0]?.value ?? "", amounts: pick(row.ColData) });
      }
      // A parent account with sub-accounts carries its own postings on the header row.
      if (row.Header?.ColData && row.Rows?.Row && g) {
        const own = pick(row.Header.ColData);
        if (own.some((n) => n !== 0)) {
          accounts.push({ group: g, id: row.Header.ColData[0]?.id ?? null, name: row.Header.ColData[0]?.value ?? "", amounts: own });
        }
      }
      walk(row.Rows?.Row, g);
    }
  };
  walk(raw?.Rows?.Row, null);
  return {
    basis: raw?.Header?.ReportBasis ?? null,
    start: raw?.Header?.StartPeriod ?? null,
    end: raw?.Header?.EndPeriod ?? null,
    periods,
    totals,
    accounts,
  };
}

export type ReportWriter = (sql:string,args:unknown[])=>Promise<unknown>;
const iso = (d: Date): string => d.toISOString().slice(0, 10);

/** The window the dashboard reads: the twelve full months before this one, and this month to date. */
export function pnlWindow(today: Date): { start: string; end: string } {
  const end=new Intl.DateTimeFormat("en-CA",{timeZone:"America/Boise",year:"numeric",month:"2-digit",day:"2-digit"}).format(today);
  const local=new Date(end+"T00:00:00Z");
  const start = new Date(Date.UTC(local.getUTCFullYear(), local.getUTCMonth() - 12, 1));
  return { start: iso(start), end };
}

export const PNL_MONTHLY = "pnl-monthly-accrual";

export async function syncReports(today: Date = new Date(),save:ReportWriter=query,realm?:string): Promise<number> {
  try {
    const { start, end } = pnlWindow(today);
    const raw = await qboRequest<RawReport>(
      `/reports/ProfitAndLoss?start_date=${start}&end_date=${end}&summarize_column_by=Month&accounting_method=Accrual`,
      {cache:"no-store",signal:AbortSignal.timeout(30000)},realm,
    );
    const pnl=parseProfitAndLoss(raw);
    if (pnl.basis!=="Accrual" || (pnl.start && pnl.start!==start) || (pnl.end && pnl.end!==end)
        || !pnl.periods.length || !pnl.totals.NetIncome || pnl.periods.some(p=>
          !p.start || p.start<start || p.start>end || (p.end && p.end<p.start))) return 0;
    // Blank months are normal. A truncated or malformed net total is not.
    const net=raw.Rows?.Row?.find(r=>r.group==="NetIncome")?.Summary?.ColData;
    if(!net || net.length<pnl.periods.length+1 ||
       net.slice(1).some(cell=>cell.value && !Number.isFinite(Number(cell.value.replace(/,/g,"")))))return 0;
    await save(
      `INSERT INTO qbo_report (report_key, period_start, period_end, basis, raw, synced_at)
       VALUES ($1,$2,$3,'Accrual',$4::jsonb, now())
       ON CONFLICT (report_key) DO UPDATE SET
         period_start=EXCLUDED.period_start, period_end=EXCLUDED.period_end,
         basis=EXCLUDED.basis, raw=EXCLUDED.raw, synced_at=now()`,
      [PNL_MONTHLY, start, end, JSON.stringify(raw)],
    );
    return 1;
  } catch {
    return 0;
  }
}

export async function storedProfitAndLoss(): Promise<{ report: ProfitAndLoss; syncedAt: Date } | null> {
  try {
    const row = await queryOne<{ raw: RawReport; synced_at: Date }>(
      `SELECT raw, synced_at FROM qbo_report WHERE report_key = $1`,
      [PNL_MONTHLY],
    );
    return row ? { report: parseProfitAndLoss(row.raw), syncedAt: row.synced_at } : null;
  } catch {
    return null;
  }
}
