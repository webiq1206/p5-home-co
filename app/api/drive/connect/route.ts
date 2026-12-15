/**
 * Start connecting the Google account the site saves client files as.
 * Administrator only: the site then acts in that person's Google Drive.
 */

import { NextResponse } from "next/server";
import { cookies } from "next/headers";

import { getSessionUser } from "../../../lib/auth.ts";
import { isTokenKeyConfigured } from "../../../lib/finance/crypto.ts";
import { driveOAuthConfigured } from "../../../lib/integrations/google-drive.ts";
import { beginDrive, DRIVE_COOKIE, DRIVE_CALLBACK } from "../../../lib/drive-consent.ts";

export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<NextResponse> {
  const user = await getSessionUser();
  if (!user || user.role !== "administrator") {
    return NextResponse.json({ ok: false, error: "Administrator only." }, { status: 403 });
  }
  if (!driveOAuthConfigured()) {
    return NextResponse.json({ ok: false, error: "Google sign-in is not set up on this site (GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET)." }, { status: 503 });
  }
  if (!isTokenKeyConfigured()) {
    return NextResponse.json({ ok: false, error: "QBO_TOKEN_KEY is not set, so the sign-in could not be stored safely." }, { status: 503 });
  }
  const { url, state } = beginDrive(request);
  const store = await cookies();
  store.set(DRIVE_COOKIE, String(user.id)+"."+state, { httpOnly: true, sameSite: "lax", secure: true, maxAge: 600, path: DRIVE_CALLBACK });
  return NextResponse.redirect(url);
}
