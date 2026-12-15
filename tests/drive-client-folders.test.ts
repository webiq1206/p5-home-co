/**
 * Client folders in Google Drive (owner, 29 November 2026): files added to a
 * project are copied into one Drive folder per client, the site links to it,
 * and the site's own copy can be released once the Drive copy is verified.
 *
 * Every test runs against a fake Drive. The fake is strict where the real one
 * is: it refuses a call with no bearer token, an upload piece whose range does
 * not continue the last one, and a middle piece that is not a multiple of
 * 256 KB; it answers a search only for the parent and the label asked for; and
 * it reports the SHA-256 of the bytes it actually received.
 */
import { after, before, beforeEach, describe, test } from "node:test";
import assert from "node:assert/strict";
import { createHash, generateKeyPairSync, randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";

import {
  driveAuthorizeUrl, driveFolderIdFrom, driveFolderUrl, driveProblem, driveUpload, DriveError, DRIVE_FOLDER_MIME, DRIVE_SCOPE,
} from "../app/lib/integrations/google-drive.ts";

const TEST_DB = process.env.TEST_DATABASE_URL;
const PARENT = "parent-folder-0001";

type Item = { id: string; name: string; mimeType: string; parents: string[]; appProperties: Record<string, string>; data: Buffer | null; trashed: boolean; made: number };

function fakeDrive() {
  const items = new Map<string, Item>();
  const sessions = new Map<string, { meta: { name: string; parents: string[]; appProperties?: Record<string, string> }; mime: string; total: number; got: Buffer[]; received: number }>();
  const calls: string[] = [];
  let n = 0;
  let corrupt = false;
  const view = (item: Item) => ({
    id: item.id, name: item.name, shared:false, mimeType: item.mimeType, parents: item.parents, appProperties: item.appProperties, trashed: item.trashed,
    ...(item.data ? { size: String(item.data.length), sha256Checksum: createHash("sha256").update(item.data).digest("hex") } : {}),
  });
  const json = (body: unknown, status = 200, headers: Record<string, string> = {}) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });
  const add = (name: string, parent: string, appProperties: Record<string, string> = {}, data: Buffer | null = null, mimeType = DRIVE_FOLDER_MIME) => {
    const item: Item = { id: `id-${++n}-${randomBytes(4).toString("hex")}`, name, mimeType, parents: [parent], appProperties, data, trashed: false, made: n };
    items.set(item.id, item);
    return item;
  };
  const fetcher = (async (input: string | URL | Request, init: RequestInit = {}) => {
    const url = new URL(String(input));
    const method = (init.method ?? "GET").toUpperCase();
    calls.push(`${method} ${url.pathname}`);
    if (url.hostname === "oauth2.googleapis.com") return json({ access_token: "fake-token", expires_in: 3600 });
    const headers = new Headers(init.headers);
    if (headers.get("authorization") !== "Bearer fake-token") return json({ error: { message: "no token" } }, 401);
    if (url.pathname === "/upload/drive/v3/files" && method === "POST") {
      const id = `session-${++n}`;
      sessions.set(id, { meta: JSON.parse(String(init.body)), mime: headers.get("x-upload-content-type") ?? "", total: Number(headers.get("x-upload-content-length")), got: [], received: 0 });
      return json({}, 200, { location: `https://www.googleapis.com/upload/session/${id}` });
    }
    if (url.pathname.startsWith("/upload/session/") && method === "PUT") {
      const session = sessions.get(url.pathname.split("/").pop()!);
      if (!session) return json({ error: { message: "no session" } }, 404);
      const range = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(headers.get("content-range") ?? "");
      if (!range) return json({ error: { message: "bad range" } }, 400);
      const [from, to, total] = [Number(range[1]), Number(range[2]), Number(range[3])];
      const piece = Buffer.from(init.body as Uint8Array);
      if (from !== session.received || total !== session.total || piece.length !== to - from + 1) return json({ error: { message: "range does not continue" } }, 400);
      if (to + 1 < total && piece.length % (256 * 1024) !== 0) return json({ error: { message: "piece size" } }, 400);
      session.got.push(piece);
      session.received = to + 1;
      if (session.received < total) return new Response(null, { status: 308 });
      const bytes = Buffer.concat(session.got);
      if (corrupt) bytes[0] = bytes[0] ^ 0xff;
      return json(view(add(session.meta.name, session.meta.parents[0], session.meta.appProperties ?? {}, bytes, session.mime)));
    }
    if (url.pathname === "/drive/v3/files" && method === "POST") {
      const meta = JSON.parse(String(init.body)) as { name: string; parents: string[]; appProperties?: Record<string, string> };
      return json(view(add(meta.name, meta.parents[0], meta.appProperties ?? {})));
    }
    if (url.pathname === "/drive/v3/files" && method === "GET") {
      const q = url.searchParams.get("q") ?? "";
      const parent = /^'([^']+)' in parents/.exec(q)?.[1];
      const label = /appProperties has \{ key='([^']+)' and value='([^']+)' \}/.exec(q);
      const foldersOnly = q.includes(`mimeType = '${DRIVE_FOLDER_MIME}'`);
      assert.ok(parent && q.includes("trashed = false"), `a search must name its parent and leave out the bin: ${q}`);
      const files = [...items.values()]
        .filter((item) => item.parents.includes(parent) && !item.trashed)
        .filter((item) => !foldersOnly || item.mimeType === DRIVE_FOLDER_MIME)
        .filter((item) => !label || item.appProperties[label[1]] === label[2])
        .sort((a, b) => b.made - a.made)
        .map(view);
      return json({ files });
    }
    const one = /^\/drive\/v3\/files\/([^/]+)$/.exec(url.pathname);
    if (one && method === "GET") {
      if (one[1] === PARENT) return json({ id: PARENT, name: "Clients", mimeType: DRIVE_FOLDER_MIME, shared: false });
      const item = items.get(decodeURIComponent(one[1]));
      if (!item) return json({ error: { message: "File not found", errors: [{ reason: "notFound" }] } }, 404);
      if (url.searchParams.get("alt") === "media") return new Response(new Uint8Array(item.data ?? Buffer.alloc(0)));
      return json(view(item));
    }
    return json({ error: { message: `unexpected ${method} ${url}` } }, 400);
  }) as typeof fetch;
  return { fetcher, items, calls, add, corruptUploads: (on: boolean) => { corrupt = on; } };
}

