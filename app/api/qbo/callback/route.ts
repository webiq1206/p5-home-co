/**
 * QuickBooks OAuth callback. Verifies the state cookie, exchanges the code,
 * stores encrypted tokens, and kicks off an initial sync so the read model
 * is populated the moment the connection completes.
 */

import { after, NextResponse } from "next/server";
import { cookies } from "next/headers";

import { getSessionUser } from "../../../lib/auth.ts";
import { completeConnection } from "../../../lib/finance/qbo/oauth.ts";
import { runQboSync } from "../../../lib/finance/qbo/sync.ts";
import { projectTick } from "../../../lib/finance/qbo/project-directory.ts";
import { appUrl } from "../../../lib/public-url.ts";

export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<NextResponse> {
  const user = await getSessionUser();
  if (!user?.isActive || user.role !== "administrator") {
    return NextResponse.json({ ok: false, error: "Administrator only." }, { status: 403 });
  }

  const url = new URL(request.url);
  const code = url.searchParams.get("code");
  const realmId = url.searchParams.get("realmId");
  const state = url.searchParams.get("state");

  const store = await cookies();
  // Accounting and Projects may both be open on mobile. They must not
  // invalidate each other's state. Accept the previous cookie during rollout.
  const cookie=state?.startsWith("projects.") && store.get("qbo_projects_state")?.value===state
    ? "qbo_projects_state" : "qbo_oauth_state";
  const expectedState = store.get(cookie)?.value;
  const result=(outcome:string)=>NextResponse.redirect(appUrl(request,
    "/admin/finance/projects?access="+outcome+"#intuit-access"));
  if (!expectedState || state !== expectedState) {
    // Don't delete a newer request's state on a stale callback.
    return result("expired");
  }
  store.set(cookie,"",{path:"/api/qbo",maxAge:0,secure:true,httpOnly:true,sameSite:"lax"});
  const projects=expectedState.startsWith("projects.");
  if (url.searchParams.has("error") || !code || !realmId) {
    const error=url.searchParams.get("error");
    if(projects)return result(error==="invalid_scope"?"scope":error==="access_denied"?"denied":"incomplete");
    return NextResponse.redirect(appUrl(request, "/admin/finance/health?qbo=denied"));
  }
  try {
    await completeConnection(code,realmId,appUrl(request,"/api/qbo/callback"),user.id,projects);
  } catch (error) {
    const reason=error instanceof Error?error.message:"";
    if(reason==="company"||reason==="superseded")return result(reason);
    if(projects)return result("exchange");
    return NextResponse.json({ok:false,error:"QuickBooks connection could not be saved."},{status:502});
  }
  if (projects) {
    after(async()=>{await projectTick(true).catch(()=>console.warn("[finance] project directory check pending"))});
    return result("checking");
  }
  // First pull; a failure here is visible in health rather than fatal.
  try {
    await runQboSync("manual");
  } catch (error) {
    console.error("[qbo] initial sync failed:", (error as Error).message);
  }

  return NextResponse.redirect(appUrl(request, "/admin/finance/health?qbo=connected"));
}
