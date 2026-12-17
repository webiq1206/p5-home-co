/**
 * Intuit OAuth2 for QuickBooks Online (S201).
 *
 * Configuration (environment):
 *   QBO_CLIENT_ID / QBO_CLIENT_SECRET  - from the Intuit developer app
 *   QBO_ENV                            - 'production' (default) or 'sandbox'
 *   QBO_TOKEN_KEY                      - see crypto.ts
 *
 * Tokens are stored AES-encrypted in qbo_connection (single row). Access
 * tokens live ~1 hour and refresh tokens ~100 days; getFreshAccessToken
 * refreshes transparently and persists the rotated refresh token, because
 * Intuit rotates it on every refresh and the old one dies.
 */

import { randomBytes } from "node:crypto";

import { queryOne, transaction } from "../../db.ts";
import { decryptSecret, encryptSecret } from "../crypto.ts";

/**
 * Endpoints come from Intuit's discovery document, which is what they ask apps
 * to do so a moved endpoint does not break every integration at once. The
 * constants below are the fallback for when discovery is unreachable - stale
 * endpoints beat no endpoints, and a connection attempt that fails because we
 * could not fetch a JSON document would be a poor trade.
 */
const DISCOVERY_URL_PRODUCTION =
  "https://developer.api.intuit.com/.well-known/openid_configuration";
const DISCOVERY_URL_SANDBOX =
  "https://developer.api.intuit.com/.well-known/openid_sandbox_configuration";

const FALLBACK_AUTH_URL = "https://appcenter.intuit.com/connect/oauth2";
const FALLBACK_TOKEN_URL = "https://oauth.platform.intuit.com/oauth2/v1/tokens/bearer";
const SCOPE = "com.intuit.quickbooks.accounting";

type Endpoints = { authorize: string; token: string };

/** Cached for the process lifetime; these change on the order of years. */
let discovered: Endpoints | null = null;

async function endpoints(): Promise<Endpoints> {
  if (discovered) return discovered;

  const url =
    process.env.QBO_ENV === "sandbox" ? DISCOVERY_URL_SANDBOX : DISCOVERY_URL_PRODUCTION;
  try {
    const res = await fetch(url, { signal:AbortSignal.timeout(5000), headers: { Accept: "application/json" } });
    if (res.ok) {
      const doc = (await res.json()) as {
        authorization_endpoint?: string;
        token_endpoint?: string;
      };
      if (doc.authorization_endpoint && doc.token_endpoint) {
        discovered = {
          authorize: doc.authorization_endpoint,
          token: doc.token_endpoint,
        };
        return discovered;
      }
    }
    console.warn(`[qbo-oauth] discovery returned ${res.status}; using known endpoints.`);
  } catch (error) {
    console.warn(
      `[qbo-oauth] discovery unreachable (${(error as Error).message}); using known endpoints.`,
    );
  }
  // Deliberately not cached: a transient outage should not pin the fallback
  // for the life of the process.
  return { authorize: FALLBACK_AUTH_URL, token: FALLBACK_TOKEN_URL };
}

export function isQboConfigured(): boolean {
  return Boolean(process.env.QBO_CLIENT_ID && process.env.QBO_CLIENT_SECRET);
}

export function qboApiHost(): string {
  return process.env.QBO_ENV === "sandbox"
    ? "https://sandbox-quickbooks.api.intuit.com"
    : "https://quickbooks.api.intuit.com";
}

function clientCredentials(): { id: string; secret: string } {
  const id = process.env.QBO_CLIENT_ID;
  const secret = process.env.QBO_CLIENT_SECRET;
  if (!id || !secret) {
    throw new Error("QBO_CLIENT_ID / QBO_CLIENT_SECRET are not set.");
  }
  return { id, secret };
}

