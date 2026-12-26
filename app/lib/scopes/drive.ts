/**
 * Client folders in Google Drive (owner, 29 November 2026). Server only.
 *
 * "I would prefer files to be saved to our drive and a link to the client
 * folder from the site where appropriate so we can access rather than filling
 * up our site storage with files."
 *
 * One folder per scope project, inside the team's "Client Projects" folder.
 * The folder is found before it is made: the one this site made earlier, then
 * a folder a person already made for the same client and address, and only
 * then a new one. Each file is copied once, and the copy counts only when
 * Drive reports the same size and SHA-256 as the file the site holds.
 *
 * P5_DRIVE_CLIENT_FOLDERS=off turns all of it off. The site's own copy of a
 * file is released only when P5_DRIVE_RELEASE_SITE_COPY=on, and only after
 * the Drive copy is verified; a released file is read back from Drive.
 *
 * Nothing here throws into a caller that is serving a visitor.
 */

import { Client } from "@replit/object-storage";

import { isMissingRelation, query, queryOne } from "../db.ts";
import { decryptSecret, encryptSecret, isTokenKeyConfigured } from "../finance/crypto.ts";
import {
  driveCreateFolder,
  driveDownload,
  driveFolderIdFrom,
  driveFolderUrl,
  driveFolders,
  driveGet,
  namedAccess,
  driveLabelled,
  driveOAuthConfigured,
  driveProblem,
  driveServiceAccountConfigured,
  driveUpload,
  DRIVE_FOLDER_MIME,
  sha256Hex,
  tokenFromRefresh,
  tokenFromServiceAccount,
  type Drive,
  type DriveFile,
  type Fetcher,
} from "../integrations/google-drive.ts";
import { getProject, logEvent, type AssetRow, type ProjectRow } from "./store.ts";

/** The team's "01. Client Projects" folder. P5_DRIVE_CLIENTS_FOLDER names another. */
export const DEFAULT_CLIENTS_FOLDER = "1IDMqrevSyOiQcVMAJECH3MR4gC0RcnBw";
const PROJECT_LABEL = "p5ScopeProject";
const ASSET_LABEL = "p5ScopeAsset";

type Env = Readonly<Record<string, string | undefined>>;

export function clientFoldersOn(env: Env = process.env): boolean {
  return env.P5_DRIVE_CLIENT_FOLDERS !== "off";
}

export function releasesSiteCopy(env: Env = process.env): boolean {
  return env.P5_DRIVE_RELEASE_SITE_COPY === "on";
}

export function clientsFolderId(env: Env = process.env): string {
  return driveFolderIdFrom(env.P5_DRIVE_CLIENTS_FOLDER ?? "") ?? DEFAULT_CLIENTS_FOLDER;
}

/** A query against the new tables that answers "nothing" until the migration has run. */
async function soft<T>(run: () => Promise<T>, fallback: T): Promise<T> {
  try {
    return await run();
  } catch (error) {
    if (isMissingRelation(error)) return fallback;
    throw error;
  }
}

// ---------------------------------------------------------------------------
// The connection
// ---------------------------------------------------------------------------

export type DriveStatus = {
  on: boolean;
  /** Absence of a saved account is meaningful only after a successful lookup. */
  storageError?: boolean;
  /** How the site signs in, or null when it cannot. */
  mode: "account" | "service" | null;
  account: string | null;
  /** Whether an administrator could connect an account right now. */
  canConnect: boolean;
  parentUrl: string;
};

type ConnectionRow = { refresh_cipher: string; account_email: string | null };

async function connection(): Promise<ConnectionRow | null> {
  return soft(() => queryOne<ConnectionRow>("SELECT refresh_cipher, account_email FROM drive_connection WHERE id = 1"), null);
}

