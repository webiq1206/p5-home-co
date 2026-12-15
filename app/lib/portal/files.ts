import { queryOne } from "../db.ts";
import { openDrive } from "../scopes/drive.ts";
import {
  driveDownload,
  labelPortalFolder,
  driveCreateFolder,
  driveLabelled,
  namedAccess,
  driveFolders,
  driveGet,
  driveList,
  DRIVE_FOLDER_MIME,
  type DriveFile,
  type Drive,
} from "../integrations/google-drive.ts";
import sharp from "sharp";
import { digest } from "./policy.ts";
// Separate owner-only parent created for client publication. Never use the scope archive.
export const portalRoot = "1oAzBSQWrcuyXa9rLPBF4zkKslJMNIeEG";
export const albums = ["Client Photos", "Client Documents"] as const;
export type PublishedFile = { name: string; key: string; photo: boolean };
export function validFile(f: DriveFile, folder: string, photo: boolean) {
  return (
    namedAccess(f) &&
    f.parents?.length === 1 &&
    f.parents[0] === folder &&
    Number(f.size) > 0 &&
    Number(f.size) <= 32000000 &&
    (photo
      ? [
          "image/jpeg",
          "image/png",
          "image/webp",
          "image/avif",
          "image/heic",
          "image/heif",
        ].includes(f.mimeType ?? "")
      : f.mimeType === "application/pdf")
  );
}
export async function verifyRoot(drive: Drive, id: string, project: number) {
  const root = await driveGet(drive, id);
  if (
    !root ||
    !namedAccess(root) ||
    !namedAccess(await driveGet(drive, portalRoot)) ||
    root.appProperties?.p5PortalProject !== String(project) ||
    root.mimeType !== DRIVE_FOLDER_MIME ||
    root.parents?.length !== 1 ||
    root.parents[0] !== portalRoot
  )
    return null;
  const collision = await queryOne(
    `SELECT 1 FROM scope_drive_folder d JOIN scope_project s ON s.id=d.project_id JOIN p5_project p ON p.id=$2 WHERE d.folder_id=$1 AND (s.qbo_project_id IS DISTINCT FROM p.qbo_customer_id OR s.qbo_project_id IS NULL) LIMIT 1`,
    [id, project],
  );
  if (collision) return null;
  return root;
}
export async function foldersFor(drive: Drive, id: string) {
  const dirs = await driveFolders(drive, id);
  return albums.map((name) => {
    const matches = dirs.filter(
      (d) => d.name === name && !d.trashed && d.parents?.[0] === id,
    );
    if (matches.length > 1 || (matches.length && !namedAccess(matches[0])))
      throw Error("Check private client folders");
    return matches[0]?.id;
  });
}
export async function sharedFiles(
  project: number,
  photo: boolean,
  key?: string,
) {
  const row = await queryOne<{ drive_root: string | null }>(
    "SELECT drive_root FROM portal_publication WHERE project_id=$1",
    [project],
  );
  if (!row?.drive_root) return null;
  const drive = await openDrive();
  if (!drive || !(await verifyRoot(drive, row.drive_root, project)))
    throw Error("Folder unavailable");
  const folder = (await foldersFor(drive, row.drive_root))[photo ? 0 : 1];
  if (!folder) return null;
  const files = (await driveList(drive, folder, "", 10000)).filter((f) =>
    validFile(f, folder, photo),
  );
  const fileKey = (f: DriveFile) =>
    digest(project, folder, f.id, f.sha256Checksum);
  if (!key)
    return {
      items: files.map((f) => ({ name: f.name, key: fileKey(f), photo })),
    };
  const file = files.find((f) => fileKey(f) === key);
  if (!file) return null;
  const current = await driveGet(drive, file.id);
  if (
    !current ||
    !validFile(current, folder, photo) ||
    fileKey(current) !== key
  )
    return null;
  return { file: current, drive };
}
export async function fileBytes(file: DriveFile, drive: Drive, thumb: boolean) {
  let bytes: Buffer = await driveDownload(drive, file.id);
  if (bytes.length !== Number(file.size) || bytes.length > 32000000)
    throw Error();
  if (file.mimeType === "application/pdf") {
    if (bytes.subarray(0, 5).toString() !== "%PDF-") throw Error();
    return bytes;
  }
  if (["image/heic", "image/heif"].includes(file.mimeType ?? "")) {
    // @ts-expect-error heic-convert does not ship type declarations.
    const convert = (await import("heic-convert")).default;
    bytes = Buffer.from(
      await convert({ buffer: bytes, format: "JPEG", quality: 0.9 }),
    );
  }
  return sharp(bytes, { limitInputPixels: 64000000 })
    .rotate()
    .resize({ width: thumb ? 640 : 2200, withoutEnlargement: true })
    .jpeg({ quality: 84 })
    .toBuffer();
}

/** Staff activation uses the immutable registry key. Never auto-match by title or address. */
export async function preparePortalDrive(id: number, p5Id: string) {
  const drive = await openDrive();
  if (!drive || !namedAccess(await driveGet(drive, portalRoot)))
    throw Error("Check portal parent");
  const label = "p5PortalProject";
  const matches = await driveLabelled(drive, portalRoot, label, String(id));
  if (matches.length > 1) throw Error("Duplicate project");
  const root =
    matches[0] ??
    (await claimEmptyFolder(drive, id, p5Id)) ??
    (await driveCreateFolder(drive, portalRoot, p5Id, { [label]: String(id) }));
  if (!(await verifyRoot(drive, root.id, id)))
    throw Error("Check project folder");
  const existing = await foldersFor(drive, root.id);
  for (const [i, name] of albums.entries())
    if (!existing[i])
      await driveCreateFolder(drive, root.id, name, {
        p5ClientPublication: p5Id,
      });
  if (!(await foldersFor(drive, root.id)).every(Boolean))
    throw Error("Missing client folders");
  return root.id;
}

export function privateDirectory(file: DriveFile, parent: string) {
  return (
    !file.trashed &&
    file.ownedByMe === true &&
    file.shared === false &&
    file.capabilities?.canAddChildren === true &&
    file.parents?.length === 1 &&
    file.parents[0] === parent &&
    file.mimeType === DRIVE_FOLDER_MIME
  );
}

// The offline setup creates a private, empty pair of folders. Never match
// clients by a person's name. Reject duplicate numbers and existing content.
export async function claimEmptyFolder(
  drive: Drive,
  id: number,
  p5Id: string,
  found?: DriveFile[],
) {
  const matches = (found ?? (await driveFolders(drive, portalRoot))).filter(
    (f) => f.name === p5Id,
  );
  if (!matches.length) return null;
  const root = matches[0];
  if (
    matches.length !== 1 ||
    !privateDirectory(root, portalRoot) ||
    !/^P5-\d{4}-\d{4,}$/.test(p5Id) ||
    (root.appProperties?.p5PortalProject &&
      root.appProperties.p5PortalProject !== String(id))
  )
    throw Error("Check project folder");
  const children = await driveList(drive, root.id, "", 3);
  if (
    children.length !== 2 ||
    !albums.every((name) =>
      children.some((c) => c.name === name && privateDirectory(c, root.id)),
    )
  )
    throw Error("Check client folders");
  const contents = await Promise.all(
    children.map((c) => driveList(drive, c.id, "", 1)),
  );
  if (contents.some((list) => list.length))
    throw Error("Only empty folders can be linked automatically");
  return root.appProperties?.p5PortalProject
    ? root
    : labelPortalFolder(drive, root.id, id);
}
