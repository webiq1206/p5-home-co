/**
 * QuickBooks OAuth callback. Verifies the state cookie, exchanges the code,
 * stores encrypted tokens, and kicks off an initial sync so the read model
 * is populated the moment the connection completes.
 */

import { after, NextResponse } from "next/server";
import { cookies } from "next/headers";

import { getSessionUser } from "../../../lib/auth.ts";
import { queryOne } from "../../../lib/db.ts";
import { completeConnection } from "../../../lib/finance/qbo/oauth.ts";
import { runQboSync } from "../../../lib/finance/qbo/sync.ts";
import { projectTick,setProjectAccess } from "../../../lib/finance/qbo/project-directory.ts";
import { appUrl } from "../../../lib/public-url.ts";

export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<NextResponse> {
  const user = await getSessionUser();
  if (!user || user.role !== "administrator") {
    return NextResponse.json({ ok: false, error: "Administrator only." }, { status: 403 });
  }

  const url = new URL(request.url);
  const code = url.searchParams.get("code");
  const realmId = url.searchParams.get("realmId");
  const state = url.searchParams.get("state");

  const store = await cookies();
  const expectedState = store.get("qbo_oauth_state")?.value;
  store.delete("qbo_oauth_state");

  if (!code || !realmId) {
    return NextResponse.redirect(appUrl(request, "/admin/finance/health?qbo=denied"));
  }
  if (!expectedState || state !== expectedState) {
    return NextResponse.json({ ok: false, error: "OAuth state mismatch." }, { status: 400 });
  }

  const projects=state!.startsWith("projects.");
  if(projects){
    const existing=await queryOne<{realm_id:string}>("SELECT realm_id FROM qbo_connection WHERE id=1");
    if(!existing||existing.realm_id!==realmId)return NextResponse.json({ok:false,error:"Choose the connected P5 company."},{status:409});
  }
  await completeConnection(code, realmId, appUrl(request, "/api/qbo/callback"), user.id);

  await setProjectAccess(realmId,projects);
  if(projects){
    after(async()=>{await projectTick(true).catch(()=>console.warn("[finance] project directory check pending"))});
    return NextResponse.redirect(appUrl(request,"/admin/finance/projects"));
  }
  // First pull; a failure here is visible in health rather than fatal.
  try {
    await runQboSync("manual");
  } catch (error) {
    console.error("[qbo] initial sync failed:", (error as Error).message);
  }

  return NextResponse.redirect(appUrl(request, "/admin/finance/health?qbo=connected"));
}
