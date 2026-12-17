/**
 * Google Drive, as far as the client folders need it. Server only.
 *
 * Two ways to sign in, tried in this order:
 *   1. The connected account (drive_connection): an administrator taps
 *      "Connect Google Drive" once and the site saves files as that person.
 *      This is the one that works for a folder in somebody's My Drive.
 *   2. A service account (P5_DRIVE_SERVICE_ACCOUNT, the account's JSON key;
 *      P5_DRIVE_IMPERSONATE names the person it acts as). A service account
 *      has no storage of its own, so alone it can only write to a shared drive.
 *
 * Every function takes the fetch it should use, so tests run against a fake
 * Drive and never reach Google.
 */

import { createHash, createSign, randomBytes } from "node:crypto";

export const DRIVE_SCOPE = "https://www.googleapis.com/auth/drive";
export const DRIVE_FOLDER_MIME = "application/vnd.google-apps.folder";
const API = "https://www.googleapis.com/drive/v3";
const UPLOAD = "https://www.googleapis.com/upload/drive/v3/files";
const TOKEN_URL = "https://oauth2.googleapis.com/token";
const AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth";
/** Drive wants every piece but the last to be a multiple of 256 KB. */
export const DRIVE_PIECE_BYTES = 32 * 1024 * 1024;

type Env = Readonly<Record<string, string | undefined>>;
export type Fetcher = typeof fetch;

export class DriveError extends Error {
  status: number;
  reason: string;
  constructor(status: number, reason: string, message: string) {
    super(message);
    this.status = status;
    this.reason = reason;
  }
}

/** A plain sentence for the person reading the project, whatever Google said. */
export function driveProblem(error: unknown): string {
  if (error instanceof DriveError) {
    if (error.reason === "storageQuotaExceeded") return "Google Drive has no room for this file. Check the connected account's storage.";
    if (error.status === 401 || error.reason === "invalid_grant") return "Google Drive needs to be connected again.";
    if (error.status === 404) return "The client folder in Google Drive could not be found.";
    if (error.status === 403) return "The connected Google account cannot write to the client folder.";
    return `Google Drive answered ${error.status}.`;
  }
  return (error as Error)?.message?.slice(0, 200) || "Google Drive could not be reached.";
}

export function driveFolderUrl(folderId: string): string {
  return `https://drive.google.com/drive/folders/${encodeURIComponent(folderId)}`;
}

/** The id inside a pasted folder link, or the id itself. Null when it is neither. */
export function driveFolderIdFrom(input: string): string | null {
  const text = input.trim();
  const fromLink = /\/folders\/([A-Za-z0-9_-]{10,})/.exec(text) ?? /[?&]id=([A-Za-z0-9_-]{10,})/.exec(text);
  if (fromLink) return fromLink[1];
  return /^[A-Za-z0-9_-]{10,}$/.test(text) ? text : null;
}

// ---------------------------------------------------------------------------
// Signing in
// ---------------------------------------------------------------------------

export function driveOAuthConfigured(env: Env = process.env): boolean {
  return Boolean(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET);
}

export function driveServiceAccountConfigured(env: Env = process.env): boolean {
  return Boolean(env.P5_DRIVE_SERVICE_ACCOUNT?.trim());
}

/** The consent screen for the Drive connection. `state` goes in a cookie. */
export function driveAuthorizeUrl(redirectUri: string, env: Env = process.env): { url: string; state: string } {
  const state = randomBytes(16).toString("base64url");
  const params = new URLSearchParams({
    client_id: env.GOOGLE_CLIENT_ID ?? "",
    redirect_uri: redirectUri,
    response_type: "code",
    scope: `${DRIVE_SCOPE} openid email`,
    // offline and consent together are what make Google return a refresh token every time.
    access_type: "offline",
    prompt: "consent",
    include_granted_scopes: "false",
    state,
  });
  return { url: `${AUTH_URL}?${params}`, state };
}

