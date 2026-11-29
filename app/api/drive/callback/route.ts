/**
 * Google sends the administrator back here after the Drive consent screen.
 * The state cookie is checked, the code exchanged, the refresh token stored
 * encrypted, and the connection proved by opening the client projects folder.
 */

import { NextResponse } from "next/server";
import { cookies } from "next/headers";

import { getSessionUser } from "../../../lib/auth.ts";
import { driveExchangeCode, driveGet, tokenFromRefresh } from "../../../lib/integrations/google-drive.ts";
import { appUrl } from "../../../lib/public-url.ts";
import { clientsFolderId, saveDriveConnection } from "../../../lib/scopes/drive.ts";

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
  const expected = store.get("drive_oauth_state")?.value;
  store.delete("drive_oauth_state");
  const back = (result: string) => NextResponse.redirect(appUrl(request, `/admin/finance/health?drive=${result}`));

  if (!code) return back("denied");
  if (!expected || state !== expected) return NextResponse.json({ ok: false, error: "The sign-in did not start on this site. Try again." }, { status: 400 });
  try {
    const { refreshToken, email } = await driveExchangeCode(code, appUrl(request, "/api/drive/callback"));
    // Prove it before saving it: the account must be able to add to the client projects folder.
    const { token } = await tokenFromRefresh(refreshToken);
    const folder = await driveGet({ token, fetcher: fetch }, clientsFolderId());
    if (!folder || folder.trashed) return back("no-folder");
    await saveDriveConnection(refreshToken, email, user.id);
    return back("connected");
  } catch (error) {
    console.error("[drive] connect failed:", (error as Error).message);
    return back("failed");
  }
}