describe("Google Drive client folders: the rules", () => {
  test("a pasted folder link, or a bare id, gives the folder id; anything else gives nothing", () => {
    assert.equal(driveFolderIdFrom("https://drive.google.com/drive/folders/1IDMqrevSyOiQcVMAJECH3MR4gC0RcnBw?usp=sharing"), "1IDMqrevSyOiQcVMAJECH3MR4gC0RcnBw");
    assert.equal(driveFolderIdFrom("https://drive.google.com/drive/u/0/folders/1g0ho9957VhLpeGhcdboNTRicfnnUE07h"), "1g0ho9957VhLpeGhcdboNTRicfnnUE07h");
    assert.equal(driveFolderIdFrom("https://drive.google.com/open?id=1g0ho9957VhLpeGhcdboNTRicfnnUE07h"), "1g0ho9957VhLpeGhcdboNTRicfnnUE07h");
    assert.equal(driveFolderIdFrom(" 1g0ho9957VhLpeGhcdboNTRicfnnUE07h "), "1g0ho9957VhLpeGhcdboNTRicfnnUE07h");
    assert.equal(driveFolderIdFrom("the Nelson folder"), null);
    assert.equal(driveFolderIdFrom(""), null);
    assert.equal(driveFolderUrl("abc"), "https://drive.google.com/drive/folders/abc");
  });

  test("the consent screen asks for Drive, offline, with a fresh state each time", () => {
    const env = { GOOGLE_CLIENT_ID: "client-1", GOOGLE_CLIENT_SECRET: "s" };
    const a = driveAuthorizeUrl("https://p5homeco.com/api/drive/callback", env);
    const b = driveAuthorizeUrl("https://p5homeco.com/api/drive/callback", env);
    const params = new URL(a.url).searchParams;
    assert.equal(params.get("client_id"), "client-1");
    assert.equal(params.get("redirect_uri"), "https://p5homeco.com/api/drive/callback");
    assert.ok(params.get("scope")!.split(" ").includes(DRIVE_SCOPE));
    assert.equal(params.get("access_type"), "offline");
    assert.equal(params.get("prompt"), "consent");
    assert.equal(params.get("state"), a.state);
    assert.notEqual(a.state, b.state);
  });

  test("the folder is named the way the team names them", async () => {
    const { clientFolderName, shortAddress } = await import("../app/lib/scopes/drive.ts");
    assert.equal(shortAddress("2002 Primrose Dr, Nampa, ID 83686"), "2002 Primrose Dr, Nampa");
    assert.equal(
      clientFolderName({ id: 7, title: "Major Remodel", client_first_name: "Dana", client_last_name: "Nelson", project_address: "2002 Primrose Dr, Nampa, ID 83686" }),
      "Nelson - Major Remodel - 2002 Primrose Dr, Nampa",
    );
    // The client's name or the address already in the title is not said twice.
    assert.equal(
      clientFolderName({ id: 7, title: "Dana Nelson: kitchen remodel", client_first_name: "Dana", client_last_name: "Nelson", project_address: "2002 Primrose Dr, Nampa" }),
      "Nelson - kitchen remodel - 2002 Primrose Dr, Nampa",
    );
    assert.equal(clientFolderName({ id: 7, title: "Kitchen: what/ever?", client_first_name: null, client_last_name: null, project_address: null }), "Kitchen what ever");
    assert.equal(clientFolderName({ id: 7, title: "", client_first_name: null, client_last_name: null, project_address: null }), "Project 7");
  });

  test("an existing folder is used only when the last name AND the street both match, and only one does", async () => {
    const { matchExistingFolder } = await import("../app/lib/scopes/drive.ts");
    const real = [
      { id: "a", name: "Nelson - Major Remodel - 2002 Primrose Dr, Nampa" },
      { id: "b", name: "Stillman - Major Remodel - 1920 N 15th St, Boise" },
      { id: "c", name: "Neilsen - New Home - Lots 5 & 6 Tolley Flats Ln, Emmett" },
      { id: "d", name: "Pira - 6779 N Pira Ave" },
    ];
    const nelson = { client_last_name: "Nelson", project_address: "2002 Primrose Dr, Nampa, ID" };
    assert.equal(matchExistingFolder(nelson, real)?.id, "a");
    assert.equal(matchExistingFolder({ client_last_name: "Stillman", project_address: "1920 N 15th St, Boise" }, real)?.id, "b");
    // Same name, another address: a different job gets its own folder.
    assert.equal(matchExistingFolder({ client_last_name: "Nelson", project_address: "88 Oak Ave, Boise" }, real), null);
    // Same address, another name.
    assert.equal(matchExistingFolder({ client_last_name: "Nel", project_address: "2002 Primrose Dr, Nampa" }, real), null);
    assert.equal(matchExistingFolder({ client_last_name: "Ortiz", project_address: "2002 Primrose Dr, Nampa" }, real), null);
    // No name or no street number: nothing to go on.
    assert.equal(matchExistingFolder({ client_last_name: null, project_address: "2002 Primrose Dr" }, real), null);
    assert.equal(matchExistingFolder({ client_last_name: "Neilsen", project_address: "Lots 5 & 6 Tolley Flats Ln" }, real), null);
    // Two that fit: a person chooses.
    assert.equal(matchExistingFolder(nelson, [...real, { id: "e", name: "Nelson - Deck - 2002 Primrose Dr" }]), null);
    // A folder another project already uses is not offered again.
    assert.equal(matchExistingFolder(nelson, real, new Set(["a"])), null);
  });

  test("a copy counts only when Drive reports the same size and SHA-256", async () => {
    const { sameFile } = await import("../app/lib/scopes/drive.ts");
    assert.equal(sameFile({ size: "10", sha256Checksum: "AB" }, { sha256: "ab", size: 10 }), true);
    assert.equal(sameFile({ size: "11", sha256Checksum: "ab" }, { sha256: "ab", size: 10 }), false);
    assert.equal(sameFile({ size: "10", sha256Checksum: "cd" }, { sha256: "ab", size: 10 }), false);
    assert.equal(sameFile({ size: "10" }, { sha256: "ab", size: 10 }), false);
    assert.equal(sameFile({ size: "10", sha256Checksum: "ab" }, { sha256: null, size: 10 }), false);
  });

  test("a large file goes up in pieces Drive accepts and arrives whole", async () => {
    const drive = fakeDrive();
    const data = randomBytes(700 * 1024 + 123);
    const file = await driveUpload({ token: "fake-token", fetcher: drive.fetcher }, PARENT, { name: "plans.pdf", mime: "application/pdf", data, appProperties: { p5ScopeAsset: "1" } }, 256 * 1024);
    assert.equal(file.sha256Checksum, createHash("sha256").update(data).digest("hex"));
    assert.equal(drive.calls.filter((call) => call.startsWith("PUT")).length, 3);
    assert.deepEqual(drive.items.get(file.id)?.appProperties, { p5ScopeAsset: "1" });
  });

  test("what Google said is turned into a sentence a person can act on", () => {
    assert.match(driveProblem(new DriveError(403, "storageQuotaExceeded", "x")), /no room/);
    assert.match(driveProblem(new DriveError(401, "", "x")), /connected again/);
    assert.match(driveProblem(new DriveError(404, "notFound", "x")), /could not be found/);
    assert.match(driveProblem(new DriveError(403, "insufficientFilePermissions", "x")), /cannot write/);
  });

  test("the pieces are in place: additive tables, off switches, the link in the email, no browser Drive code", () => {
    const sql = readFileSync(new URL("../migrations/033_drive_client_folders.sql", import.meta.url), "utf8").replace(/--.*$/gm, "");
    assert.equal(/\b(DROP|DELETE|TRUNCATE|ALTER)\b/i.test(sql), false, "the migration only creates tables");
    assert.equal((sql.match(/CREATE TABLE IF NOT EXISTS/g) ?? []).length, 3);
    const drive = readFileSync(new URL("../app/lib/scopes/drive.ts", import.meta.url), "utf8");
    assert.match(drive, /P5_DRIVE_CLIENT_FOLDERS !== "off"/);
    assert.match(drive, /P5_DRIVE_RELEASE_SITE_COPY === "on"/, "the site's own copy is kept unless releasing is switched on");
    const route = readFileSync(new URL("../app/api/estimator/files/route.ts", import.meta.url), "utf8");
    assert.ok(route.indexOf("clientFolderNow(projectId)") < route.indexOf("filesAddedEmail(row, fresh"), "the folder is found before the email is written");
    for (const file of ["../app/api/drive/connect/route.ts", "../app/api/drive/callback/route.ts"]) {
      assert.match(readFileSync(new URL(file, import.meta.url), "utf8"), /user\.role !== "administrator"/, `${file} is for administrators only`);
    }
    assert.equal(/google-drive|scopes\/drive/.test(readFileSync(new URL("../app/scopes/_components/Workspace.tsx", import.meta.url), "utf8")), false, "the browser never imports Drive code");
  });

  test("the files email carries the client folder link, and still never starts with New lead", async () => {
    const { filesAddedEmail } = await import("../app/lib/estimator/files.ts");
    const row = { brand: "remodeling", first_name: "Dana", last_name: "Nelson", customer_view: { projectName: "Kitchen remodel" } } as never;
    const files = [{ id: 1, name: "plans.pdf", size: 5_000_000, kind: "document", addedAt: "2026-11-29T00:00:00.000Z" }] as never;
    const withFolder = filesAddedEmail(row, files, "https://p5homeco.com/scopes/9", "https://drive.google.com/drive/folders/abc");
    assert.match(withFolder.text, /Client folder in Google Drive: https:\/\/drive\.google\.com\/drive\/folders\/abc/);
    assert.match(withFolder.html, /Open client folder in Google Drive/);
    assert.equal(/^new lead/i.test(withFolder.subject), false);
    const without = filesAddedEmail(row, files, "https://p5homeco.com/scopes/9");
    assert.equal(/drive\.google\.com/.test(without.text + without.html), false);
    assert.equal(/—/.test(withFolder.text + withFolder.html), false);
  });
});

