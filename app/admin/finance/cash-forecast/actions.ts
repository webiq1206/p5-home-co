"use server";
import { getSessionUser } from "../../../lib/auth.ts";
import { authorized, commitPlan } from "./store.ts";
import { syncBalance } from "../../../lib/finance/qbo/balance.ts";
import { queryOne } from "../../../lib/db.ts";
import type { Book } from "./model.ts";
export async function savePlan(request: {
    version: string;
    book: Book;
}) {
    const user = await getSessionUser();
    if (!user || !authorized(user))
        return { ok: false, error: "Sign in with Finance access to save." } as const;
    try {
        return await commitPlan(user.id, request.version, request.book);
    }
    catch {
        return { ok: false, error: "Could not save the plan. Your changes are still here. Try again." } as const;
    }
}

// Read just the balance sheet. Do not launch project, invoice or messaging workflows.
export async function checkBalanceSheet() {
    const user = await getSessionUser();
    if (!user || !authorized(user))
        return { ok: false, message: "Sign in with Finance access to check balances." };
    try {
        const recent = await queryOne(`SELECT 1 FROM qbo_report WHERE report_key='cash-balance'
            AND period_end=(now() AT TIME ZONE 'America/Boise')::date
            AND synced_at>now()-interval '5 minutes'`);
        if (recent) return { ok: true, message: "Using the balance sheet checked within the past five minutes." };
        if (await syncBalance())
            return { ok: true, message: "Balance sheet updated. Check any differences against the last transaction sync." };
    } catch {
        // No provider responses or account data in error messages.
    }
    return { ok: false, message: "Balance sheet unavailable. The previous snapshot is unchanged. Check QuickBooks health." };
}

export async function checkRecurringCosts(){
    const user=await getSessionUser();
    if(!user || !authorized(user))return false;
    const {syncRecurring}=await import("../../../lib/finance/qbo/recurring.ts");
    return syncRecurring().catch(()=>false);
}
