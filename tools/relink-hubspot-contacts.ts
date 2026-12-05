/**
 * Relink leads whose HubSpot sync failed on contact_hubspot_contact_id_key.
 *
 * Dry run by default. It prints the leads it would relink and does not write.
 *   node --experimental-strip-types tools/relink-hubspot-contacts.ts
 *
 * Apply after deploy, against this site's database. It does not call HubSpot
 * and does not create a deal:
 *   node --experimental-strip-types tools/relink-hubspot-contacts.ts --apply
 */
import { applyContactRepairs, planContactRepairs, type ContactMatch, type FailedDeal } from "../app/lib/leads/contact-link.ts";
import { query } from "../app/lib/db.ts";

const apply = process.argv.includes("--apply");

async function main() {
  if (!process.env.DATABASE_URL) {
    console.log("Dry run needs DATABASE_URL. Nothing was written.");
    console.log("After deploy: node --experimental-strip-types tools/relink-hubspot-contacts.ts");
    console.log("Then, to write: node --experimental-strip-types tools/relink-hubspot-contacts.ts --apply");
    return;
  }
  const deals = await query<FailedDeal>(
    `SELECT d.id::int AS id, d.contact_id::int AS "contactId", d.hubspot_deal_id AS "hubspotDealId",
            c.email, c.phone, d.last_integration_error AS error
       FROM deal d JOIN contact c ON c.id = d.contact_id
      WHERE d.integration_sync_status = 'failed'
        AND d.last_integration_error ILIKE '%contact_hubspot_contact_id_key%'
        AND d.hubspot_deal_id IS NOT NULL`,
  );
  const contacts = await query<ContactMatch>(
    `SELECT id::int AS id, hubspot_contact_id AS "hubspotContactId", email, phone FROM contact`,
  );
  const plans = planContactRepairs(deals, contacts);
  console.log(JSON.stringify({ apply, plans }, null, 2));
  if (!apply) {
    console.log("Dry run. No rows were changed and HubSpot was not called.");
    return;
  }
  const applied = await applyContactRepairs(query, plans);
  console.log(JSON.stringify({ applied }));
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
