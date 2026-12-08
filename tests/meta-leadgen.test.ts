import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import test from "node:test";

import { leadDatabase } from "./fixtures/lead-db.ts";

// The Meta Instant Form webhook end to end against a migrated database and a
// mocked Graph API. Meta, HubSpot and mail are never reached.

process.env.SESSION_SECRET ||= "synthetic-secret-for-tests";
delete process.env.SMTP_HOST;
delete process.env.SMTP_USER;

const db = await leadDatabase();
const { handleMetaVerify, handleMetaWebhook } = await import("../app/api/meta/leadgen/handler.ts");
const meta = await import("../app/lib/integrations/meta-leadgen.ts");
type LeadCreatedNotifyInput = import("../app/lib/notifications/lead-created.ts").LeadCreatedNotifyInput;

const SECRET = "synthetic-app-secret";
const env = {
  META_LEADGEN_VERIFY_TOKEN: "verify-me",
  META_APP_SECRET: SECRET,
  META_PAGE_ACCESS_TOKEN: "default-page-token",
  SESSION_SECRET: "synthetic-secret-for-tests",
  META_PAGE_TOKENS: JSON.stringify({ "222": "page-222-token" }),
};
const one = async <T = Record<string, unknown>>(sql: string, values: unknown[] = []) => (await db.rows<T>(sql, values))[0];

function delivery(changes: { leadgen_id: string; page_id?: string; form_id?: string }[], secret = SECRET) {
  const raw = JSON.stringify({ object: "page", entry: [{ id: "1228704823655951", time: 1, changes: changes.map((value) => ({ field: "leadgen", value })) }] });
  const signature = "sha256=" + createHmac("sha256", secret).update(raw).digest("hex");
  return new Request("https://p5homeco.com/api/meta/leadgen", { method: "POST", headers: { "Content-Type": "application/json", "X-Hub-Signature-256": signature }, body: raw });
}

const graphLeads: Record<string, unknown> = {
  "9001": {
    id: "9001",
    created_time: "2026-11-09T17:00:00+0000",
    form_id: "1152385197288111",
    campaign_id: "c1", campaign_name: "P5 | Boise Remodeling Co | Kitchens", adset_id: "s1", adset_name: "Boise 35+", ad_id: "a1", ad_name: "Kitchen carousel",
    platform: "ig",
    field_data: [
      { name: "full_name", values: ["Ana Ruiz"] },
      { name: "email", values: ["ana@example.com"] },
      { name: "phone_number", values: ["+12085550177"] },
      { name: "street_address", values: ["12 N 8th St"] },
      { name: "city", values: ["Boise"] },
      { name: "zip_code", values: ["83702"] },
      { name: "what_is_your_budget?", values: ["$40k to $60k"] },
      { name: "project", values: ["Kitchen remodel"] },
    ],
  },
  "9002": {
    id: "9002", form_id: "5550001", campaign_name: "Holiday test",
    field_data: [{ name: "first_name", values: ["Kim"] }, { name: "last_name", values: ["Tran"] }, { name: "phone_number", values: ["208-555-0123"] }],
  },
};

function graph(record: { urls: string[]; auth: string[]; fail?: boolean }) {
  return (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    assert.equal(url.origin, "https://graph.facebook.com", "only the Graph API is called");
    record.urls.push(url.pathname + url.search);
    record.auth.push(String((init?.headers as Record<string, string>)?.Authorization));
    assert.equal(url.searchParams.has("access_token"), false, "the token never rides in the URL");
    if (record.fail) return new Response(JSON.stringify({ error: { code: 2 } }), { status: 500 });
    if (url.pathname.endsWith("/me/accounts")) {
      assert.equal(url.searchParams.get("fields"), "id,name,access_token,tasks");
      return Response.json({ data: [{ id: "1228704823655951", name: "Synthetic P5", access_token: "discovered-p5-page-token", tasks: ["MANAGE"] }] });
    }
    const id = url.pathname.split("/").pop()!;
    if (id === "5550001") return Response.json({ name: "Holiday Specials Form" });
    const lead = graphLeads[id];
    return lead ? Response.json(lead) : new Response("{}", { status: 404 });
  }) as typeof fetch;
}

