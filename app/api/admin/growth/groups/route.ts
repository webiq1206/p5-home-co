import { getSessionUser } from "../../../../lib/auth.ts";
import { can } from "../../../../lib/leads/permissions.ts";
import { driveStatus, openDrive } from "../../../../lib/scopes/drive.ts";
import { canSeeFinance } from "../../../../admin/AdminChrome.tsx";
import { groupMailbox, readGroupSource } from "../../../../admin/growth/group-source.ts";

export const dynamic = "force-dynamic";

const headers = {
  "Cache-Control": "private, no-store",
  "X-Robots-Tag": "noindex, nofollow",
  "X-Content-Type-Options": "nosniff",
  "Cross-Origin-Resource-Policy": "same-origin",
  Vary: "Cookie",
};

function unavailable(status: number) {
  return Response.json({ error: "Group tracking unavailable." }, { status, headers });
}

export async function GET() {
  try {
    const user = await getSessionUser();
    if (!user?.isActive) return unavailable(401);
    if (!can(user.role, "view_reports") || !can(user.role, "view_all_leads") || !canSeeFinance(user.role)) {
      return unavailable(403);
    }

    // Use the existing P5 grant only. No new grants or service account fallback.
    const status = await driveStatus();
    if (status.mode !== "account" || status.account?.trim().toLowerCase() !== groupMailbox) {
      return unavailable(503);
    }
    const drive = await openDrive();
    if (!drive) return unavailable(503);
    return Response.json(await readGroupSource(drive), { headers });
  } catch {
    // Never send provider errors, spreadsheet metadata or session details to the browser.
    return unavailable(503);
  }
}