export async function driveStatus(env: Env = process.env): Promise<DriveStatus> {
  // Read metadata only. Do not offer to replace a grant if the database or
  // migration is unavailable, or silently fall back to a different identity.
  let row: Pick<ConnectionRow, "account_email"> | null = null;
  if (clientFoldersOn(env)) {
    try {
      row = await queryOne<Pick<ConnectionRow, "account_email">>(
        "SELECT account_email FROM drive_connection WHERE id = 1",
      );
    } catch {
      return {
        on: true, mode: null, account: null, canConnect: false, storageError: true,
        parentUrl: driveFolderUrl(clientsFolderId(env)),
      };
    }
  }
  const mode = row ? "account" : driveServiceAccountConfigured(env) ? "service" : null;
  return {
    on: clientFoldersOn(env),
    mode: clientFoldersOn(env) ? mode : null,
    account: row?.account_email ?? (mode === "service" ? env.P5_DRIVE_IMPERSONATE?.trim() || "service account" : null),
    canConnect: driveOAuthConfigured(env) && isTokenKeyConfigured(),
    parentUrl: driveFolderUrl(clientsFolderId(env)),
  };
}

export async function saveDriveConnection(refreshToken: string, email: string | null, userId: number | null): Promise<void> {
  await query(
    `INSERT INTO drive_connection (id, refresh_cipher, account_email, connected_by)
     VALUES (1, $1, $2, $3)
     ON CONFLICT (id) DO UPDATE SET refresh_cipher = EXCLUDED.refresh_cipher, account_email = EXCLUDED.account_email,
       connected_by = EXCLUDED.connected_by, connected_at = now(), updated_at = now()`,
    [encryptSecret(refreshToken), email, userId],
  );
  cached = null;
}

type Session = { key:string;token:string;until:number };
let cached:Session|null=null;
let loading:{key:string;value:Promise<string>}|null=null;

/** Coalesce renewals, keyed to the saved encrypted grant. A reconnect on another
 * worker invalidates this worker’s token on the next read. */
export async function openDrive(fetcher: Fetcher = fetch, env: Env = process.env): Promise<Drive | null> {
  if (!clientFoldersOn(env)) return null;
  const row=await connection();
  if(!row&&!driveServiceAccountConfigured(env)){
    cached=null;
    return null;
  }
  const real=fetcher===fetch&&env===process.env;
  const key=row?.refresh_cipher??"service";
  const obtain=async()=>{
    const got=row?await tokenFromRefresh(decryptSecret(row.refresh_cipher),fetcher,env):await tokenFromServiceAccount(fetcher,env);
    if(real)cached={token:got.token,key,until:Date.now()+Math.max(0,got.expiresIn-120)*1000};
    return got.token;
  };
  async function session(rejected?:string):Promise<string>{
    if(!real)return obtain();
    if(cached?.key===key&&cached.until>Date.now()&&cached.token!==rejected)return cached.token;
    if(loading?.key===key)return loading.value;
    if(cached?.token===rejected)cached=null;
    const value=obtain();
    loading={key,value};
    try{return await value}
    finally{if(loading?.value===value)loading=null}
  }
  return {token:await session(),fetcher,renew:async rejected=>{
    const current=await connection();
    if((current?.refresh_cipher??"service")!==key)throw new Error("Google Drive connection changed. Reload and retry.");
    return session(rejected);
  }};
}

// ---------------------------------------------------------------------------
// The folder
// ---------------------------------------------------------------------------