test("GET verify echoes the challenge only for the right token, and fails closed without one", () => {
  const ok = handleMetaVerify(new Request("https://x/api/meta/leadgen?hub.mode=subscribe&hub.verify_token=verify-me&hub.challenge=12345"), env);
  assert.equal(ok.status, 200);
  assert.equal(handleMetaVerify(new Request("https://x/api/meta/leadgen?hub.mode=subscribe&hub.verify_token=wrong&hub.challenge=1"), env).status, 403);
  assert.equal(handleMetaVerify(new Request("https://x/api/meta/leadgen?hub.mode=subscribe&hub.verify_token=&hub.challenge=1"), {}).status, 503);
});

test("POST fails closed: no secret 503, bad signature 403, nothing saved", async () => {
  const tasks: (() => Promise<void>)[] = [];
  assert.equal((await handleMetaWebhook(delivery([{ leadgen_id: "1" }]), (t) => tasks.push(t), { env: {} })).status, 503);
  assert.equal((await handleMetaWebhook(delivery([{ leadgen_id: "1" }], "forged"), (t) => tasks.push(t), { env })).status, 403);
  assert.equal(tasks.length, 0);
  assert.equal(Number((await one<{ n: number }>("SELECT count(*)::int AS n FROM meta_leadgen_event")).n), 0);
});

test("a delivery is saved before the 200, then read from Graph, ingested, synced and alerted", async () => {
  const tasks: (() => Promise<void>)[] = [];
  const record = { urls: [] as string[], auth: [] as string[] };
  const synced: number[] = [];
  const alerts: LeadCreatedNotifyInput[] = [];
  const deps = {
    env,
    fetch: graph(record),
    syncHubSpot: async (id: number) => { synced.push(id); },
    notify: async (input: LeadCreatedNotifyInput) => { alerts.push(input.prepare ? await input.prepare() : input); },
    inlineSyncTimeoutMs: 200,
  };
  const response = await handleMetaWebhook(delivery([{ leadgen_id: "9001", page_id: "1228704823655951", form_id: "1152385197288111" }]), (t) => tasks.push(t), deps);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { received: true, saved: 1, duplicate: 0 });
  assert.equal((await one<{ state: string }>("SELECT state FROM meta_leadgen_event WHERE leadgen_id = '9001'")).state, "pending", "durable before any Graph call");
  for (const task of tasks) await task();

  assert.equal(record.auth[0], "Bearer default-page-token");
  assert.match(record.urls[0], /^\/v21\.0\/me\/accounts/);
  assert.equal(record.auth[1], "Bearer discovered-p5-page-token");
  assert.match(record.urls[1], /^\/v21\.0\/9001\?fields=id,created_time,form_id,field_data,ad_id/);
  const event = await one<{ state: string; deal_id: number }>("SELECT state, deal_id FROM meta_leadgen_event WHERE leadgen_id = '9001'");
  assert.equal(event.state, "ingested");
  const deal = await one<Record<string, unknown>>(
    "SELECT d.brand, d.lead_source, d.external_lead_id, d.facebook_lead_id, d.project_type, d.property_address, d.property_zip, d.original_form, d.original_campaign, d.utm, c.first_name, c.last_name, c.email FROM deal d JOIN contact c ON c.id = d.contact_id WHERE d.id = $1",
    [event.deal_id],
  );
  assert.equal(deal.brand, "Boise Remodeling Co");
  assert.equal(deal.lead_source, "Facebook Lead Ad");
  assert.equal(deal.external_lead_id, "9001");
  assert.equal(deal.facebook_lead_id, "9001");
  assert.equal(deal.project_type, "Kitchen remodel");
  assert.equal(deal.property_address, "12 N 8th St, 83702");
  assert.equal(deal.property_zip, "83702");
  assert.equal(deal.original_form, "Boise Remodeling Co | Remodel Quote | 2026-11");
  assert.equal(deal.first_name, "Ana");
  const utm = deal.utm as Record<string, string>;
  assert.equal(utm.utm_source, "instagram");
  assert.equal(utm.meta_form_id, "1152385197288111");
  assert.equal(utm.meta_ad_name, "Kitchen carousel");
  const fields = (await one<{ fields: { label: string; value: string }[] }>("SELECT fields FROM lead_intake_submission WHERE deal_id = $1", [event.deal_id])).fields;
  assert.ok(fields.some((f) => f.label === "what_is_your_budget?" && f.value === "$40k to $60k"), "custom questions kept verbatim");
  assert.deepEqual(synced, [event.deal_id]);
  assert.equal(alerts.length, 1);
  assert.equal(alerts[0].brand, "Boise Remodeling Co");
  assert.ok(alerts[0].attribution?.some((f) => f.label === "Meta ad" && f.value === "Kitchen carousel"));

  // Meta redelivers: acknowledged, never a second lead.
  const again = await handleMetaWebhook(delivery([{ leadgen_id: "9001" }]), (t) => tasks.push(t), deps);
  assert.deepEqual(await again.json(), { received: true, saved: 0, duplicate: 1 });
  assert.equal(Number((await one<{ n: number }>("SELECT count(*)::int AS n FROM deal WHERE external_lead_id = '9001'")).n), 1);
});

