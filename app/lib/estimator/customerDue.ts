// The cron endpoint and the existing watchdog may overlap. Claim only the
// customer step. Never replay a team notification, lead or accounting write here.
export const customerDue = `
  delivery->'qboSend'->>'ok' IS DISTINCT FROM 'true'
  AND delivery->'customerEmail'->>'ok' IS DISTINCT FROM 'true'
  AND COALESCE((delivery->'customerEmail'->>'attempts')::int,0) < 5
  AND COALESCE((delivery->'customerEmail'->>'at')::timestamptz, '-infinity') < now() - interval '10 minutes'`;