const clean = (s: string) => s.replace(/[\\/:*?"<>|\u0000-\u001f]/g, " ").replace(/\s+/g, " ").trim();

/** "2002 Primrose Dr, Nampa" from a full address. */
export function shortAddress(address: string | null): string {
  const parts = (address ?? "").split(",").map((part) => part.trim()).filter(Boolean);
  return clean(parts.slice(0, 2).join(", "));
}

/** The folder name, in the form the team already uses: "Nelson - Major Remodel - 2002 Primrose Dr, Nampa". */
export function clientFolderName(p: Pick<ProjectRow, "id" | "title" | "client_first_name" | "client_last_name" | "project_address">): string {
  const last = clean(p.client_last_name ?? "");
  const who = last || clean(p.client_first_name ?? "");
  let what = clean(p.title ?? "");
  // A title that is only the client's name, or starts with it, would say the name twice.
  for (const name of [`${p.client_first_name ?? ""} ${p.client_last_name ?? ""}`, p.client_last_name ?? "", p.client_first_name ?? ""]) {
    const n = clean(name);
    if (n && what.toLowerCase().startsWith(n.toLowerCase())) what = what.slice(n.length).replace(/^[\s,:;-]+/, "");
  }
  const where = shortAddress(p.project_address);
  if (where && what.toLowerCase().includes(where.toLowerCase())) what = clean(what.replace(new RegExp(where.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i"), "")).replace(/[\s,:;-]+$/, "");
  const name = [who, what, where].filter(Boolean).join(" - ").slice(0, 140).trim();
  return name || `Project ${p.id}`;
}

/**
 * A folder a person already made for this client, or null.
 *
 * It must be the only folder that opens with the client's last name AND names
 * the street number and street of the project. One of the two is never
 * enough: two Nelsons, or two jobs on one street, would share a folder.
 */
export function matchExistingFolder(
  p: Pick<ProjectRow, "client_last_name" | "project_address">,
  folders: readonly Pick<DriveFile, "id" | "name">[],
  taken: ReadonlySet<string> = new Set(),
): Pick<DriveFile, "id" | "name"> | null {
  const last = clean(p.client_last_name ?? "").toLowerCase();
  const street = /^\s*(\d+[a-z]?)\s+(?:[nsew]\.?\s+|north\s+|south\s+|east\s+|west\s+)?([a-z0-9]+)/i.exec(p.project_address ?? "");
  if (last.length < 2 || !street) return null;
  const number = street[1].toLowerCase();
  const word = street[2].toLowerCase();
  const hits = folders.filter((folder) => {
    if (taken.has(folder.id)) return false;
    const name = folder.name.toLowerCase();
    if (!new RegExp(`^${last.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`).test(name)) return false;
    const tokens = name.split(/[^a-z0-9]+/);
    return tokens.includes(number) && tokens.includes(word);
  });
  return hits.length === 1 ? hits[0] : null;
}

export type ClientFolder = { id: string; name: string; url: string; source: "created" | "matched" | "linked" };
type FolderRow = { project_id: number; folder_id: string; folder_name: string; source: ClientFolder["source"] };

const asFolder = (row: FolderRow): ClientFolder => ({ id: row.folder_id, name: row.folder_name, url: driveFolderUrl(row.folder_id), source: row.source });

/** The folder the site already knows for a project. Never calls Google. */
export async function clientFolder(projectId: number): Promise<ClientFolder | null> {
  const row = await soft(
    () => queryOne<FolderRow>("SELECT project_id::int, folder_id, folder_name, source FROM scope_drive_folder WHERE project_id = $1", [projectId]),
    null,
  );
  return row ? asFolder(row) : null;
}

/** The folders of several projects at once, for a page that lists projects. */
export async function clientFolders(projectIds: readonly number[]): Promise<Map<number, ClientFolder>> {
  if (!projectIds.length) return new Map();
  const rows = await soft(
    () => query<FolderRow>("SELECT project_id::int, folder_id, folder_name, source FROM scope_drive_folder WHERE project_id = ANY($1::bigint[])", [projectIds]),
    [] as FolderRow[],
  );
  return new Map(rows.map((row) => [row.project_id, asFolder(row)]));
}

async function saveFolder(projectId: number, folder: Pick<DriveFile, "id" | "name">, source: ClientFolder["source"], userId: number | null): Promise<ClientFolder> {
  await query(
    `INSERT INTO scope_drive_folder (project_id, folder_id, folder_name, source, set_by)
     VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (project_id) DO UPDATE SET folder_id = EXCLUDED.folder_id, folder_name = EXCLUDED.folder_name,
       source = EXCLUDED.source, set_by = EXCLUDED.set_by, updated_at = now()`,
    [projectId, folder.id, folder.name, source, userId],
  );
  return { id: folder.id, name: folder.name, url: driveFolderUrl(folder.id), source };
}

const usable = (file: DriveFile | null): file is DriveFile => Boolean(file && !file.trashed && file.mimeType === DRIVE_FOLDER_MIME);

/** Two requests for one project must not make two folders. */
const making = new Map<number, Promise<ClientFolder>>();

/** Find the project's folder or make it. Safe to call any number of times. */
export async function ensureClientFolder(drive: Drive, p: ProjectRow, env: Env = process.env): Promise<ClientFolder> {
  const running = making.get(p.id);
  if (running) return running;
  const work = (async () => {
    const known = await clientFolder(p.id);
    if (known && usable(await driveGet(drive, known.id))) return known;
    const parent = clientsFolderId(env);
    if (!namedAccess(await driveGet(drive, parent))) throw Error("Drive setup paused. Check client folder sharing.");
    // 1. The folder this site made before (its record here was lost, or another server made it a moment ago).
    const mine = await driveLabelled(drive, parent, PROJECT_LABEL, String(p.id));
    const own = mine.filter(usable).at(-1);
    if (own) return saveFolder(p.id, own, "created", null);
    // 2. A folder a person already made for this client and address.
    const takenRows = await query<{ folder_id: string }>("SELECT folder_id FROM scope_drive_folder WHERE project_id <> $1", [p.id]);
    const match = matchExistingFolder(p, await driveFolders(drive, parent), new Set(takenRows.map((row) => row.folder_id)));
    if (match) {
      const folder = await saveFolder(p.id, match, "matched", null);
      await logEvent(p.id, "drive_folder_matched", { folderId: match.id, name: match.name }, null).catch(() => undefined);
      return folder;
    }
    // 3. A new one.
    const made = await driveCreateFolder(drive, parent, clientFolderName(p), { [PROJECT_LABEL]: String(p.id) });
    // Another server may have made one in the same moment: everyone keeps the oldest.
    const all = (await driveLabelled(drive, parent, PROJECT_LABEL, String(p.id))).filter(usable);
    const keep = all.at(-1) ?? made;
    const folder = await saveFolder(p.id, keep, "created", null);
    await logEvent(p.id, "drive_folder_created", { folderId: keep.id, name: keep.name }, null).catch(() => undefined);
    return folder;
  })();
  making.set(p.id, work);
  try {
    return await work;
  } finally {
    making.delete(p.id);
  }
}

/**
 * The project's folder, made now if it has to be, or null when Drive cannot
 * be used. For a caller that wants the link before the files are copied
 * (the "Files added" email). Never throws.
 */
export async function clientFolderNow(projectId: number, fetcher: Fetcher = fetch): Promise<ClientFolder | null> {
  try {
    const drive = await openDrive(fetcher);
    const project = drive ? await getProject(projectId) : null;
    if (!drive || !project) return clientFolder(projectId);
    return await ensureClientFolder(drive, project);
  } catch {
    return clientFolder(projectId).catch(() => null);
  }
}

/** A person names the folder: a pasted link or id. Later files go there; files already copied stay where they are. */
export async function linkClientFolder(projectId: number, input: string, userId: number | null, fetcher: Fetcher = fetch): Promise<ClientFolder> {
  const id = driveFolderIdFrom(input);
  if (!id) throw new Error("Paste the link to a Google Drive folder.");
  const drive = await openDrive(fetcher);
  if (!drive) throw new Error("Google Drive is not connected.");
  const file = await driveGet(drive, id);
  if (!usable(file)) throw new Error("That is not a folder the connected Google account can open.");
  const folder = await saveFolder(projectId, file, "linked", userId);
  await logEvent(projectId, "drive_folder_linked", { folderId: file.id, name: file.name }, userId).catch(() => undefined);
  return folder;
}

// ---------------------------------------------------------------------------
// The files
// ---------------------------------------------------------------------------

export type DriveCopy = { asset_id: number; status: "pending" | "sent" | "failed" | "skipped"; file_id: string | null; verified: boolean; released_at: Date | null; error: string | null };

export async function driveCopies(projectId: number): Promise<DriveCopy[]> {
  return soft(
    () =>
      query<DriveCopy>(
        `SELECT d.asset_id::int, d.status, d.file_id, d.verified, d.released_at, d.error
           FROM scope_asset_drive d JOIN scope_asset a ON a.id = d.asset_id WHERE a.project_id = $1`,
        [projectId],
      ),
    [] as DriveCopy[],
  );
}

async function saveCopy(assetId: number, r: { status: DriveCopy["status"]; fileId?: string | null; folderId?: string | null; verified?: boolean; error?: string | null }): Promise<void> {
  await query(
    `INSERT INTO scope_asset_drive (asset_id, status, file_id, folder_id, verified, error, attempts)
     VALUES ($1, $2, $3, $4, $5, $6, 1)
     ON CONFLICT (asset_id) DO UPDATE SET status = EXCLUDED.status,
       file_id = COALESCE(EXCLUDED.file_id, scope_asset_drive.file_id),
       folder_id = COALESCE(EXCLUDED.folder_id, scope_asset_drive.folder_id),
       verified = EXCLUDED.verified OR scope_asset_drive.verified,
       error = EXCLUDED.error, attempts = scope_asset_drive.attempts + 1, updated_at = now()`,
    [assetId, r.status, r.fileId ?? null, r.folderId ?? null, r.verified ?? false, r.error ?? null],
  );
}

/** Drive's record matches the file the site holds: same size, same SHA-256. */
export function sameFile(file: Pick<DriveFile, "size" | "sha256Checksum">, asset: { sha256: string | null; size: number | null }): boolean {
  if (!asset.sha256 || !file.sha256Checksum) return false;
  if (asset.size !== null && Number(file.size) !== asset.size) return false;
  return file.sha256Checksum.toLowerCase() === asset.sha256.toLowerCase();
}

export type DriveSummary = { sent: number; failed: number; waiting: number; released: number; folder: ClientFolder | null; note: string | null };

type Storage = { data: Buffer | null; storage_bucket: string | null; storage_key: string | null; mime_type: string | null; file_name: string | null; sha256: string | null; size_bytes: string | number | null };

/**
 * Copy every file that is not yet in the client folder. Safe to run at any
 * time and any number of times: a file already there (found by its label) is
 * recorded, not uploaded again.
 */
export async function syncProjectToDrive(
  projectId: number,
  opts: {
    assets: readonly AssetRow[];
    /** The site's own bytes for a file. */
    read: (assetId: number) => Promise<{ row: Storage; data: Buffer }>;
    deadline?: number;
    fetcher?: Fetcher;
    env?: Env;
  },
): Promise<DriveSummary> {
  const env = opts.env ?? process.env;
  const summary: DriveSummary = { sent: 0, failed: 0, waiting: 0, released: 0, folder: await clientFolder(projectId).catch(() => null), note: null };
  if (!clientFoldersOn(env) || !opts.assets.length) return summary;
  // Until migration 033 has run there is nowhere to record a copy, so nothing is copied.
  if (!(await soft(() => queryOne("SELECT 1 FROM scope_asset_drive LIMIT 1").then(() => true), false))) return summary;
  const copies = new Map((await driveCopies(projectId)).map((copy) => [copy.asset_id, copy]));
  const todo = opts.assets.filter((a) => copies.get(a.id)?.status !== "sent");
  let drive: Drive | null = null;
  try {
    drive = await openDrive(opts.fetcher ?? fetch, env);
  } catch (error) {
    summary.note = driveProblem(error);
  }
  if (!drive) {
    summary.waiting = todo.length;
    summary.note ??= "Google Drive is not connected.";
    return summary;
  }
  if (todo.length) {
    const project = await getProject(projectId);
    if (!project) return summary;
    let folder: ClientFolder;
    try {
      folder = await ensureClientFolder(drive, project, env);
      const target = await driveGet(drive, folder.id);
      if (!namedAccess(target)) throw Error("Drive upload paused. Verify named access on the project folder.");
      summary.folder = folder;
    } catch (error) {
      summary.waiting = todo.length;
      summary.note = driveProblem(error);
      return summary;
    }
    const deadline = opts.deadline ?? Date.now() + 200_000;
    for (const a of todo) {
      if (Date.now() > deadline) {
        summary.waiting++;
        continue;
      }
      try {
        const expected = { sha256: a.sha256 ?? null, size: a.size_bytes === null || a.size_bytes === undefined ? null : Number(a.size_bytes) };
        // Already there from a run that stopped before it was recorded?
        let file = (await driveLabelled(drive, folder.id, ASSET_LABEL, String(a.id))).find((f) => sameFile(f, expected)) ?? null;
        if (!file) {
          const { row, data } = await opts.read(a.id);
          file = await driveUpload(drive, folder.id, {
            name: clean(a.file_name || a.label || `file-${a.id}`).slice(0, 180) || `file-${a.id}`,
            mime: row.mime_type || "application/octet-stream",
            data,
            appProperties: { [ASSET_LABEL]: String(a.id), [PROJECT_LABEL]: String(projectId) },
          });
          if (!expected.sha256) expected.sha256 = sha256Hex(data);
          if (expected.size === null) expected.size = data.length;
        }
        if (!sameFile(file, expected)) {
          summary.failed++;
          await saveCopy(a.id, { status: "failed", fileId: file.id, folderId: folder.id, error: "The copy in Google Drive did not match the file. It will be sent again." });
          continue;
        }
        await saveCopy(a.id, { status: "sent", fileId: file.id, folderId: folder.id, verified: true });
        copies.set(a.id, { asset_id: a.id, status: "sent", file_id: file.id, verified: true, released_at: null, error: null });
        summary.sent++;
      } catch (error) {
        summary.failed++;
        summary.note = driveProblem(error);
        await saveCopy(a.id, { status: "failed", error: summary.note }).catch(() => undefined);
      }
    }
  }
  if (releasesSiteCopy(env)) {
    for (const a of opts.assets) {
      const copy = copies.get(a.id);
      if (copy?.status === "sent" && copy.verified && copy.file_id && !copy.released_at) {
        if (await releaseSiteCopy(projectId, a.id).catch(() => false)) summary.released++;
      }
    }
  }
  return summary;
}

/**
 * Let go of the site's own copy of a file whose Drive copy is verified.
 * The row, its name, size and checksum stay; only the bytes go.
 */
export async function releaseSiteCopy(projectId: number, assetId: number): Promise<boolean> {
  const row = await queryOne<{ storage_bucket: string | null; storage_key: string | null; has_data: boolean }>(
    `SELECT a.storage_bucket, a.storage_key, a.data IS NOT NULL AS has_data
       FROM scope_asset a JOIN scope_asset_drive d ON d.asset_id = a.id
      WHERE a.id = $1 AND a.project_id = $2 AND d.status = 'sent' AND d.verified AND d.file_id IS NOT NULL AND a.sha256 IS NOT NULL`,
    [assetId, projectId],
  );
  if (!row) return false;
  if (!row.has_data && !row.storage_key) {
    await query("UPDATE scope_asset_drive SET released_at = COALESCE(released_at, now()) WHERE asset_id = $1", [assetId]);
    return false;
  }
  await query("UPDATE scope_asset SET data = NULL, storage_bucket = NULL, storage_key = NULL WHERE id = $1", [assetId]);
  await query("UPDATE scope_asset_drive SET released_at = now() WHERE asset_id = $1", [assetId]);
  if (row.storage_key && row.storage_bucket) {
    // The same bytes added twice share one stored object: it goes when the last file using it does.
    const others = await queryOne<{ n: number }>("SELECT count(*)::int AS n FROM scope_asset WHERE storage_key = $1 AND storage_bucket = $2", [row.storage_key, row.storage_bucket]);
    if (!others?.n) await new Client({ bucketId: row.storage_bucket }).delete(row.storage_key).catch(() => undefined);
  }
  return true;
}

/** The bytes of a file whose site copy was released, read back from Drive and checked. */
export async function bytesFromDrive(assetId: number, expected: { sha256: string | null; size: number | null }, fetcher: Fetcher = fetch): Promise<Buffer | null> {
  const copy = await soft(
    () => queryOne<{ file_id: string | null }>("SELECT file_id FROM scope_asset_drive WHERE asset_id = $1 AND status = 'sent' AND verified", [assetId]),
    null,
  );
  if (!copy?.file_id) return null;
  const drive = await openDrive(fetcher);
  if (!drive) throw new Error("This file is kept in Google Drive, and Google Drive is not connected.");
  let data: Buffer;
  try {
    data = await driveDownload(drive, copy.file_id);
  } catch (error) {
    throw new Error(`This file is kept in Google Drive. ${driveProblem(error)}`);
  }
  if (expected.sha256 && sha256Hex(data) !== expected.sha256) throw new Error("Saved file verification failed.");
  if (expected.size !== null && data.length !== expected.size) throw new Error("Saved file verification failed.");
  return data;
}