async function tokenCall(body: URLSearchParams, fetcher: Fetcher): Promise<Record<string, unknown>> {
  const res = await fetcher(TOKEN_URL, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body,
    signal: AbortSignal.timeout(20_000),
  });
  const out = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) throw new DriveError(res.status === 400 ? 401 : res.status, String(out.error ?? "token"), "Google did not accept the sign-in.");
  return out;
}

/** Exchange the code from the consent screen. Returns the refresh token and who signed in. */
export async function driveExchangeCode(
  code: string,
  redirectUri: string,
  fetcher: Fetcher = fetch,
  env: Env = process.env,
): Promise<{ refreshToken: string; email: string | null; accessToken?: string }> {
  const out = await tokenCall(
    new URLSearchParams({
      grant_type: "authorization_code",
      code,
      redirect_uri: redirectUri,
      client_id: env.GOOGLE_CLIENT_ID ?? "",
      client_secret: env.GOOGLE_CLIENT_SECRET ?? "",
    }),
    fetcher,
  );
  if (typeof out.refresh_token !== "string") throw new DriveError(400, "no_refresh_token", "Google did not return a lasting sign-in. Try connecting again.");
  if (typeof out.scope === "string" && !out.scope.split(" ").includes(DRIVE_SCOPE)) {
    throw new DriveError(403, "scope", "Google Drive access was not granted. Connect again and leave the Drive box ticked.");
  }
  let email: string | null = null;
  if (typeof out.id_token === "string") {
    try {
      const payload = JSON.parse(Buffer.from(out.id_token.split(".")[1] ?? "", "base64url").toString("utf8")) as { email?: unknown };
      if (typeof payload.email === "string") email = payload.email.toLowerCase();
    } catch {
      email = null;
    }
  }
  return { refreshToken: out.refresh_token, email, ...(typeof out.access_token === "string" ? { accessToken: out.access_token } : {}) };
}

export async function tokenFromRefresh(refreshToken: string, fetcher: Fetcher = fetch, env: Env = process.env): Promise<{ token: string; expiresIn: number }> {
  const out = await tokenCall(
    new URLSearchParams({
      grant_type: "refresh_token",
      refresh_token: refreshToken,
      client_id: env.GOOGLE_CLIENT_ID ?? "",
      client_secret: env.GOOGLE_CLIENT_SECRET ?? "",
    }),
    fetcher,
  );
  if (typeof out.access_token !== "string") throw new DriveError(401, "invalid_grant", "Google did not accept the saved sign-in.");
  return { token: out.access_token, expiresIn: Number(out.expires_in) || 3000 };
}

export async function tokenFromServiceAccount(fetcher: Fetcher = fetch, env: Env = process.env): Promise<{ token: string; expiresIn: number }> {
  let key: { client_email?: unknown; private_key?: unknown };
  try {
    key = JSON.parse(env.P5_DRIVE_SERVICE_ACCOUNT || "");
  } catch {
    throw new Error("The Drive service account key is not valid JSON.");
  }
  if (typeof key.client_email !== "string" || typeof key.private_key !== "string") throw new Error("The Drive service account key is incomplete.");
  const b64 = (value: string) => Buffer.from(value).toString("base64url");
  const now = Math.floor(Date.now() / 1000);
  const subject = env.P5_DRIVE_IMPERSONATE?.trim();
  const unsigned = `${b64(JSON.stringify({ alg: "RS256", typ: "JWT" }))}.${b64(
    JSON.stringify({ iss: key.client_email, scope: DRIVE_SCOPE, aud: TOKEN_URL, iat: now, exp: now + 3000, ...(subject ? { sub: subject } : {}) }),
  )}`;
  const assertion = `${unsigned}.${createSign("RSA-SHA256").update(unsigned).sign(key.private_key.replace(/\\n/g, "\n")).toString("base64url")}`;
  const out = await tokenCall(new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion }), fetcher);
  if (typeof out.access_token !== "string") throw new DriveError(401, "invalid_grant", "Google did not accept the Drive service account.");
  return { token: out.access_token, expiresIn: Number(out.expires_in) || 3000 };
}

