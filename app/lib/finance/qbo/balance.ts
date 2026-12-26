import { cache } from "react";
import { query } from "../../db.ts";
import { qboRequest } from "./client.ts";
import {pnlWindow,type RawReport,type ReportWriter} from "./reports.ts";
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
type SheetProblem="wrong date"|"wrong accounting basis"|"no account balances"|"request timed out"|"report unavailable"|"could not save";
export async function syncBalance(today=new Date(),save:ReportWriter=query,realm?:string,onProblem?:(why:SheetProblem)=>void) {
    const {start,end:asOf}=pnlWindow(today);
    const stop=(why:SheetProblem)=>{onProblem?.(why);return 0};
    let saving=false;
    try {
        // Ask for an explicit window on both reports. A provider default may
        // still be on yesterday when the books roll over in Boise.
        const raw = await qboRequest<RawReport>("/reports/BalanceSheet?start_date="+start+"&end_date=" + asOf + "&accounting_method=Accrual",
          {cache:"no-store",signal:AbortSignal.timeout(30000)},realm);
        if(!raw.Header?.EndPeriod)return stop("report unavailable");
        if(raw.Header.EndPeriod!==asOf)return stop("wrong date");
        if(raw.Header.ReportBasis&&raw.Header.ReportBasis!=="Accrual")return stop("wrong accounting basis");
        if(!Array.isArray(raw.Rows?.Row)||!balanceByAccount(raw).size)return stop("no account balances");
        saving=true;
        await save(`INSERT INTO qbo_report(report_key,period_end,basis,raw,synced_at)
      VALUES ('cash-balance',$1,'Accrual',$2::jsonb,now()) ON CONFLICT(report_key) DO UPDATE SET
      period_end=EXCLUDED.period_end,basis=EXCLUDED.basis,raw=EXCLUDED.raw,synced_at=now()`, [asOf, JSON.stringify(raw)]);
        return 1;
    }
    catch (error) {
        return stop(saving?"could not save":error instanceof Error&&error.name==="TimeoutError"?"request timed out":"report unavailable");
    }
}

type AccountBalance = {
    qbo_id: string;
    name: string;
    account_type: string;
    acct_num: string | null;
    sub_type: string | null;
    current_balance: string | null;
    liability: boolean;
    older: boolean;
};

// One read per render. Account balances and the balance sheet can use
// opposite signs for liabilities. Preserve actual credits and explicit zeros.
export const currentFinanceAccounts = cache(async () => {
    const [rows, sheet] = await Promise.all([
        query<AccountBalance>(`WITH latest AS (
            SELECT started_at, finished_at, status, entities->>'Account' AS expected
              FROM qbo_sync_run
             WHERE started_at >= (SELECT connected_at FROM qbo_connection WHERE id=1)
             ORDER BY started_at DESC, id DESC LIMIT 1
        ), complete AS (
            SELECT started_at FROM latest r WHERE status='succeeded' AND finished_at IS NOT NULL
              AND expected ~ '^[1-9][0-9]*$'
              AND expected=(SELECT count(*)::text FROM qbo_account WHERE synced_at>=r.started_at)
              AND EXISTS (SELECT 1 FROM qbo_account WHERE active AND account_type='Accounts Payable'
                          AND synced_at>=r.started_at AND current_balance IS NOT NULL)
              AND NOT EXISTS (SELECT 1 FROM qbo_txn WHERE txn_type='Bill' AND balance>0)
        )
        SELECT qbo_id,name,account_type,acct_num,sub_type,current_balance,
               (classification='Liability' OR account_type IN ('Accounts Payable','Credit Card',
                'Other Current Liability','Long Term Liability')) AS liability,
               (account_type='Accounts Payable' AND synced_at<(SELECT started_at FROM complete)) IS TRUE AS older
          FROM qbo_account WHERE active AND (classification='Liability' OR account_type IN
          ('Bank','Accounts Receivable','Accounts Payable','Credit Card','Other Current Liability','Long Term Liability'))`),
        query<{raw:RawReport;synced_at:string}>(`SELECT raw,synced_at FROM qbo_report
          WHERE report_key='cash-balance' AND synced_at>now()-interval '36 hours'
            AND period_end >= (now() AT TIME ZONE 'America/Boise')::date - 1
            AND synced_at>=(SELECT connected_at FROM qbo_connection WHERE id=1)
            AND synced_at>=coalesce((SELECT max(started_at) FROM qbo_sync_run WHERE status='succeeded'),'-infinity'::timestamptz)`)
    ]);
    const report = balanceByAccount(sheet[0]?.raw ?? {});
    // A merged account can disappear from the full list, even with inactive
    // accounts requested. Keep its history. Only omit it from current payables
    // with a verified full import, no bills and no conflicting report balance.
    const accounts = rows.filter(a => !(a.older && report.size && (report.get(a.qbo_id) ?? 0) === 0))
        .map(a => report.has(a.qbo_id) ? {...a, current_balance: String(report.get(a.qbo_id))} : a);
    return {accounts, report, balanceSync:sheet[0]?.synced_at ? new Date(sheet[0].synced_at).toISOString() : ""};
});