test("an unknown form falls back to P5 Home Co with the form's own name, using that page's token", async () => {
  const tasks: (() => Promise<void>)[] = [];
  const record = { urls: [] as string[], auth: [] as string[] };
  await handleMetaWebhook(delivery([{ leadgen_id: "9002", page_id: "222", form_id: "5550001" }]), (t) => tasks.push(t), { env, fetch: graph(record), notify: async () => undefined });
  for (const task of tasks) await task();
  assert.deepEqual(record.auth, ["Bearer page-222-token", "Bearer page-222-token"]);
  const deal = await one<{ brand: string; original_form: string; summary: string }>("SELECT brand, original_form, summary FROM deal WHERE external_lead_id = '9002'");
  assert.equal(deal.brand, "P5 Home Co");
  assert.equal(deal.original_form, "Holiday Specials Form");
  assert.match(deal.summary, /not mapped/);
});

test("a Graph outage or a missing token keeps the lead pending for the watchdog", async () => {
  const tasks: (() => Promise<void>)[] = [];
  await handleMetaWebhook(delivery([{ leadgen_id: "9003" }]), (t) => tasks.push(t), { env, fetch: graph({ urls: [], auth: [], fail: true }) });
  for (const task of tasks) await task();
  let row = await one<{ state: string; last_error: string; attempts: number }>("SELECT state, last_error, attempts FROM meta_leadgen_event WHERE leadgen_id = '9003'");
  assert.deepEqual([row.state, row.last_error, row.attempts], ["pending", "graph-http-500-code-2", 1]);

  const noToken = { META_APP_SECRET: SECRET };
  await handleMetaWebhook(delivery([{ leadgen_id: "9004" }]), (t) => tasks.push(t), { env: noToken });
  for (const task of tasks.splice(0)) await task();
  row = await one("SELECT state, last_error, attempts FROM meta_leadgen_event WHERE leadgen_id = '9004'");
  assert.equal(row.state, "pending");
  assert.equal(row.last_error, "missing-page-token");

  // The watchdog path picks both up once Graph answers again.
  graphLeads["9003"] = { ...(graphLeads["9002"] as object), id: "9003", form_id: "965115442960999", field_data: [{ name: "full_name", values: ["Sam Lee"] }, { name: "email", values: ["sam@example.com"] }] };
  graphLeads["9004"] = { ...(graphLeads["9003"] as object), id: "9004", field_data: [{ name: "full_name", values: ["Jo Fox"] }, { name: "email", values: ["jo@example.com"] }] };
  const retried = await meta.processPendingMetaLeads(10, { env, fetch: graph({ urls: [], auth: [] }), notify: async () => undefined });
  assert.deepEqual(retried, { attempted: 2, ingested: 2 });
  assert.equal((await one<{ brand: string }>("SELECT brand FROM deal WHERE external_lead_id = '9003'")).brand, "Boise Construction Co");
});

test("brand mapping: form id, then campaign name, then P5", () => {
  assert.equal(meta.resolveMetaBrand({ id: "1", form_id: "1636211868536619" }, {}).brand, "Boise Cabinet Co");
  assert.equal(meta.resolveMetaBrand({ id: "1", form_id: "x", campaign_name: "P5 | Boise Handyman Co | Fall" }, {}).brand, "Boise Handyman Co");
  const unknown = meta.resolveMetaBrand({ id: "1", form_id: "77" }, {}, "Spring form");
  assert.deepEqual([unknown.brand, unknown.resolvedBy, unknown.formName], ["P5 Home Co", "none", "Spring form"]);
  assert.equal(meta.signatureIsValid("{}", "sha256=" + "0".repeat(64), SECRET), false);
  assert.equal(meta.signatureIsValid("{}", null, SECRET), false);
});

