import { query, queryOne } from "../db.ts";
import { activeTransport, type Transport } from "../notifications/transport.ts";
import { sendCustomerEstimate } from "./customerDelivery.ts";
import { type GuidedRow } from "./store.ts";

import { customerDue } from "./customerDue.ts";

export async function deliverCustomerOnce(id: number, transport: Transport) {
  const row = await queryOne<GuidedRow & { attempt: number }>(
    `UPDATE guided_estimate SET delivery = delivery || jsonb_build_object('customerEmail',
       jsonb_build_object('at', now(), 'ok', false, 'detail', 'Sending',
         'attempts', COALESCE((delivery->'customerEmail'->>'attempts')::int,0) + 1)),
       updated_at = now()
     WHERE id=$1 AND ${customerDue}
     RETURNING brand, token, email, first_name, last_name, price_withheld, customer_view,
               (delivery->'customerEmail'->>'attempts')::int AS attempt`, [id]);
  if (!row) return null;
  const url = "https://p5homeco.com/estimator/e/" + encodeURIComponent(row.token);
  const sent = await sendCustomerEstimate(row, url, transport);
  const result = {
    ok: sent.ok, at: new Date().toISOString(), attempts: row.attempt,
    detail: sent.ok ? row.customer_view.brandName : sent.error,
  };
  await query(`UPDATE guided_estimate SET delivery = delivery || $2::jsonb, updated_at = now()
    WHERE id=$1 AND (delivery->'customerEmail'->>'attempts')::int=$3
      AND delivery->'customerEmail'->>'ok' IS DISTINCT FROM 'true'`,
    [id, JSON.stringify({ customerEmail: result }), row.attempt]);
  return result.ok;
}

export async function recoverCustomerMail(transport = activeTransport()) {
  const ids = await query<{ id: number }>(
    `SELECT id::int FROM guided_estimate
     WHERE created_at > now() - interval '3 days' AND created_at < now() - interval '2 minutes'
       AND ${customerDue} ORDER BY created_at ASC LIMIT 3`);
  const results = await Promise.allSettled(ids.map(row => deliverCustomerOnce(row.id, transport)));
  return {
    sent: results.filter(r => r.status === "fulfilled" && r.value === true).length,
    failed: results.filter(r => r.status === "rejected" || r.value === false).length,
  };
}
