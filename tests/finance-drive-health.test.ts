import { test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { encryptSecret } from "../app/lib/finance/crypto.ts";
import { DRIVE_FOLDER_MIME } from "../app/lib/integrations/google-drive.ts";
import { driveStatus, clientsFolderId } from "../app/lib/scopes/drive.ts";
import { portalRoot } from "../app/lib/portal/files.ts";
import { ownerMailbox, reviewGrant } from "../app/lib/portal/drive-check.ts";
import { checkDriveFolders } from "../app/lib/portal/drive-health.ts";

test("Drive diagnosis separates a missing grant, failed lookup, and actual access without changing Drive", async () => {
  const pool = globalThis.__p5Pool, send = globalThis.fetch;
  const settings = {
    DATABASE_URL: "postgres://isolated",
    QBO_TOKEN_KEY: randomBytes(32).toString("base64"),
    P5_DRIVE_CLIENT_FOLDERS: "on", P5_DRIVE_CLIENTS_FOLDER: "", P5_DRIVE_SERVICE_ACCOUNT: "",
    GOOGLE_CLIENT_ID: "fixture", GOOGLE_CLIENT_SECRET: "fixture",
  };
  const prior = Object.fromEntries(Object.keys(settings).map(k => [k, process.env[k]]));
  try {
    Object.assign(process.env, settings);
    let state = "database", requests: string[] = [], updates: string[] = [];
    const refresh_cipher = encryptSecret("fixture");
    const row = { refresh_cipher, account_email: ownerMailbox };
    globalThis.__p5Pool = {
      async query(sql: string) {
        if (state === "database") throw Error("unavailable");
        if (sql.startsWith("SELECT")) return {rows: state === "missing" ? [] : [row]};
        updates.push(sql);
        return {rows: []};
      },
    } as unknown as typeof pool;
    globalThis.fetch = async (input, opts) => {
      const url = new URL(String(input));
      requests.push((opts?.method ?? "GET") + " " + url.pathname);
      if (url.hostname === "oauth2.googleapis.com") return state === "expired"
        ? Response.json({error:"invalid_grant", description:"private"}, {status:400})
        : Response.json({access_token:"test", expires_in:3600});
      const id = url.pathname.split("/").pop();
      if (state === "mixed" && id === portalRoot) return Response.json({}, {status:404});
      return Response.json({
        id, mimeType: DRIVE_FOLDER_MIME, shared: state === "sharing",
        permissions: state === "sharing" ? [{type:"anyone"}] : [], capabilities: {canAddChildren:state !== "mixed"},
      });
    };
    const unavailable = await driveStatus();
    assert.equal(unavailable.storageError, true);
    assert.equal(unavailable.canConnect, false);
    state = "missing";
    assert.equal((await driveStatus()).mode, null);
    assert.deepEqual(await checkDriveFolders(), {portal:"missing", archive:"missing"});
    assert.equal(requests.length, 0);
    state = "saved";
    assert.equal((await driveStatus()).mode, "account");
    assert.deepEqual(await checkDriveFolders(), {portal:null, archive:null});
    assert.deepEqual(requests, ["POST /token", "GET /drive/v3/files/" + portalRoot, "GET /drive/v3/files/" + clientsFolderId()]);
    state = "expired";
    assert.deepEqual(await checkDriveFolders(), {portal:"grant", archive:"grant"});
    state = "mixed";
    assert.deepEqual(await checkDriveFolders(), {portal:"no-folder", archive:"readonly"});
    state = "sharing";
    assert.deepEqual(await checkDriveFolders(), {portal:"sharing", archive:"sharing"});
    assert.equal(updates.length, 0);
    assert.ok(requests.every(r => r === "POST /token" || r.startsWith("GET /drive/v3/files/")));

    // A callback may store an approval but must not label or pair even empty folders.
    state = "ok";
    requests = [];
    assert.equal(await reviewGrant(1, {email:ownerMailbox, refreshToken:"test", accessToken:"test"}), "connected");
    assert.deepEqual(requests, ["GET /drive/v3/files/" + portalRoot]);
    assert.ok(updates.some(s => s.includes("INSERT INTO drive_connection")));
    assert.ok(updates.every(s => /INSERT INTO drive_connection|DELETE FROM drive_verification/.test(s)));
  } finally {
    globalThis.__p5Pool = pool;
    globalThis.fetch = send;
    for (const [k,v] of Object.entries(prior)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
});