test("Meta contact tolerance keeps raw answers, flags malformed values and continues sync plus alerts", async () => {
  const cases = [
    { id: "9101", email: "test@meta.com", phone: "  <test lead: dummy data for phone_number>  ", phoneReview: true, emailReview: false, test: true },
    { id: "9102", email: "<bad email>", phone: "(208) 555-0141", phoneReview: false, emailReview: true, test: false },
    { id: "9103", email: "", phone: "not a phone", phoneReview: true, emailReview: false, test: false },
    { id: "9104", email: "not an email", phone: "", phoneReview: false, emailReview: true, test: false },
    { id: "9105", email: "meta-flag@example.com", phone: "", phoneReview: false, emailReview: false, test: true },
  ];
  const alerts: LeadCreatedNotifyInput[] = [];
  const syncs: number[] = [];
  for (const entry of cases) {
    graphLeads[entry.id] = {
      id: entry.id, form_id: "1152385197288111", is_test: entry.id === "9105",
      field_data: [{ name: "email", values: [entry.email] }, { name: "phone_number", values: [entry.phone] }],
    };
    const tasks: (() => Promise<void>)[] = [];
    await handleMetaWebhook(delivery([{ leadgen_id: entry.id, page_id: "1228704823655951", form_id: "1152385197288111" }]), t => tasks.push(t), {
      env, fetch: graph({ urls: [], auth: [] }),
      syncHubSpot: async id => { syncs.push(id); },
      notify: async input => { alerts.push(input.prepare ? await input.prepare() : input); },
    });
    for (const task of tasks) await task();
    const row = await one<{ state: string; phone: string | null; email: string | null; name: string; summary: string; utm: Record<string, string> }>(
      `SELECT e.state,c.phone,c.email,d.name,d.summary,d.utm FROM meta_leadgen_event e
       JOIN deal d ON d.id=e.deal_id JOIN contact c ON c.id=d.contact_id WHERE e.leadgen_id=$1`, [entry.id],
    );
    assert.equal(row.state, "ingested");
    assert.equal(row.phone, entry.id === "9102" ? "+12085550141" : entry.phone || null);
    assert.equal(row.email, entry.email || null);
    assert.equal(row.utm.meta_phone_needs_review, String(entry.phoneReview));
    assert.equal(row.utm.meta_email_needs_review, String(entry.emailReview));
    assert.equal(row.utm.meta_test_lead, String(entry.test));
    assert.equal(row.name.startsWith("TEST LEAD"), entry.test);
    if (entry.phoneReview) assert.match(row.summary, /Phone needs review/);
    if (entry.emailReview) assert.match(row.summary, /Email needs review/);
    const fields = alerts.at(-1)!.submittedFields!;
    assert.equal(fields.find(f => f.label === "phone_number")!.value, entry.phone);
    assert.equal(alerts.at(-1)!.testLead, entry.test);
  }
  assert.equal(syncs.length, cases.length);
  assert.equal(alerts.length, cases.length);
  const { validateInboundLead } = await import("../app/lib/leads/normalize.ts");
  const inbound = meta.metaInboundLead(graphLeads["9101"] as Parameters<typeof meta.metaInboundLead>[0], meta.resolveMetaBrand({ id: "9101" }, {}));
  assert.ok(validateInboundLead({ ...inbound, source: "Organic Website" }).some(e => e.field === "phone"), "other sources keep strict validation");
});

