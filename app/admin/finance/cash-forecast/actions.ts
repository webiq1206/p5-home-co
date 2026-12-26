"use server";
import { getSessionUser } from "../../../lib/auth.ts";
import { authorized, commitPlan } from "./store.ts";
import { syncBalance } from "../../../lib/finance/qbo/balance.ts";
import { queryOne } from "../../../lib/db.ts";
import type { Book } from "./model.ts";
import {missingReports} from "./sync-coverage.ts";
export async function savePlan(request: {
    version: string;
    sourceRevision?: string;
    book: Book;
}) {
    const user = await getSessionUser();
    if (!user || !authorized(user))
        return { ok: false, error: "Sign in with Finance access to save." } as const;
    try {
        const {financeSyncEvidence}=await import("../../../lib/finance/qbo/recovery.ts");
        if(!request.sourceRevision || request.sourceRevision!==(await financeSyncEvidence()).revision)
            return {ok:false,error:"QuickBooks or the plan changed. Keep your draft and review the updated numbers before saving."} as const;
        const result=await commitPlan(user.id, request.version, request.book);
        if(!result.ok)return result;
        const sourceRevision=await financeSyncEvidence().then(s=>s.revision).catch(()=>undefined);
        return {...result,sourceRevision} as const;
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

export async function restoreRevision(id:string){
    const user=await getSessionUser();
    if(!authorized(user) || typeof id!=="string")return null;
    try{
        const {planAtRevision}=await import("./store.ts");
        return await planAtRevision(id);
    }catch{return null}
}

export async function refreshBooks(){
    const user=await getSessionUser();
    if(!authorized(user))return {ok:false,message:"Finance access required."};
    try{
        const {refreshForecastMirror}=await import("../../../lib/finance/qbo/sync.ts");
        const result=await refreshForecastMirror();
        if(result.status==="succeeded"){
            const missing=missingReports(result.counts);
            if(missing.length)return {ok:false,partial:true,message:"Transactions updated. Still waiting for "+missing.join(", ")+". Review these before spending."};
            const {financeSyncEvidence}=await import("../../../lib/finance/qbo/recovery.ts");
            const evidence=await financeSyncEvidence();
            if(evidence.problems.length)return {ok:false,partial:true,message:"Reports received. "+evidence.problems[0]};
            return {ok:true,message:"QuickBooks reports updated. Check bank balances and job budgets separately."};
        }
    }catch{}
    return {ok:false,message:"QuickBooks refresh incomplete. Check sync health before using these figures."};
}

// Throttle across viewers. The mirror also serializes refresh starts.
export async function catchUpBooks(){
    const user=await getSessionUser();
    if(!user||!authorized(user))return null;
    const {catchUpFinance}=await import("../../../lib/finance/qbo/recovery.ts");
    const result=await catchUpFinance();
    if(!result)return null;
    const ok=result.status==="succeeded"&&!missingReports(result.counts).length;
    return {ok,message:ok?"QuickBooks refreshed.":"Check the latest update before relying on these numbers."};
}

export async function currentBookRevision(){
    const user=await getSessionUser();
    if(!authorized(user))return null;
    const {financeSyncEvidence}=await import("../../../lib/finance/qbo/recovery.ts");
    return (await financeSyncEvidence()).revision;
}

export async function compareTracker(){
    const user=await getSessionUser();
    if(!authorized(user))return null;
    try{
        const {readTracker}=await import("./tracker.ts");
        return await readTracker();
    }catch{return null}
}

// Record the requested export and evidence version, never the report data.
export async function logFinanceExport(format:"pdf"|"xlsx",revision:string,source:"cash"|"detail"|"tracker",preview:boolean){
    const user=await getSessionUser();
    if(!user||!authorized(user)||!["pdf","xlsx"].includes(format)||!["cash","detail","tracker"].includes(source)||
        typeof preview!=="boolean"||typeof revision!=="string"||!/^([a-f0-9]{32}|unknown)$/.test(revision))return false;
    try{
      const row=await queryOne(`INSERT INTO finance_audit(actor_id,action,object_kind,object_id,next,reason)
         SELECT id,'export','finance_report',$2,$3::jsonb,'Requested a private financial report'
         FROM app_user WHERE id=$1 AND is_active AND role IN ('administrator','manager') RETURNING id`,
         [user.id,source,JSON.stringify({format,revision,preview})]);
      return !!row;
    }catch{return false}
}
