"use server";

import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { getSessionUser } from "../../../lib/auth.ts";
import { transaction } from "../../../lib/db.ts";
import { can, seesAllLeads } from "../../../lib/leads/permissions.ts";
import { SYNTHETIC_ESTIMATOR_FORM } from "../../../lib/leads/synthetic-qa.ts";
import { within } from "../../../lib/leads/leadPipeline.ts";
import { syncDealToHubSpot } from "../../../lib/integrations/hubspot.ts";
import { normalizePlacementCode, placementName, REPORT_CHANNELS } from "../../../lib/leads/growthAttribution.ts";

export type SourceResult = { ok: boolean; message: string };

/** A customer-reported source is separate evidence. It never replaces the
 * original system source, restarts an SLA, or counts as a human response. */
export async function saveReportedSource(_state: SourceResult | null, form: FormData): Promise<SourceResult> {
  const user = await getSessionUser();
  const id = Number(form.get("dealId"));
  const invalid = { ok: false, message: "This lead is unavailable. Refresh and try again." };
  if (!user?.isActive || !can(user.role, "log_outcome") || !Number.isSafeInteger(id) || id <= 0) return invalid;
  const source = String(form.get("channel") ?? "");
  const rawCode = String(form.get("code") ?? "").trim();
  const code = normalizePlacementCode(rawCode);
  const prompt = String(form.get("prompt") ?? "").trim().replace(/\s+/g, " ");
  if (!REPORT_CHANNELS.includes(source) || (rawCode && !code) || prompt.length > 120 || /[<>\u0000-\u001f]/.test(prompt)) {
    return { ok: false, message: "Choose a source, use a short code and keep the note under 120 characters." };
  }
  const expected = placementName(code);
  if (expected && expected !== source) {
    return { ok: false, message: "That code belongs to " + expected + ". Check the source or leave the code blank." };
  }
  const result = await transaction(async client => {
    const { rows } = await client.query<{ utm: Record<string, string> | null }>(
      `SELECT utm FROM deal WHERE id=$1 AND ($2::boolean OR owner_user_id=$3)
       AND original_form IS DISTINCT FROM $4 AND COALESCE(utm->>'meta_test_lead','') <> 'true'
       FOR UPDATE`, [id, seesAllLeads(user.role), user.id, SYNTHETIC_ESTIMATOR_FORM]);
    if (!rows.length) return invalid;
    const prev = rows[0].utm ?? {};
    if ((prev.reported_revision ?? "") !== String(form.get("revision") ?? "")) {
      return { ok: false, message: "Someone already updated this source. Refresh before editing." };
    }
    const previous = { reported_source: prev.reported_source, reported_code: prev.reported_code, reported_prompt: prev.reported_prompt };
    const next = { reported_source: source, reported_code: code ?? "", reported_prompt: prompt };
    await client.query(
      `UPDATE deal SET utm = COALESCE(utm, '{}'::jsonb) || $2::jsonb,
       updated_at=now(), integration_sync_status='pending' WHERE id=$1`,
      [id, JSON.stringify({ ...next, reported_revision: randomUUID() })]);
    await client.query(
      `INSERT INTO audit_log (user_id, record_type, record_id, action, previous_value, new_value, action_source)
       VALUES ($1,'deal',$2,'reported_source_saved',$3::jsonb,$4::jsonb,'admin_ui')`,
      [user.id, String(id), JSON.stringify(previous), JSON.stringify(next)]);
    return { ok: true, message: "Source saved in P5. HubSpot sync requested." };
  });
  if (result.ok) {
    await within(syncDealToHubSpot(id), 4000);
    for (const path of ["/admin", "/admin/lead-manager", "/admin/growth", "/admin/lead/" + id]) revalidatePath(path);
  }
  return result;
}
