/**
 * Google sends the administrator back here after the Drive consent screen.
 * The state cookie is checked, the code exchanged, the refresh token stored
 * encrypted, and the connection proved by opening the client projects folder.
 */

import { NextResponse } from "next/server";
import { cookies } from "next/headers";

import { getSessionUser } from "../../../lib/auth.ts";
import { driveExchangeCode, driveGet, namedAccess, tokenFromRefresh } from "../../../lib/integrations/google-drive.ts";
import { appUrl } from "../../../lib/public-url.ts";
import { saveDriveConnection } from "../../../lib/scopes/drive.ts";

import { DRIVE_COOKIE, DRIVE_CALLBACK, verifyDriveReturn, driveReturnUri } from "../../../lib/drive-consent.ts";
import { portalRoot } from "../../../lib/portal/files.ts";

export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<NextResponse> {
  const user = await getSessionUser();
  if (!user || user.role !== "administrator") {
    return NextResponse.json({ ok: false, error: "Administrator only." }, { status: 403 });
  }
  const url = new URL(request.url);
  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state");
  const store = await cookies();
  const expected = store.get(DRIVE_COOKIE)?.value;
  const back = (result: string) => NextResponse.redirect(appUrl(request, `/admin/finance/health?drive=${result}`));

  if (url.pathname!==DRIVE_CALLBACK || !verifyDriveReturn(state,expected,user.id)) return back("expired");
  store.set(DRIVE_COOKIE,"",{httpOnly:true,sameSite:"lax",secure:true,maxAge:0,path:DRIVE_CALLBACK});
  if (!code) return back("denied");
  try {
    const { refreshToken, email } = await driveExchangeCode(code, driveReturnUri(request));
    // Prove it before saving it: the account must be able to add to the client projects folder.
    const { token } = await tokenFromRefresh(refreshToken);
    const folder = await driveGet({ token, fetcher: fetch }, portalRoot);
    if (!namedAccess(folder)) return back("no-folder");
    await saveDriveConnection(refreshToken, email, user.id);
    return back("connected");
  } catch {
    console.error("[drive] connection could not be confirmed.");
    return back("failed");
  }
}
