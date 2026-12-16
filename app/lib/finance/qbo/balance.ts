import { query } from "../../db.ts";
import { qboRequest } from "./client.ts";
import type { RawReport } from "./reports.ts";
export function balanceByAccount(raw: RawReport) {
    const amounts = new Map<string, number>();
    function visit(rows: NonNullable<RawReport["Rows"]>["Row"]) {
        for (const row of rows ?? []) {
            // Only own postings have account IDs. Never add parent summaries.
            const cells = row.ColData ?? row.Header?.ColData;
            const id = cells?.[0]?.id, amount = cells?.[1]?.value?.replace(/,/g, "");
            if (id && amount && Number.isFinite(Number(amount)))
                amounts.set(id, Number(amount));
            visit(row.Rows?.Row);
        }
    }
    visit(raw.Rows?.Row);
    return amounts;
}
export async function syncBalance() {
    const asOf = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Boise", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
    try {
        const raw = await qboRequest<RawReport>("/reports/BalanceSheet?end_date=" + asOf + "&accounting_method=Accrual");
        if (!raw.Rows?.Row || raw.Header?.EndPeriod !== asOf || !balanceByAccount(raw).size)
            return 0;
        await query(`INSERT INTO qbo_report(report_key,period_end,basis,raw,synced_at)
      VALUES ('cash-balance',$1,'Accrual',$2::jsonb,now()) ON CONFLICT(report_key) DO UPDATE SET
      period_end=EXCLUDED.period_end,raw=EXCLUDED.raw,synced_at=now()`, [asOf, JSON.stringify(raw)]);
        return 1;
    }
    catch {
        return 0;
    }
}