test("empty Meta contacts retain a clear rejected receipt; admin reprocess reuses saved lead and dedupes", async () => {
  const id = "9190";
  graphLeads[id] = { id, form_id: "1636211868536619", field_data: [] };
  const tasks: (() => Promise<void>)[] = [];
  await handleMetaWebhook(delivery([{ leadgen_id: id, page_id: "1228704823655951", form_id: "1636211868536619" }]), t => tasks.push(t), { env, fetch: graph({ urls: [], auth: [] }) });
  for (const task of tasks) await task();
  const rejected = await one<{ state: string; last_error: string }>("SELECT state,last_error FROM meta_leadgen_event WHERE leadgen_id=$1", [id]);
  assert.equal(rejected.state, "rejected");
  assert.match(rejected.last_error, /both submitted fields are empty/);
  // Emulate a receipt rejected by the old validator. No production data is read.
  await db.rows("UPDATE meta_leadgen_event SET lead=$2::jsonb WHERE leadgen_id=$1", [id, JSON.stringify({
    id, form_id: "1636211868536619", field_data: [{ name: "email", values: ["test@meta.com"] }, { name: "phone_number", values: ["<dummy phone>"] }],
  })]);
  let alerts = 0, syncs = 0;
  const deps = { env, fetch: (async () => { throw Error("saved lead must not be fetched again"); }) as typeof fetch,
    syncHubSpot: async () => { syncs++; }, notify: async () => { alerts++; } };
  const result = await meta.reprocessRejectedMetaLead(id, deps);
  assert.equal(result.status, "ingested");
  assert.equal((await meta.reprocessRejectedMetaLead(id, deps)).status, "skipped");
  assert.equal(alerts, 1);
  assert.equal(syncs, 1);
  assert.equal(Number((await one<{ n: number }>("SELECT count(*)::int AS n FROM deal WHERE external_lead_id=$1", [id])).n), 1);
  assert.equal((await meta.reprocessRejectedMetaLead("invalid", deps)).status, "skipped");
});

test("slow receipt storage is not falsely acknowledged and does not trigger provider work after timeout", async () => {
  const pool = globalThis.__p5Pool!;
  const original = pool.query;
  let afterRegistered = false;
  try {
    // No real DB/network: emulate one slow atomic receipt insert.
    pool.query = (async () => {
      await new Promise(resolve => setTimeout(resolve, 1900));
      return { rows: [{ leadgen_id: "slow-synthetic" }] };
    }) as typeof pool.query;
    const started = Date.now();
    const response = await handleMetaWebhook(delivery([{ leadgen_id: "9997" }]), () => { afterRegistered = true; }, { env });
    assert.equal(response.status, 503);
    assert.ok(Date.now() - started < 2000);
    await new Promise(resolve => setTimeout(resolve, 250));
    assert.equal(afterRegistered, false);
  } finally { pool.query = original; }
});

test("each brand keeps its existing form and retains proposed project answers without losing responses", () => {
  const cases = [
  {
    "brand": "P5 Home Co",
    "service": "routing",
    "formName": "P5 Home Co | Project fit | Dec 2026",
    "question": "Have you set a project budget?",
    "answer": "Yes, I have a range",
    "original": "1807836587099476"
  },
  {
    "brand": "Boise Cabinet Co",
    "service": "cabinetry",
    "formName": "Boise Cabinet Co | Project fit | Dec 2026",
    "question": "What do you need for your cabinets?",
    "answer": "Supply only",
    "original": "1636211868536619"
  },
  {
    "brand": "Boise Construction Co",
    "service": "custom-home",
    "formName": "Boise Construction Co | Project fit | Dec 2026",
    "question": "Where are you in the land search?",
    "answer": "I own the lot",
    "original": "965115442960999"
  },
  {
    "brand": "Boise Remodeling Co",
    "service": "remodel",
    "formName": "Boise Remodeling Co | Project fit | Dec 2026",
    "question": "What budget range are you considering?",
    "answer": "Under $25,000",
    "original": "1152385197288111"
  },
  {
    "brand": "Boise Handyman Co",
    "service": "repair-list",
    "formName": "Boise Handyman Co | Project fit | Dec 2026",
    "question": "How much work is on your list?",
    "answer": "One repair",
    "original": "3570634953094714"
  }
] as const;
  cases.forEach(({brand, service, formName, question, answer, original}, i) => {
    const formId = String(9000000000000000 + i);
    const pageId = "1228704823655951";
    const lead = {id: String(500000 + i), form_id: formId, field_data: [{name:question,values:[answer]}]};
    const mapping = {pages:{},forms:{[formId]:{brand,service,formName}}};
    const resolved = meta.resolveMetaBrand(lead,{pageId,formId},null,mapping);
    assert.equal(resolved.brand,brand);
    assert.equal(resolved.service,service);
    assert.equal(resolved.resolvedBy,"form");
    assert.deepEqual(meta.metaSubmittedFields(lead,resolved)[0],{label:question,value:answer});
    assert.equal(meta.resolveMetaBrand({...lead,form_id:original},{pageId}).brand,brand);
  });
});