// ---------------------------------------------------------------------------
// Files and folders
// ---------------------------------------------------------------------------

export type DriveFile = {
  id: string;
  name: string;
  mimeType?: string;
  size?: string;
  sha256Checksum?: string;
  trashed?: boolean;
  parents?: string[];
  shared?: boolean;
  permissions?: {type?:string;role?:string}[];
  ownedByMe?: boolean;
  capabilities?: {canAddChildren?:boolean};
  appProperties?: Record<string, string>;
};

const FIELDS = "id,name,mimeType,size,sha256Checksum,trashed,parents,appProperties,shared,permissions(type,role),ownedByMe,capabilities(canAddChildren)";

/** What every call needs: a token and the fetch to use. */
export type Drive = { token: string; fetcher: Fetcher; renew?:(rejected:string)=>Promise<string> };

async function call(drive: Drive, url: string | URL, init: RequestInit = {}, timeoutMs = 60_000): Promise<Response> {
  const read = ["GET","HEAD"].includes((init.method??"GET").toUpperCase());
  const fetchOnce=()=>drive.fetcher(url, {
    ...init,
    headers: { authorization: `Bearer ${drive.token}`, ...(init.headers as Record<string, string> | undefined) },
    signal: AbortSignal.timeout(timeoutMs),
  });
  const used=drive.token;
  let res=await fetchOnce();
  if(res.status===401&&drive.renew){
    // Refresh the credential for subsequent requests, but never repeat a file write.
    drive.token=await drive.renew(used);
    if(read)res=await fetchOnce();
  }else if(read&&[429,500,502,503,504].includes(res.status)){
    const delay=Number(res.headers.get("retry-after")??"1");
    if(Number.isFinite(delay)&&delay>=0&&delay<=5){
      await new Promise(resolve=>setTimeout(resolve,delay*1000));
      res=await fetchOnce();
    }
  }
  if (res.ok || res.status === 308) return res;
  const body = (await res.json().catch(() => ({}))) as { error?: { errors?: { reason?: string }[]; details?:{reason?:string}[]; message?: string } };
  throw new DriveError(res.status, body.error?.details?.find(d=>d.reason==="SERVICE_DISABLED")?.reason ?? body.error?.errors?.[0]?.reason ?? "", `Google Drive ${res.status}: ${(body.error?.message ?? "").slice(0, 200)}`);
}

const quote = (value: string) => `'${value.replace(/\\/g, "\\\\").replace(/'/g, "\\'")}'`;

export async function driveGet(drive: Drive, id: string): Promise<DriveFile | null> {
  try {
    const res = await call(drive, `${API}/files/${encodeURIComponent(id)}?fields=${FIELDS}&supportsAllDrives=true`);
    return (await res.json()) as DriveFile;
  } catch (e) {
    if (e instanceof DriveError && e.status === 404) return null;
    throw e;
  }
}

/** Everything directly inside a folder that matches, newest first. Trashed items never count. */
export async function driveList(drive: Drive, parentId: string, where: string, limit = 200): Promise<DriveFile[]> {
  const out: DriveFile[] = [];
  let pageToken = "";
  do {
    const url = new URL(`${API}/files`);
    url.searchParams.set("q", `${quote(parentId)} in parents and trashed = false${where ? ` and ${where}` : ""}`);
    url.searchParams.set("fields", `nextPageToken,files(${FIELDS})`);
    url.searchParams.set("pageSize", "200");
    url.searchParams.set("orderBy", "createdTime desc");
    url.searchParams.set("supportsAllDrives", "true");
    url.searchParams.set("includeItemsFromAllDrives", "true");
    if (pageToken) url.searchParams.set("pageToken", pageToken);
    const body = (await (await call(drive, url)).json()) as { files?: DriveFile[]; nextPageToken?: string };
    out.push(...(body.files ?? []));
    pageToken = body.nextPageToken ?? "";
  } while (pageToken && out.length < limit);
  return out;
}

