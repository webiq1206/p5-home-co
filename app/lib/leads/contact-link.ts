/**
 * One local contact for a person HubSpot already knows.
 *
 * A later lead that matches an existing HubSpot contact, email, or phone
 * reuses that row. Writing the same HubSpot id onto a second row hits
 * contact_hubspot_contact_id_key and leaves the lead failed even though the
 * deal was created. Match HubSpot id, then normalized email, then phone.
 */
import type { QueryResultRow } from "pg";
import { normalizeEmail, normalizePhone } from "./normalize.ts";

export const DUPLICATE_CONTACT_ERROR = "contact_hubspot_contact_id_key";

export type ContactMatch = {
  id: number;
  hubspotContactId: string | null;
  email: string | null;
  phone: string | null;
};

export type ContactWanted = {
  currentId: number;
  hubspotContactId?: string | null;
  email?: string | null;
  phone?: string | null;
};

export type ContactReuse = { id: number; via: "hubspot" | "email" | "phone" };

/** The existing person for this HubSpot id, email, or phone. Synthetic rows stay isolated. */
export async function findReusableContact(
  query: Query,
  wanted: { hubspotContactId?: string | null; email?: string | null; phone?: string | null },
): Promise<ContactReuse | null> {
  const hub = wanted.hubspotContactId?.trim() || null;
  const email = normalizeEmail(wanted.email);
  const phone = normalizePhone(wanted.phone);
  if (!hub && !email && !phone) return null;
  const rows = await query<{ id: string | number; via: ContactReuse["via"] }>(
    `SELECT id, CASE
        WHEN $1::text IS NOT NULL AND hubspot_contact_id = $1 THEN 'hubspot'
        WHEN $2::text IS NOT NULL AND lower(email) = lower($2) THEN 'email'
        ELSE 'phone' END AS via
       FROM contact
      WHERE identity_key NOT LIKE 'synthetic:%'
        AND (
          ($1::text IS NOT NULL AND hubspot_contact_id = $1)
          OR ($2::text IS NOT NULL AND lower(email) = lower($2))
          OR ($3::text IS NOT NULL AND phone = $3)
        )
      ORDER BY CASE
        WHEN $1::text IS NOT NULL AND hubspot_contact_id = $1 THEN 0
        WHEN $2::text IS NOT NULL AND lower(email) = lower($2) THEN 1
        ELSE 2 END, id
      LIMIT 1`,
    [hub, email, phone],
  );
  const row = rows[0];
  return row ? { id: Number(row.id), via: row.via } : null;
}

/** The row to keep. The current row is the fallback when nothing else matches. */
export function chooseContactRow(rows: readonly ContactMatch[], wanted: ContactWanted): number {
  const hub = wanted.hubspotContactId?.trim();
  if (hub) {
    const hit = rows.find((row) => row.hubspotContactId === hub);
    if (hit) return hit.id;
  }
  const email = normalizeEmail(wanted.email);
  if (email) {
    const hit = rows.find((row) => normalizeEmail(row.email) === email);
    if (hit) return hit.id;
  }
  const phone = normalizePhone(wanted.phone);
  if (phone) {
    const hit = rows.find((row) => normalizePhone(row.phone) === phone);
    if (hit) return hit.id;
  }
  return wanted.currentId;
}

export type FailedDeal = {
  id: number;
  contactId: number;
  hubspotDealId: string | null;
  email: string | null;
  phone: string | null;
  error: string | null;
};

export type ContactRepair = {
  dealId: number;
  fromContactId: number;
  toContactId: number;
  hubspotDealId: string;
  hubspotContactId: string;
};

/** Leads whose HubSpot sync failed on the contact id, and the existing row to use. */
export function planContactRepairs(deals: readonly FailedDeal[], contacts: readonly ContactMatch[]): ContactRepair[] {
  const plans: ContactRepair[] = [];
  for (const deal of deals) {
    if (!deal.hubspotDealId || !deal.error?.includes(DUPLICATE_CONTACT_ERROR)) continue;
    const chosen = chooseContactRow(contacts, {
      currentId: deal.contactId,
      email: deal.email,
      phone: deal.phone,
    });
    if (chosen === deal.contactId) continue;
    const contact = contacts.find((row) => row.id === chosen);
    if (!contact?.hubspotContactId) continue;
    plans.push({
      dealId: deal.id,
      fromContactId: deal.contactId,
      toContactId: chosen,
      hubspotDealId: deal.hubspotDealId,
      hubspotContactId: contact.hubspotContactId,
    });
  }
  return plans;
}

type Query = <T extends QueryResultRow>(text: string, values?: readonly unknown[]) => Promise<T[]>;

/** Point the deal at the contact HubSpot already has. Does not call HubSpot. */
export async function linkHubSpotContact(
  query: Query,
  input: { dealId: number; localContactId: number; hubspotContactId: string; email: string | null; phone: string | null },
): Promise<number> {
  const email = normalizeEmail(input.email);
  const phone = normalizePhone(input.phone);
  const rows = await query<ContactMatch & { id: string | number }>(
    `SELECT id, hubspot_contact_id AS "hubspotContactId", email, phone FROM contact
      WHERE hubspot_contact_id = $1
         OR ($2::text IS NOT NULL AND lower(email) = lower($2))
         OR ($3::text IS NOT NULL AND phone = $3)
      ORDER BY id
      LIMIT 8`,
    [input.hubspotContactId, email, phone],
  );
  const contacts = rows.map((row) => ({
    id: Number(row.id),
    hubspotContactId: row.hubspotContactId,
    email: row.email,
    phone: row.phone,
  }));
  let chosen = chooseContactRow(contacts, {
    currentId: input.localContactId,
    hubspotContactId: input.hubspotContactId,
    email: input.email,
    phone: input.phone,
  });
  if (chosen !== input.localContactId) {
    await query(`UPDATE deal SET contact_id = $2, updated_at = now() WHERE id = $1`, [input.dealId, chosen]);
  }
  const updated = await query<{ id: string | number }>(
    `UPDATE contact SET hubspot_contact_id = $2, updated_at = now()
      WHERE id = $1
        AND NOT EXISTS (
          SELECT 1 FROM contact AS other
          WHERE other.hubspot_contact_id = $2 AND other.id <> $1
        )
      RETURNING id`,
    [chosen, input.hubspotContactId],
  );
  if (!updated.length) {
    const owner = await query<{ id: string | number }>(
      `SELECT id FROM contact WHERE hubspot_contact_id = $1 AND id <> $2 LIMIT 1`,
      [input.hubspotContactId, chosen],
    );
    if (!owner[0]) return chosen;
    chosen = Number(owner[0].id);
    await query(`UPDATE deal SET contact_id = $2, updated_at = now() WHERE id = $1`, [input.dealId, chosen]);
  }
  return chosen;
}

/** Write the planned relinks. A second run changes nothing: the lead is no longer failed. */
export async function applyContactRepairs(query: Query, plans: readonly ContactRepair[]): Promise<number> {
  let applied = 0;
  for (const plan of plans) {
    const rows = await query<{ id: string | number }>(
      `UPDATE deal SET contact_id = $2, integration_sync_status = 'synced', last_integration_error = NULL, updated_at = now()
        WHERE id = $1 AND integration_sync_status = 'failed'
          AND last_integration_error ILIKE $3 AND hubspot_deal_id IS NOT NULL
        RETURNING id`,
      [plan.dealId, plan.toContactId, `%${DUPLICATE_CONTACT_ERROR}%`],
    );
    if (rows.length) applied += 1;
  }
  return applied;
}
