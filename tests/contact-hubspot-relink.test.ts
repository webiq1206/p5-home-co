import assert from "node:assert/strict";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";

import {
  applyContactRepairs,
  chooseContactRow,
  findReusableContact,
  linkHubSpotContact,
  planContactRepairs,
  type ContactMatch,
} from "../app/lib/leads/contact-link.ts";

const rows: ContactMatch[] = [
  { id: 1, hubspotContactId: "613", email: "ada@example.com", phone: "+12085550100" },
  { id: 2, hubspotContactId: null, email: "new@example.com", phone: "+12085550100" },
];

test("a returning customer reuses the contact HubSpot already has", () => {
  assert.equal(chooseContactRow(rows, { currentId: 2, hubspotContactId: "613", email: "new@example.com", phone: "+12085550100" }), 1);
  assert.equal(chooseContactRow(rows, { currentId: 2, email: "Ada@Example.com", phone: null }), 1);
  assert.equal(chooseContactRow(rows, { currentId: 9, email: null, phone: "(208) 555-0100" }), 1);
  assert.equal(chooseContactRow(rows, { currentId: 9, email: "nobody@example.com", phone: null }), 9);
});

test("the backfill links the failed lead and a second run changes nothing", async () => {
  const db = new PGlite();
  const query = async <T>(text: string, values: unknown[] = []) => (await db.query<T>(text, values)).rows;
  await db.exec(`CREATE TABLE contact (id integer PRIMARY KEY, email text, phone text, hubspot_contact_id text UNIQUE, updated_at timestamptz);
    CREATE TABLE deal (id integer PRIMARY KEY, contact_id integer, hubspot_deal_id text, integration_sync_status text, last_integration_error text, updated_at timestamptz);`);
  await db.exec(`INSERT INTO contact VALUES (1,'ada@example.com','+12085550100','613'),(2,'ada@example.com','+12085550100',NULL);
    INSERT INTO deal VALUES (101,2,'379315178216','failed','duplicate key value violates unique constraint contact_hubspot_contact_id_key');`);
  const contacts = await query<ContactMatch>(`SELECT id, hubspot_contact_id AS "hubspotContactId", email, phone FROM contact`);
  const deals = await query<{ id: number; contactId: number; hubspotDealId: string; email: string; phone: string; error: string }>(
    `SELECT d.id, d.contact_id AS "contactId", d.hubspot_deal_id AS "hubspotDealId", c.email, c.phone, d.last_integration_error AS error
       FROM deal d JOIN contact c ON c.id=d.contact_id`,
  );
  const plans = planContactRepairs(deals, contacts);
  assert.deepEqual(plans, [{ dealId: 101, fromContactId: 2, toContactId: 1, hubspotDealId: "379315178216", hubspotContactId: "613" }]);
  assert.equal(await applyContactRepairs(query, plans), 1);
  const deal = (await query<{ contact_id: number; integration_sync_status: string; last_integration_error: string | null }>(`SELECT contact_id, integration_sync_status, last_integration_error FROM deal WHERE id=101`))[0];
  assert.equal(deal.contact_id, 1);
  assert.equal(deal.integration_sync_status, "synced");
  assert.equal(deal.last_integration_error, null);
  assert.equal(await applyContactRepairs(query, plans), 0);
  const chosen = await linkHubSpotContact(query, { dealId: 101, localContactId: 2, hubspotContactId: "613", email: "ada@example.com", phone: "+12085550100" });
  assert.equal(chosen, 1);
  await db.exec(`ALTER TABLE contact ADD COLUMN identity_key text`);
  await db.exec(`UPDATE contact SET identity_key = 'email:' || email`);
  await db.exec(`INSERT INTO contact (id, email, phone, hubspot_contact_id, identity_key) VALUES (3,'other@example.com','+12085550199','900','synthetic:qa-1')`);
  const byHub = await findReusableContact(query, { hubspotContactId: "613", email: "other@example.com", phone: "+12085550199" });
  assert.deepEqual(byHub, { id: 1, via: "hubspot" });
  const byPhone = await findReusableContact(query, { email: "brand-new@example.com", phone: "+12085550100" });
  assert.deepEqual(byPhone, { id: 1, via: "phone" });
  const synthetic = await findReusableContact(query, { email: "other@example.com", phone: "+12085550199" });
  assert.equal(synthetic, null);
  await db.close();
});