export function driveFolders(drive: Drive, parentId: string): Promise<DriveFile[]> {
  return driveList(drive, parentId, `mimeType = ${quote(DRIVE_FOLDER_MIME)}`, 1000);
}

/** Items in a folder that carry one of this site's own labels. */
export function driveLabelled(drive: Drive, parentId: string, key: string, value: string): Promise<DriveFile[]> {
  return driveList(drive, parentId, `appProperties has { key=${quote(key)} and value=${quote(value)} }`);
}

export async function driveCreateFolder(drive: Drive, parentId: string, name: string, appProperties: Record<string, string>): Promise<DriveFile> {
  const res = await call(drive, `${API}/files?fields=${FIELDS}&supportsAllDrives=true`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ name, mimeType: DRIVE_FOLDER_MIME, parents: [parentId], appProperties }),
  });
  return (await res.json()) as DriveFile;
}

/**
 * Save a file into a folder, in pieces, and return Drive's record of it.
 * The caller compares the checksum; nothing here decides the copy is good.
 */
export async function driveUpload(
  drive: Drive,
  folderId: string,
  file: { name: string; mime: string; data: Buffer; appProperties: Record<string, string> },
  pieceBytes = DRIVE_PIECE_BYTES,
): Promise<DriveFile> {
  const start = await call(drive, `${UPLOAD}?uploadType=resumable&supportsAllDrives=true&fields=${FIELDS}`, {
    method: "POST",
    headers: {
      "content-type": "application/json; charset=UTF-8",
      "x-upload-content-type": file.mime,
      "x-upload-content-length": String(file.data.length),
    },
    body: JSON.stringify({ name: file.name, parents: [folderId], appProperties: file.appProperties }),
  });
  const session = start.headers.get("location");
  if (!session) throw new DriveError(502, "no_session", "Google Drive did not open an upload.");
  const total = file.data.length;
  if (total === 0) {
    const res = await call(drive, session, { method: "PUT", headers: { "content-length": "0", "content-range": "bytes */0" } });
    return (await res.json()) as DriveFile;
  }
  for (let from = 0; from < total; from += pieceBytes) {
    const to = Math.min(from + pieceBytes, total);
    const res = await call(
      drive,
      session,
      {
        method: "PUT",
        headers: { "content-type": file.mime, "content-range": `bytes ${from}-${to - 1}/${total}` },
        body: new Uint8Array(file.data.subarray(from, to)),
      },
      300_000,
    );
    if (to === total) {
      if (res.status === 308) throw new DriveError(502, "incomplete", "Google Drive did not finish the upload.");
      return (await res.json()) as DriveFile;
    }
    if (res.status !== 308) throw new DriveError(502, "early_finish", "Google Drive closed the upload early.");
  }
  throw new DriveError(502, "incomplete", "Google Drive did not finish the upload.");
}

export async function driveDownload(drive: Drive, id: string): Promise<Buffer> {
  const res = await call(drive, `${API}/files/${encodeURIComponent(id)}?alt=media&supportsAllDrives=true`, {}, 300_000);
  return Buffer.from(await res.arrayBuffer());
}

export function sha256Hex(data: Buffer): string {
  return createHash("sha256").update(data).digest("hex");
}

/** Only private or explicitly named recipients. Never an open link or a domain-wide share. */
export function namedAccess(item:DriveFile|null){
 if(!item||item.trashed)return false;
 return item.shared===false||!!(item.permissions?.length && item.permissions.every(p=>p.type==="user"));
}

/** Claim only a validated, pre-staged empty project directory. Changes no ACL. */
export async function labelPortalFolder(drive:Drive, id:string, project:number) {
 const res=await call(drive, API+"/files/"+encodeURIComponent(id)+"?fields="+FIELDS, {
   method:"PATCH",headers:{"content-type":"application/json"},body:JSON.stringify({appProperties:{p5PortalProject:String(project)}})
 });
 return await res.json() as DriveFile;
}
