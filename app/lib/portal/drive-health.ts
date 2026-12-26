import { driveGet, type Fetcher } from "../integrations/google-drive.ts";
import { clientsFolderId, openDrive } from "../scopes/drive.ts";
import { checkParent, failureCode } from "./drive-check.ts";
import { portalRoot } from "./files.ts";

// Only a signed-in administrator can request this probe from System health.
// Renew access from the saved grant rather than trusting an in-memory token.
// Read the two parent folders only. Never write a test file, inspect client
// documents, change permissions, or link folders to a project here.
export async function checkDriveFolders(fetcher: Fetcher = fetch) {
  const deadline = AbortSignal.timeout(10_000);
  const fresh: Fetcher = (input, init) => fetcher(input, {
    ...init,
    signal: deadline,
    cache: "no-store",
    redirect: "error",
  });
  try {
    const drive = await openDrive(fresh);
    if (!drive) return { portal: "missing", archive: "missing" };
    const archive = clientsFolderId();
    if (archive === portalRoot) return { portal: "same-folder", archive: "same-folder" };
    const inspect = async (id: string) => {
      try {
        return checkParent(await driveGet(drive, id), id);
      } catch (e) {
        return failureCode(e, "folder");
      }
    };
    const [portal, internal] = await Promise.all([inspect(portalRoot), inspect(archive)]);
    return { portal, archive: internal };
  } catch (e) {
    const issue = failureCode(e, "refresh");
    return { portal: issue, archive: issue };
  }
}