describe("Google Drive client folders: against a database and a fake Drive", { skip: TEST_DB ? false : "TEST_DATABASE_URL not set" }, () => {
  let driveLib: typeof import("../app/lib/scopes/drive.ts");
  let store: typeof import("../app/lib/scopes/store.ts");
  let files: typeof import("../app/lib/scopes/files.ts");
  let query: typeof import("../app/lib/db.ts").query;
  let getPool: typeof import("../app/lib/db.ts").getPool;
  let drive: ReturnType<typeof fakeDrive>;
  let env: Record<string, string | undefined>;
  const saved = { DATABASE_URL: process.env.DATABASE_URL, P5_DRIVE_SERVICE_ACCOUNT: process.env.P5_DRIVE_SERVICE_ACCOUNT, P5_DRIVE_CLIENTS_FOLDER: process.env.P5_DRIVE_CLIENTS_FOLDER, P5_OBJECT_STORAGE_ENABLED: process.env.P5_OBJECT_STORAGE_ENABLED };
  const originalFetch = globalThis.fetch;
  const tag = `drive-test-${randomBytes(4).toString("hex")}`;

  before(async () => {
    process.env.DATABASE_URL = TEST_DB;
    const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
    process.env.P5_DRIVE_SERVICE_ACCOUNT = JSON.stringify({ client_email: "site@example.invalid", private_key: privateKey.export({ type: "pkcs8", format: "pem" }) });
    process.env.P5_DRIVE_CLIENTS_FOLDER = PARENT;
    delete process.env.P5_OBJECT_STORAGE_ENABLED;
    ({ query, getPool } = await import("../app/lib/db.ts"));
    driveLib = await import("../app/lib/scopes/drive.ts");
    store = await import("../app/lib/scopes/store.ts");
    files = await import("../app/lib/scopes/files.ts");
  });
  beforeEach(() => {
    drive = fakeDrive();
    env = { ...process.env };
    // Reading a released file back goes through the real fetch name; here that is the fake Drive.
    globalThis.fetch = drive.fetcher;
  });
  after(async () => {
    globalThis.fetch = originalFetch;
    for (const [name, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
    await getPool().end().catch(() => undefined);
  });

  async function project(fields: { last?: string; address?: string; title?: string } = {}): Promise<number> {
    const row = await query<{ id: number }>(
      `INSERT INTO scope_project (title, client_first_name, client_last_name, project_address, client_email)
       VALUES ($1, 'Dana', $2, $3, $4) RETURNING id::int`,
      [fields.title ?? "Major Remodel", fields.last ?? `Nelson${tag}`, fields.address ?? "2002 Primrose Dr, Nampa, ID", `${tag}@example.invalid`],
    );
    return row[0].id;
  }
  async function addFile(projectId: number, name: string, data: Buffer): Promise<number> {
    const saved = await files.storeBytes(projectId, data);
    const { asset } = await store.insertAsset({
      projectId, clientKey: `k-${randomBytes(6).toString("hex")}`, kind: "document", label: name, fileName: name, mimeType: "application/pdf",
      size: data.length, sha256: saved.sha256, bucket: saved.bucket, key: saved.key, data: saved.data, userId: null,
    } as never);
    return asset.id;
  }
  const run = async (projectId: number, extra: Record<string, string> = {}) => {
    const assets = await store.listAssets(projectId);
    return driveLib.syncProjectToDrive(projectId, {
      assets,
      read: async (assetId) => {
        const row = (await store.assetStorage(projectId, assetId))!;
        return { row, data: await files.readBytes(row) };
      },
      fetcher: drive.fetcher,
      env: { ...env, ...extra },
    });
  };
  const folders = () => [...drive.items.values()].filter((item) => item.mimeType === DRIVE_FOLDER_MIME);
  const filesIn = (folderId: string) => [...drive.items.values()].filter((item) => item.parents.includes(folderId) && item.data);

  test("the first file makes the folder, the file is copied once, and a second run changes nothing", async () => {
    const id = await project();
    const data = randomBytes(40_000);
    const asset = await addFile(id, "scope of work.pdf", data);
    const first = await run(id);
    assert.equal(first.sent, 1);
    assert.equal(first.failed, 0);
    assert.equal(folders().length, 1);
    assert.equal(folders()[0].name, `Nelson${tag} - Major Remodel - 2002 Primrose Dr, Nampa`);
    assert.deepEqual(folders()[0].parents, [PARENT]);
    assert.equal(first.folder?.url, `https://drive.google.com/drive/folders/${folders()[0].id}`);
    assert.deepEqual(filesIn(folders()[0].id).map((item) => item.name), ["scope of work.pdf"]);
    assert.ok(filesIn(folders()[0].id)[0].data!.equals(data));
    assert.equal((await driveLib.clientFolder(id))?.source, "created");
    const copy = (await driveLib.driveCopies(id)).find((row) => row.asset_id === asset)!;
    assert.equal(copy.status, "sent");
    assert.equal(copy.verified, true);

    const again = await run(id);
    assert.equal(again.sent, 0);
    assert.equal(folders().length, 1);
    assert.equal(filesIn(folders()[0].id).length, 1, "nothing is uploaded twice");

    // A later file goes into the same folder.
    await addFile(id, "plans.pdf", randomBytes(9_000));
    assert.equal((await run(id)).sent, 1);
    assert.equal(folders().length, 1);
    assert.equal(filesIn(folders()[0].id).length, 2);
  });

  test("a folder a person already made for the client and address is used, not duplicated", async () => {
    const existing = drive.add(`Stillman${tag} - Major Remodel - 1920 N 15th St, Boise`, PARENT);
    drive.add("Someone Else - 1920 N 15th St, Boise", PARENT);
    const id = await project({ last: `Stillman${tag}`, address: "1920 N 15th St, Boise, ID 83702" });
    await addFile(id, "plans.pdf", randomBytes(5_000));
    const out = await run(id);
    assert.equal(out.sent, 1);
    assert.equal(folders().length, 2, "no new folder");
    assert.equal(out.folder?.id, existing.id);
    assert.equal((await driveLib.clientFolder(id))?.source, "matched");
    assert.equal(filesIn(existing.id).length, 1);

    // A second project for the same client and address does not share it: it gets its own.
    const second = await project({ last: `Stillman${tag}`, address: "1920 N 15th St, Boise, ID 83702", title: "Deck" });
    await addFile(second, "deck.pdf", randomBytes(5_000));
    const other = await run(second);
    assert.notEqual(other.folder?.id, existing.id);
    assert.equal(folders().length, 3);
  });

  test("the folder record lost, or the upload recorded nowhere: the folder and the file are found again", async () => {
    const id = await project({ last: `Lost${tag}` });
    const asset = await addFile(id, "plans.pdf", randomBytes(12_000));
    await run(id);
    await query("DELETE FROM scope_asset_drive WHERE asset_id = $1", [asset]);
    await query("DELETE FROM scope_drive_folder WHERE project_id = $1", [id]);
    const out = await run(id);
    assert.equal(folders().length, 1, "the folder this site made is found by its label");
    assert.equal(filesIn(folders()[0].id).length, 1, "the file already there is recorded, not uploaded again");
    assert.equal(out.sent, 1);
  });

  test("a folder deleted in Drive is replaced, and a pasted link moves later files", async () => {
    const id = await project({ last: `Moved${tag}` });
    await addFile(id, "a.pdf", randomBytes(3_000));
    const first = await run(id);
    drive.items.get(first.folder!.id)!.trashed = true;
    await addFile(id, "b.pdf", randomBytes(3_000));
    const second = await run(id);
    assert.notEqual(second.folder?.id, first.folder?.id);
    assert.equal(filesIn(second.folder!.id).length, 1);

    const chosen = drive.add("The folder we already had", "somewhere-else");
    const linked = await driveLib.linkClientFolder(id, `https://drive.google.com/drive/folders/${chosen.id}`, null, drive.fetcher);
    assert.equal(linked.source, "linked");
    await addFile(id, "c.pdf", randomBytes(3_000));
    await run(id);
    assert.deepEqual(filesIn(chosen.id).map((item) => item.name), ["c.pdf"]);
    await assert.rejects(driveLib.linkClientFolder(id, "not a link", null, drive.fetcher), /Paste the link/);
    await assert.rejects(driveLib.linkClientFolder(id, "https://drive.google.com/drive/folders/doesnotexist1234", null, drive.fetcher), /not a folder/);
  });

  test("a copy that does not match is not counted, and the site keeps its own", async () => {
    const id = await project({ last: `Bad${tag}` });
    const asset = await addFile(id, "plans.pdf", randomBytes(6_000));
    drive.corruptUploads(true);
    const out = await run(id, { P5_DRIVE_RELEASE_SITE_COPY: "on" });
    assert.equal(out.sent, 0);
    assert.equal(out.failed, 1);
    assert.equal(out.released, 0);
    const row = await store.assetStorage(id, asset);
    assert.ok(row?.data, "the site's copy is untouched");
    drive.corruptUploads(false);
    assert.equal((await run(id)).sent, 1, "it is sent again on the next run");
  });

  test("the site's copy is kept by default; switched on, it is released only after the Drive copy is verified, and read back from Drive", async () => {
    const id = await project({ last: `Release${tag}` });
    const data = randomBytes(30_000);
    const asset = await addFile(id, "plans.pdf", data);
    const kept = await run(id);
    assert.equal(kept.released, 0);
    assert.ok((await store.assetStorage(id, asset))?.data, "kept unless releasing is switched on");

    const released = await run(id, { P5_DRIVE_RELEASE_SITE_COPY: "on" });
    assert.equal(released.released, 1);
    const row = (await store.assetStorage(id, asset))!;
    assert.equal(row.data, null);
    assert.equal(row.sha256, createHash("sha256").update(data).digest("hex"), "the name, size and checksum stay");
    assert.ok((await files.readBytes(row)).equals(data), "the file is read back from Drive and verified");
    assert.equal((await run(id, { P5_DRIVE_RELEASE_SITE_COPY: "on" })).released, 0, "released once");

    // Changed in Drive since: the checksum no longer matches, so it is refused rather than served.
    const copy = (await driveLib.driveCopies(id))[0];
    drive.items.get(copy.file_id!)!.data = randomBytes(30_000);
    await assert.rejects(files.readBytes(row), /verification failed/);
  });

  test("switched off, or not connected: nothing is copied and nothing breaks", async () => {
    const id = await project({ last: `Off${tag}` });
    await addFile(id, "plans.pdf", randomBytes(2_000));
    const off = await run(id, { P5_DRIVE_CLIENT_FOLDERS: "off" });
    assert.deepEqual([off.sent, off.failed, off.waiting], [0, 0, 0]);
    const none = await driveLib.syncProjectToDrive(id, {
      assets: await store.listAssets(id), read: async () => { throw new Error("must not read"); }, fetcher: drive.fetcher,
      env: { ...env, P5_DRIVE_SERVICE_ACCOUNT: "" },
    });
    assert.equal(none.waiting, 1);
    assert.match(none.note ?? "", /not connected/);
    assert.equal(drive.items.size, 0);
  });
});

test("portal storage needs named recipients and complete visibility", async () => {
 const {namedAccess}=await import("../app/lib/integrations/google-drive.ts");
 const f={id:"fixture",name:"Test"};
 assert.equal(namedAccess(f),false);
 assert.equal(namedAccess({...f,shared:true,permissions:[{type:"anyone",role:"reader"}]}),false);
 assert.equal(namedAccess({...f,shared:true,permissions:[{type:"domain"}]}),false);
 assert.equal(namedAccess({...f,shared:false}),true);
 assert.equal(namedAccess({...f,shared:true,permissions:[{type:"user"},{type:"user"}]}),true);
});
