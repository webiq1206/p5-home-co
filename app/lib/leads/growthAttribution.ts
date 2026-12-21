/** The original marketing touch owns the opportunity. A later scan is an assist.
 * Keep the CRM's ten allowed source options separate from reporting labels. */
export type SourceRow = {
  lead_source?: string | null;
  lead_source_detail?: string | null;
  original_campaign?: string | null;
  utm?: Record<string, string> | null;
};

const sources = new Map<string, string>([
  ["usps", "USPS"], ["north_end", "North End News"], ["showroom", "Showroom"], ["agent", "Agent"],
  ["jobsite", "Jobsite"], ["sign", "Jobsite"], ["yard_sign", "Jobsite"], ["truck", "Truck"],
  ["trailer", "Trailer"], ["hoa", "HOA"], ["nextdoor", "Nextdoor"], ["facebook_group", "Facebook group"],
  ["reddit", "Reddit"], ["facebook_marketplace", "Facebook Marketplace"], ["flyer", "Flyer"],
  ["facebook_groups", "Facebook group"], ["partner", "Partner"], ["event", "Event"],
  ["gbp", "Google Business Profile"], ["google_business_profile", "Google Business Profile"],
]);
export const REPORT_CHANNELS = [...new Set([
  ...sources.values(), "Referral", "Past customer", "Contractor", "Property manager",
  "Google search", "Facebook", "Instagram", "Other",
])];

export function normalizePlacementCode(value: unknown): string | null {
  if (typeof value !== "string" || !/^[a-z0-9][a-z0-9_-]{0,39}$/i.test(value.trim())) return null;
  return value.trim().toLowerCase().replace(/-/g, "");
}

export function placementName(code: string | null) {
  if (code === "m01") return "USPS";
  if (code === "n01") return "North End News";
  if (code === "f01") return "Showroom";
  if (code === "f02") return "Agent";
  if (/^ys\d+$/.test(code ?? "")) return "Jobsite";
  if (/^tr\d+$/.test(code ?? "")) return "Truck";
  if (/^tl\d+$/.test(code ?? "")) return "Trailer";
  return null;
}

const token = (value: unknown) => typeof value === "string" && /^[a-z0-9._~:-]{1,300}$/i.test(value) ? value : null;
const touchKeys = ["utm_source", "utm_medium", "utm_campaign", "utm_content", "utm_term", "gclid", "gbraid", "wbraid", "fbclid"];

/** Only trusted campaign keys from a distinct submission. Never import fields
 * like reported_source, individual contact details, URLs or arbitrary query keys. */
export function recentTouch(utm: SourceRow["utm"]): Record<string, string> | null {
  const data: Record<string, string> = {};
  for (const key of touchKeys) {
    const value = token(utm?.[key]);
    if (value) data["recent_" + key] = value;
  }
  return Object.keys(data).length ? data : null;
}

function touch(values: Record<string, string>, prefix: string) {
  const read = (key: string) => token(values[prefix + key]);
  const source = read("utm_source");
  const medium = read("utm_medium");
  const campaign = read("utm_campaign");
  const creative = read("utm_content");
  const src = source?.toLowerCase() ?? "";
  const print = /^(print|offline|qr|direct_mail)$/i.test(medium ?? "");
  const id = normalizePlacementCode(creative);
  // An arbitrary ad creative is not a physical placement, even if it has a short id.
  const code = print || (!medium && placementName(id) && (!source || sources.get(src) === placementName(id))) ? id : null;
  const social = /^(facebook|fb|instagram|ig|meta|tiktok|linkedin)$/i.test(src) || /social/i.test(medium ?? "");
  const paid = read("gclid") || read("gbraid") || read("wbraid") || /^(cpc|ppc|paidsearch|paid_search)$/i.test(medium ?? "");
  const channel = print || code ? placementName(code) ?? sources.get(src) ?? "Print"
    : sources.get(src) ?? (social ? "Social Media" : paid ? "Paid Search" : read("fbclid") ? "Social Media" : null);
  return { source, medium, campaign, creative, code, channel, print, tagged: touchKeys.some(key => read(key)) };
}

export function growthAttribution(row: SourceRow) {
  const values = row.utm ?? {};
  const first = touch(values, "first_");
  const current = touch(values, "");
  const latest = touch(values, "recent_");
  const original = first.tagged ? first : current;
  const recent = latest.tagged ? latest : current.tagged ? current : original;
  const reported = REPORT_CHANNELS.includes(values.reported_source) ? values.reported_source : null;
  // Legacy phone notes count only when the entire value is a known code.
  const oldCode = normalizePlacementCode(row.lead_source_detail);
  const reportedCode = normalizePlacementCode(values.reported_code) ?? (placementName(oldCode) ? oldCode : null);
  const raw = row.lead_source || "Unknown";
  const fallback = ["Unknown", "Other", "Phone", "Direct Email", "Manual Entry", "Referral", "Organic Website"].includes(raw);
  const useReported = fallback && !original.tagged;
  const code = original.code ?? (useReported ? reportedCode : null);
  const channel = raw === "Facebook Lead Ad" ? raw : original.channel
    ?? (useReported ? placementName(code) ?? reported : null) ?? raw;
  return {
    channel, code, source: original.source, medium: original.medium,
    campaign: original.campaign ?? row.original_campaign ?? null, creative: original.creative,
    recentCode: recent.code, recentSource: recent.source, recentCampaign: recent.campaign,
    recentCreative: recent.creative, print: original.print, reported, reportedCode,
  };
}

export function growthSourceLabel(row: SourceRow): string {
  const { channel, code } = growthAttribution(row);
  return code ? channel + " · " + code.toUpperCase() : channel;
}

/** Keep raw form provenance intact, particularly the existing estimator draft
 * and Meta identifiers. Dedicated HubSpot fields remain conditional on schema. */
export function hubSpotSourceDetail(row: SourceRow) {
  const a = growthAttribution(row);
  const detail = row.lead_source_detail;
  const info = [detail, a.print || a.code ? growthSourceLabel(row) : null];
  if (a.recentCode && a.recentCode !== a.code) info.push("Latest scan " + a.recentCode.toUpperCase());
  if (a.reported) info.push(["Reported", a.reported, a.reportedCode?.toUpperCase(), row.utm?.reported_prompt].filter(Boolean).join(" · "));
  return [...new Set(info.filter(Boolean))].join(" | ") || undefined;
}

/** The home dashboard rolls up by marketing channel. The full growth page
 * breaks out its individual placements. Input is one row per deal, not one
 * row per submission, task, referral, or contact. */
export function summarizeSourceChannels(rows: readonly SourceRow[]) {
  const totals = new Map<string, number>();
  for (const row of rows) {
    const { channel } = growthAttribution(row);
    totals.set(channel, (totals.get(channel) ?? 0) + 1);
  }
  return Array.from(totals, ([source, count]) => ({ source, count }))
    .sort((a, b) => b.count - a.count || a.source.localeCompare(b.source));
}
