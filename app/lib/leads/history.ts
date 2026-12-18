import { createHash } from "node:crypto";
import { query, transaction } from "../db.ts";

// 75 saved inquiries plus seven dated, reference-only Facebook events.
// Whole-file integrity pin for a single approved production export. Never accept
// a caller-selected hash, a partial batch or even a single changed field.
export const snapshot = {
  digest: "8ebeacd41cf1a3b4bc6695c971fd967b72e82f13c2b8b40c1874e139ea4cdd4d", bytes: 112662, rows: 82,
  expires: Date.parse("2026-12-23T00:00:00Z")
} as const;

export async function readSnapshot(request: Request, pin: { digest: string; bytes: number; rows: number }) {
  if (request.headers.get("content-type") !== "application/octet-stream" ||
      request.headers.get("content-length") !== String(pin.bytes) || !request.body) return null;
  const reader = request.body.getReader();
  const bytes = Buffer.alloc(pin.bytes);
  let offset = 0;
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    if (offset + value.length > bytes.length) { await reader.cancel(); return null; }
    bytes.set(value, offset);
    offset += value.length;
  }
  if (offset !== pin.bytes || createHash("sha256").update(bytes).digest("hex") !== pin.digest) return null;
  const data = JSON.parse(bytes.toString("utf8"));
  return Array.isArray(data) && data.length === pin.rows ? data : null;
}

export async function recordHistory(data: { id: string }[]) {
  if (!data.length || data.some(row => !row.id) || new Set(data.map(row => row.id)).size !== data.length)
    throw new Error("Incomplete history batch");
  await transaction(async client => {
    const batch = [JSON.stringify(data)];
    await client.query(`INSERT INTO archived_inquiry (source_id, inquiry)
      SELECT i->>'id', i FROM jsonb_array_elements($1::jsonb) AS i
      ON CONFLICT (source_id) DO NOTHING`, batch);
    const saved = await client.query(`SELECT a.source_id FROM archived_inquiry a
      JOIN jsonb_array_elements($1::jsonb) i ON a.source_id = i->>'id' AND a.inquiry = i`, batch);
    if (saved.rows.length !== data.length) throw new Error("History verification failed");
  });
}

// Never infer a brand from an old unmapped Facebook record or tie two
// projects together by phone. The two sources share a search, not a key.
export async function findInquiries(role: string) {
  if (role !== "administrator") return null;
  return query(`SELECT d.id::text AS id, d.brand, d.project_type AS project, d.stage AS status,
      d.received_at AS received, concat_ws(' ', c.first_name, c.last_name) AS name,
      c.phone, c.email, d.property_city AS city, NULL::jsonb AS history
    FROM deal d JOIN contact c ON c.id = d.contact_id
    UNION ALL SELECT source_id,
      CASE WHEN inquiry->>'lead_source' LIKE 'boiseremodeling.co%' THEN 'Boise Remodeling Co'
           WHEN inquiry->>'lead_source' = 'boisecabinet.co' THEN 'Boise Cabinet Co'
           WHEN inquiry->>'lead_source' = 'boiseconstruction.co' THEN 'Boise Construction Co'
           ELSE 'Facebook' END, inquiry->>'system_category', inquiry->>'status',
      (inquiry->>'created_at')::timestamp AT TIME ZONE 'UTC', inquiry->>'full_name',
      inquiry->>'phone', inquiry->>'email', inquiry->>'city', inquiry
    FROM archived_inquiry ORDER BY received DESC, id`);
}