/** Build the Intuit consent URL. State is returned for cookie storage. */
export async function buildAuthorizeUrl(
  redirectUri: string,
  projects = false,
): Promise<{ url: string; state: string }> {
  const { id } = clientCredentials();
  const { authorize } = await endpoints();
  const state = (projects?"projects.":"")+randomBytes(16).toString("base64url");
  const params = new URLSearchParams({
    client_id: id,
    response_type: "code",
    scope: projects?SCOPE+" project-management.project":SCOPE,
    redirect_uri: redirectUri,
    state,
  });
  return { url: `${authorize}?${params}`, state };
}

type TokenResponse = {
  access_token: string;
  refresh_token: string;
  expires_in: number;               // seconds
  x_refresh_token_expires_in: number;
};

async function tokenRequest(body: URLSearchParams): Promise<TokenResponse> {
  const { id, secret } = clientCredentials();
  const { token } = await endpoints();
  const res = await fetch(token, {
    signal: AbortSignal.timeout(15000), redirect:"error",
    method: "POST",
    headers: {
      Authorization: `Basic ${Buffer.from(`${id}:${secret}`).toString("base64")}`,
      "Content-Type": "application/x-www-form-urlencoded",
      Accept: "application/json",
    },
    body,
  });
  if (!res.ok) {
    const result=await res.json().catch(()=>null) as {error?:string}|null;
    throw new Error(result?.error==="invalid_grant" ?
      "Intuit declined this authorization. Reconnect QuickBooks in Finance." :
      "QuickBooks token request failed ("+res.status+").");
  }
  const data=await res.json() as TokenResponse;
  if(typeof data.access_token!=="string"||!data.access_token||typeof data.refresh_token!=="string"||!data.refresh_token||
     !Number.isFinite(data.expires_in)||data.expires_in<=0||
     !Number.isFinite(data.x_refresh_token_expires_in)||data.x_refresh_token_expires_in<=0)
    throw new Error("Incomplete Intuit authorization. Stored connection unchanged.");
  return data;
}

/** Keep one company and its Projects intent together. A callback from an
 * older, accounting-only tab must not overwrite a new Projects grant. */
export async function completeConnection(
  code: string,
  realmId: string,
  redirectUri: string,
  connectedBy: number | null,
  projects = false,
): Promise<void> {
  await transaction(async client => {
    // Serialize even the initial callback, when there is no singleton row to lock.
    await client.query("SELECT pg_advisory_xact_lock(hashtext('p5-qbo-oauth-callback'))");
    const current = (await client.query<{realm_id:string}>(
      "SELECT realm_id FROM qbo_connection WHERE id=1 FOR UPDATE"
    )).rows[0];
    if ((current && current.realm_id !== realmId) || (projects && !current)) throw Error("company");
    const key = "project-access:" + realmId;
    if (!projects && current?.realm_id === realmId) {
      const opted = await client.query(`SELECT 1 FROM qbo_report WHERE report_key=$1
        AND (raw->>'authorized'='true' OR raw->>'requested'='true')`,[key]);
      if (opted.rows.length) throw Error("superseded");
    }
    const tokens = await tokenRequest(new URLSearchParams({
      grant_type:"authorization_code", code, redirect_uri:redirectUri,
    }));
    const now = Date.now();
    await client.query(
      `INSERT INTO qbo_connection
        (id,realm_id,access_cipher,refresh_cipher,access_expires_at,refresh_expires_at,connected_by)
       VALUES (1,$1,$2,$3,$4,$5,$6)
       ON CONFLICT (id) DO UPDATE SET
         realm_id=EXCLUDED.realm_id, access_cipher=EXCLUDED.access_cipher,
         refresh_cipher=EXCLUDED.refresh_cipher, access_expires_at=EXCLUDED.access_expires_at,
         refresh_expires_at=EXCLUDED.refresh_expires_at, connected_by=EXCLUDED.connected_by,
         connected_at=clock_timestamp(),updated_at=clock_timestamp()`,
      [realmId,encryptSecret(tokens.access_token),encryptSecret(tokens.refresh_token),
       new Date(now+tokens.expires_in*1000), new Date(now+tokens.x_refresh_token_expires_in*1000), connectedBy],
    );
    // Consent is a request. Only a successful directory read verifies access.
    await client.query(`INSERT INTO qbo_report(report_key,raw,synced_at) VALUES($1,$2::jsonb,clock_timestamp())
      ON CONFLICT(report_key) DO UPDATE SET raw=EXCLUDED.raw,synced_at=EXCLUDED.synced_at`,
      [key,JSON.stringify({requested:projects,authorized:false})]);
  });
}

