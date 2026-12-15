/**
 * Google sends the administrator back here after the Drive consent screen.
 * The state cookie is checked, the code exchanged, the refresh token stored
 * encrypted, and the connection proved by opening the client projects folder.
 */

import { NextResponse } from "next/server";
import { cookies } from "next/headers";

import { getSessionUser } from "../../../lib/auth.ts";
import { driveExchangeCode } from "../../../lib/integrations/google-drive.ts";
import { appUrl } from "../../../lib/public-url.ts";


import { DRIVE_COOKIE, DRIVE_CALLBACK, verifyDriveReturn, driveReturnUri } from "../../../lib/drive-consent.ts";
import { failureCode,reviewGrant } from "../../../lib/portal/drive-check.ts";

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
  let grant;
  try {
    grant = await driveExchangeCode(code, driveReturnUri(request));
  } catch(error) {
    const result = failureCode(error,"exchange");
    console.error("[drive] authorization", result);
    return back(result);
  }
  return back(await reviewGrant(user.id,grant));
}
