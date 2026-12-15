import {
  driveGet,
  namedAccess,
  tokenFromRefresh,
  DRIVE_FOLDER_MIME,
  type DriveFile,
} from "../integrations/google-drive.ts";
import { portalRoot } from "./files.ts";
import { encryptSecret, decryptSecret } from "../finance/crypto.ts";
import { query, queryOne } from "../db.ts";
import { saveDriveConnection, clientFoldersOn } from "../scopes/drive.ts";
import { linkEmptyProjects } from "./stage.ts";

export const ownerMailbox = "hello@p5homeco.com";
type Phase = "exchange" | "refresh" | "folder" | "storage";
export function failureCode(error: unknown, phase: Phase) {
  const e = error as {
    reason?: unknown;
    status?: number;
    name?: string;
    message?: string;
  };
  const reason = String(e?.reason || "");
  if (phase === "storage") return "storage";
  if (
    ["SERVICE_DISABLED", "accessNotConfigured", "serviceDisabled"].includes(
      reason,
    )
  )
    return "api-disabled";
  if (
    [
      "domainPolicy",
      "admin_policy_enforced",
      "ORG_RESTRICTION_VIOLATION",
    ].includes(reason)
  )
    return "policy";
  if (
    [
      "scope",
      "insufficientPermissions",
      "ACCESS_TOKEN_SCOPE_INSUFFICIENT",
    ].includes(reason)
  )
    return "scope";
  if (reason === "no_refresh_token") return "offline";
  if (["invalid_client", "unauthorized_client"].includes(reason))
    return "client";
  if (reason === "invalid_grant")
    return phase === "exchange" ? "code" : "grant";
  if (e?.status === 429 || e?.status === 503 || e?.name === "TimeoutError")
    return "busy";
  if (e?.status === 403) return "access";
  return phase;
}
export function checkParent(root: DriveFile | null) {
  if (
    !root ||
    root.id !== portalRoot ||
    root.trashed ||
    root.mimeType !== DRIVE_FOLDER_MIME
  )
    return "no-folder";
  if (!namedAccess(root)) return "sharing";
  if (root.capabilities?.canAddChildren !== true) return "readonly";
  return null;
}
export async function pendingDrive(actor: number) {
  return queryOne<{ problem: string }>(
    `SELECT problem FROM drive_verification WHERE actor_id=$1 AND expires_at>now()`,
    [actor],
  );
}
async function forget(actor: number) {
  await query(
    `DELETE FROM drive_verification WHERE actor_id=$1 OR expires_at<=now()`,
    [actor],
  );
}
async function pending(actor: number, grant: string, problem: string) {
  await query(
    `INSERT INTO drive_verification(actor_id,encrypted_grant,problem,expires_at) VALUES($1,$2,$3,now()+interval '1 hour')
 ON CONFLICT(actor_id) DO UPDATE SET encrypted_grant=excluded.encrypted_grant,problem=excluded.problem,expires_at=excluded.expires_at`,
    [actor, encryptSecret(grant), problem],
  );
}
export async function reviewGrant(
  actor: number,
  fresh?: { refreshToken: string; accessToken?: string; email: string | null },
) {
  if (!clientFoldersOn()) return "off";
  let phase: Phase = "storage";
  let grant = "";
  try {
    if (fresh) {
      if (fresh.email?.trim().toLowerCase() !== ownerMailbox) return "account";
      grant = fresh.refreshToken;
      await forget(actor);
    } else {
      const item = await queryOne<{ encrypted_grant: string }>(
        "SELECT encrypted_grant FROM drive_verification WHERE actor_id=$1 AND expires_at>now()",
        [actor],
      );
      if (!item) {
        await forget(actor);
        return "expired";
      }
      grant = decryptSecret(item.encrypted_grant);
    }
    phase = "refresh";
    // Use the short-lived access token supplied by Google. A second token
    // exchange immediately after consent is unnecessary.
    const token = fresh?.accessToken || (await tokenFromRefresh(grant)).token;
    phase = "folder";
    const folder = await driveGet({ token, fetcher: fetch }, portalRoot);
    const issue = checkParent(folder);
    if (issue) {
      if (fresh) await pending(actor, grant, issue);
      return issue;
    }
    phase = "storage";
    await saveDriveConnection(grant, ownerMailbox, actor);
    await forget(actor).catch(() => undefined);
  } catch (e) {
    const result = failureCode(e, phase);
    console.error("[drive] verification", phase, result);
    if (result === "grant" || result === "scope")
      await forget(actor).catch(() => undefined);
    else if (fresh && grant && phase !== "storage") {
      try {
        await pending(actor, grant, result);
      } catch {
        return "storage";
      }
    }
    return result;
  }
  try {
    const { skipped } = await linkEmptyProjects(actor);
    return skipped ? "review-folders" : "connected";
  } catch {
    return "review-folders";
  }
}