export type QboConnection = { realmId: string; accessToken: string };

type StoredConnection = {
  realm_id:string; access_cipher:string; refresh_cipher:string;
  access_expires_at:Date; refresh_expires_at:Date;
};
const columns="SELECT realm_id,access_cipher,refresh_cipher,access_expires_at,refresh_expires_at FROM qbo_connection WHERE id=1";
function available(row:StoredConnection, rejected?:QboConnection):QboConnection|null {
  if(rejected&&row.realm_id!==rejected.realmId)throw new Error("QuickBooks company changed. Reload before retrying.");
  if(new Date(row.refresh_expires_at).getTime()<=Date.now())
    throw new Error("QuickBooks authorization expired. Reconnect in Finance.");
  if(new Date(row.access_expires_at).getTime()<=Date.now()+120000)return null;
  const accessToken=decryptSecret(row.access_cipher);
  return accessToken===rejected?.accessToken?null:{realmId:row.realm_id,accessToken};
}

// Serialize token rotation across workers as well as simultaneous reads in one process.
// The second reader checks the committed value again after obtaining the database lock.
let renewing:Promise<QboConnection|null>|undefined;
export async function getFreshAccessToken(rejected?:QboConnection):Promise<QboConnection|null>{
  const initial=await queryOne<StoredConnection>(columns);
  if(!initial)return null;
  const ready=available(initial,rejected);
  if(ready)return ready;
  if(!renewing){
    renewing=transaction(async client=>{
      const row=(await client.query<StoredConnection>(columns+" FOR UPDATE")).rows[0];
      if(!row)return null;
      if(row.realm_id!==initial.realm_id)throw new Error("QuickBooks company changed.");
      const newer=available(row,rejected);
      if(newer)return newer;
      const next=await tokenRequest(new URLSearchParams({
        grant_type:"refresh_token",refresh_token:decryptSecret(row.refresh_cipher)
      }));
      const now=Date.now();
      await client.query(`UPDATE qbo_connection SET access_cipher=$1, refresh_cipher=$2,
        access_expires_at=$3,refresh_expires_at=$4, updated_at=now() WHERE id=1`,
        [encryptSecret(next.access_token),encryptSecret(next.refresh_token),
        new Date(now+next.expires_in*1000),new Date(now+next.x_refresh_token_expires_in*1000)]);
      return {realmId:row.realm_id,accessToken:next.access_token};
    }).finally(()=>{renewing=undefined});
  }
  const result=await renewing;
  if(result&&result.realmId!==initial.realm_id)throw new Error("QuickBooks company changed.");
  return result;
}

// A normal reconnect must retain an earlier explicit Projects opt-in for this company.
export async function existingProjectsAccess(){
  const marker=await queryOne(`SELECT 1 FROM qbo_connection c JOIN qbo_report r
    ON r.report_key='project-access:'||c.realm_id AND (r.raw->>'authorized'='true' OR r.raw->>'requested'='true') WHERE c.id=1`);
  return !!marker;
}

/** For read-only Projects queries only. Do not replay mutations or switch companies. */
export async function projectRead(connection:QboConnection,request:(token:string)=>Promise<Response>){
  const response=await request(connection.accessToken);
  if(response.status!==401)return response;
  const fresh=await getFreshAccessToken(connection);
  if(!fresh||fresh.realmId!==connection.realmId)return response;
  connection.accessToken=fresh.accessToken;
  return request(fresh.accessToken);
}

export async function isQboConnected(): Promise<boolean> {
  const row = await queryOne<{ refresh_expires_at: Date }>(
    "SELECT refresh_expires_at FROM qbo_connection WHERE id = 1",
  );
  return Boolean(row && new Date(row.refresh_expires_at).getTime() > Date.now());
}
