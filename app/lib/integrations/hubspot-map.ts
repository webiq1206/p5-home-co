/**
 * Mapping between P5 records and HubSpot properties.
 *
 * Pure and dependency-free so every mapping decision is testable without a
 * network call. The HubSpot client imports this; it holds no logic of its own.
 */

import type { Brand, DealStage, LeadSource } from "../leads/types.ts";

/**
 * P5 deal stage -> HubSpot internal stage ID, for portal 247066159.
 *
 * These do NOT match the visible labels, and that is the point. HubSpot keeps
 * a stage's original internal id when the stage is renamed, so the pipeline
 * that reads "New Lead" in the UI is stored as `appointmentscheduled`. Mapping
 * by label would look correct, compile fine, and silently file every new lead
 * under the wrong stage.
 *
 * Only `Decision Pending` was created fresh, which is why it alone has a
 * numeric id. If the pipeline is ever rebuilt these must be re-read from
 * HubSpot rather than assumed.
 */
export const STAGE_IDS: Record<DealStage, string> = {
  "New Lead": "appointmentscheduled",
  Contacting: "qualifiedtobuy",
  "Appointment Scheduled": "presentationscheduled",
  "Estimate in Progress": "decisionmakerboughtin",
  "Estimate Sent": "contractsent",
  "Decision Pending": "4182226638",
  "Closed Won": "closedwon",
  "Closed Lost": "closedlost",
};

/** The one pipeline, shared by every brand. */
export const PIPELINE_ID = "default";

/** Reverse lookup, for reading a deal back out of HubSpot. */
export const STAGE_BY_ID: Record<string, DealStage> = Object.fromEntries(
  Object.entries(STAGE_IDS).map(([stage, id]) => [id, stage as DealStage]),
) as Record<string, DealStage>;

export function stageIdFor(stage: DealStage): string {
  const id = STAGE_IDS[stage];
  if (!id) throw new Error(`No HubSpot stage id mapped for "${stage}"`);
  return id;
}

/** SLA status values as configured on the p5_sla_status property. */
const SLA_LABELS: Record<string, string> = {
  on_track: "On track",
  due_soon: "Due soon",
  breached: "Breached",
  met: "Met",
  after_hours: "After hours",
  not_applicable: "Not applicable",
};

/** HubSpot datetime properties take epoch milliseconds. */
function ms(value: Date | null): string | undefined {
  return value ? String(value.getTime()) : undefined;
}

/**
 * HubSpot date-only properties must be UTC midnight, or the API rejects them.
 * A local timestamp would otherwise land on the previous day for anyone west
 * of UTC, which is everyone here.
 */
function utcMidnight(value: Date | null): string | undefined {
  if (!value) return undefined;
  return String(Date.UTC(value.getUTCFullYear(), value.getUTCMonth(), value.getUTCDate()));
}

export type ContactSyncInput = {
  firstName: string | null;
  lastName: string | null;
  email: string | null;
  phone: string | null;
  /** The property the lead is about, written to the contact's own address fields. */
  address?: string | null;
  city?: string | null;
  state?: string | null;
  zip?: string | null;
};

/**
 * Portal 247066159's HubSpot owner for hello@p5homeco.com, the same owner the
 * inbox sync verifies before it writes anything (inbox-policy.ts OWNER). The
 * last fallback for a new record's owner, so a lead with no mapped P5 owner
 * still lands assigned to someone and the HubSpot app announces it.
 */
export const DEFAULT_HUBSPOT_OWNER_ID = "97300513";

/** Owner for a NEW contact or deal: the P5 owner's mapping, else the configured fallback. */
export function newRecordOwnerId(mappedOwnerId: string | null | undefined, env: Record<string, string | undefined> = process.env): string {
  const mapped = mappedOwnerId?.trim();
  if (mapped && /^\d+$/.test(mapped)) return mapped;
  const configured = env.HUBSPOT_TASK_OWNER_ID?.trim();
  if (configured && /^\d+$/.test(configured)) return configured;
  return DEFAULT_HUBSPOT_OWNER_ID;
}

/** The street as the contact's address: the ZIP the intake appended is its own field. */
export function streetOnly(address: string | null | undefined, zip: string | null | undefined): string | null {
  const street = address?.trim();
  if (!street) return null;
  const postal = zip?.trim();
  if (postal && street.endsWith(`, ${postal}`)) return street.slice(0, -(postal.length + 2)).trim() || null;
  return street;
}

/** Contact properties. Only non-empty values are sent, so a sync never blanks
 *  a field a human filled in on the HubSpot side. */
export function contactProperties(c: ContactSyncInput): Record<string, string> {
  const out: Record<string, string> = {};
  if (c.firstName) out.firstname = c.firstName;
  if (c.lastName) out.lastname = c.lastName;
  if (c.email) out.email = c.email;
  if (c.phone) out.phone = c.phone;
  const address = c.address?.trim();
  const city = c.city?.trim();
  const state = c.state?.trim();
  const zip = c.zip?.trim();
  if (address) out.address = address;
  if (city) out.city = city;
  if (state) out.state = state;
  if (zip) out.zip = zip;
  return out;
}

/**
 * Properties to write onto a contact that already exists. A name HubSpot
 * already has is kept: a later lead that matches the same phone or email
 * must not rename the person. A contact with no name yet still takes the
 * new one. Blank incoming fields stay omitted, so a sync never clears a
 * value a person typed in HubSpot.
 */
export function contactUpdateProperties(
  incoming: ContactSyncInput,
  existing: { firstName?: string | null; lastName?: string | null },
): Record<string, string> {
  const props = contactProperties(incoming);
  if (existing.firstName?.trim() || existing.lastName?.trim()) {
    delete props.firstname;
    delete props.lastname;
  }
  return props;
}

/**
 * HubSpot p5_project_type options for portal 247066159.
 *
 * The sentence-case labels match tools/hubspot-setup.ts PROJECT_TYPES. The
 * short slugs were added on the live portal for estimator and legacy forms.
 * A value outside this set is rejected with 400 INVALID_OPTION, which fails
 * the deal after the contact has already been upserted.
 */
export const HUBSPOT_PROJECT_TYPES = new Set<string>([
  "Custom home",
  "Semi-custom home",
  "Build on land I own",
  "Home plans or lot evaluation",
  "Kitchen remodel",
  "Bathroom remodel",
  "Whole-home remodel",
  "Addition, ADU, or basement",
  "Detached ADU",
  "Garage conversion",
  "Basement or interior unit",
  "Feasibility and permits",
  "Drywall or trim repair",
  "Mounting or installation",
  "Deck or exterior repair",
  "A multi-item home list",
  "Kitchen cabinets",
  "Bathroom vanity",
  "Built-ins or storage",
  "Whole-home cabinetry",
  "handyman",
  "re10",
  "cabinet-product",
  "cabinet-install",
  "kitchen",
  "bathroom",
  "remodel",
  "whole-home",
  "addition",
  "adu",
  "new-construction",
  "change-order",
  "rush",
]);

/** Quote labels that are not themselves HubSpot enum values. */
const PROJECT_TYPE_ALIASES: Record<string, string> = {
  "Home addition": "Addition, ADU, or basement",
  "Basement finishing": "Basement or interior unit",
  "New custom home": "Custom home",
  "Accessory dwelling unit (ADU)": "Detached ADU",
  "Custom cabinets or built-ins": "Built-ins or storage",
  "Home repairs or handyman work": "handyman",
};

/**
 * Map a visitor-facing project type to a HubSpot p5_project_type option.
 *
 * deal.project_type in Postgres stays the visitor's words. Only the HubSpot
 * property is sanitized. Unknown labels, blanks, and "Something else, or I
 * am not sure" are omitted so they cannot 400 the deal.
 */
export function hubspotProjectType(projectType: string | null | undefined): string | undefined {
  if (!projectType) return undefined;
  const trimmed = projectType.trim();
  if (!trimmed) return undefined;
  if (trimmed === "Something else, or I am not sure") return undefined;
  if (HUBSPOT_PROJECT_TYPES.has(trimmed)) return trimmed;
  const aliased = PROJECT_TYPE_ALIASES[trimmed];
  if (aliased && HUBSPOT_PROJECT_TYPES.has(aliased)) return aliased;
  return undefined;
}

export type DealSyncInput = {
  name: string;
  brand: Brand;
  stage: DealStage;
  leadSource: LeadSource;
  leadSourceDetail: string | null;
  projectType: string | null;
  propertyAddress: string | null;
  propertyCity: string | null;
  serviceArea: string | null;
  summary: string | null;
  estimatedValue: number | null;
  assignedTeamMember: string | null;
  hubspotOwnerId: string | null;
  receivedAt: Date;
  slaDeadline: Date | null;
  slaStatus: string;
  firstAttemptAt: Date | null;
  firstTwoWayAt: Date | null;
  nextAction: string | null;
  nextActionAt: Date | null;
  appointmentAt: Date | null;
  externalLeadId: string | null;
  facebookLeadId: string | null;
  originalForm: string | null;
  originalCampaign: string | null;
  closedLostReason: string | null;
  /** Stored campaign context. Sent only to verified P5 properties. */
  attribution?: Record<string, string> | null;
  /** From the two-step forms (docs/lead-intake-contract.md). All optional. */
  requestKind?: string | null;
  contactPreference?: string | null;
  bestTime?: string | null;
  timeline?: string | null;
  /** Every file on the lead, as a link the team can open. */
  files?: readonly { name: string; url: string }[];
};

/**
 * Optional P5 properties for the request details. tools/hubspot-setup.ts
 * creates them; until it has run on a portal they do not exist, and the same
 * facts travel in the deal description instead, so nothing is lost and no
 * sync fails on an unknown property.
 */
export const REQUEST_DETAIL_PROPERTIES = {
  requestKind: "p5_request_kind",
  contactPreference: "p5_contact_preference",
  bestTime: "p5_best_time",
  timeline: "p5_timeline",
  files: "p5_file_links",
} as const;

const REQUEST_KIND_LABELS: Record<string, string> = { quote: "Quote request", callback: "Callback request" };

/** The guided estimator's form name. The stored request kind stays "quote"; only the HubSpot words change. */
export const INSTANT_ESTIMATE_FORM = "Online estimator";
export const INSTANT_ESTIMATE_KIND_LABEL = "Instant preliminary estimate";

/** The words HubSpot shows for a request kind. Instant estimates are not labeled as a quote request. */
export function requestKindLabel(kind: string | null | undefined, form?: string | null): string | undefined {
  if (!kind) return undefined;
  if (kind === "quote" && form === INSTANT_ESTIMATE_FORM) return INSTANT_ESTIMATE_KIND_LABEL;
  return REQUEST_KIND_LABELS[kind] ?? kind;
}
const CONTACT_PREFERENCE_LABELS: Record<string, string> = { call: "Call", text: "Text", email: "Email" };

/** The request details as label/value pairs, in the order the team reads them. */
function requestDetailValues(d: DealSyncInput): Record<keyof typeof REQUEST_DETAIL_PROPERTIES, string | undefined> {
  return {
    requestKind: requestKindLabel(d.requestKind, d.originalForm),
    contactPreference: d.contactPreference ? CONTACT_PREFERENCE_LABELS[d.contactPreference] ?? d.contactPreference : undefined,
    bestTime: d.bestTime ?? undefined,
    timeline: d.timeline ?? undefined,
    files: d.files?.length ? d.files.map((file) => `${file.name}: ${file.url}`).join("\n") : undefined,
  };
}

const DETAIL_LABELS: Record<keyof typeof REQUEST_DETAIL_PROPERTIES, string> = {
  requestKind: "Request",
  contactPreference: "Preferred contact",
  bestTime: "Best time to call",
  timeline: "Timing",
  files: "Files",
};

/**
 * The deal description: the summary, then any request detail that has no
 * property on this portal. A callback's summary already opens with
 * "Callback request", so it reads as one in HubSpot either way.
 */
export function dealDescription(d: DealSyncInput, availableProperties?: ReadonlySet<string>): string | undefined {
  const values = requestDetailValues(d);
  const lines: string[] = [];
  for (const key of Object.keys(REQUEST_DETAIL_PROPERTIES) as (keyof typeof REQUEST_DETAIL_PROPERTIES)[]) {
    const value = values[key];
    if (!value || availableProperties?.has(REQUEST_DETAIL_PROPERTIES[key])) continue;
    lines.push(key === "files" ? `${DETAIL_LABELS[key]}:\n${value}` : `${DETAIL_LABELS[key]}: ${value}`);
  }
  const parts = [d.summary ?? "", lines.join("\n")].filter(Boolean);
  return parts.length ? parts.join("\n\n") : undefined;
}

function escapeHtml(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

/** HubSpot note body for one "Details added" submission. Links stay clickable. */
export function detailsNoteBody(lines: readonly string[]): string {
  const body = lines
    .map((line) => {
      const link = /^File: (.*) (https:\/\/\S+)$/.exec(line);
      return link
        ? `File: <a href="${escapeHtml(link[2])}">${escapeHtml(link[1])}</a>`
        : escapeHtml(line);
    })
    .join("<br>");
  return `<p><strong>Details added</strong></p><p>${body}</p>`;
}

/** One line of a note: escaped, with any https link kept clickable. */
function noteLine(label: string, value: string): string {
  const linked = escapeHtml(value).replace(/https:\/\/[^\s<>"]+/g, (url) => `<a href="${url}">${url}</a>`);
  return `<strong>${escapeHtml(label)}:</strong> ${linked.replace(/\n/g, "<br>")}`;
}

/**
 * HubSpot note body for one submission: every field it carried, then where
 * the lead came from, so nothing typed into a form is lost in HubSpot even
 * when it has no property of its own.
 */
export function submissionNoteBody(input: {
  channel: string;
  receivedAt: Date;
  fields: readonly { label: string; value: string }[];
  attribution: readonly { label: string; value: string }[];
  adminUrl?: string | null;
}): string {
  const form = input.fields.find((field) => field.label === "Form")?.value;
  const fields = input.fields.length
    ? input.fields
        .map((field) =>
          field.label === "Request" && form === INSTANT_ESTIMATE_FORM && field.value.trim().toLowerCase() === "quote"
            ? { ...field, value: INSTANT_ESTIMATE_KIND_LABEL }
            : field,
        )
        .map((field) => noteLine(field.label, field.value))
        .join("<br>")
    : "(no fields)";
  const attribution = input.attribution.map((field) => noteLine(field.label, field.value)).join("<br>");
  return [
    `<p><strong>${escapeHtml(input.channel)} submission</strong> (${escapeHtml(input.receivedAt.toISOString())})</p>`,
    `<p><strong>Everything submitted</strong><br>${fields}</p>`,
    attribution ? `<p><strong>Source and attribution</strong><br>${attribution}</p>` : "",
    input.adminUrl ? `<p>P5 admin: <a href="${escapeHtml(input.adminUrl)}">${escapeHtml(input.adminUrl)}</a></p>` : "",
  ].filter(Boolean).join("");
}

/**
 * Deal properties.
 *
 * Undefined entries are stripped rather than sent as empty strings: HubSpot
 * treats "" as "clear this field", so sending every key on every sync would
 * erase anything a person had typed in HubSpot that P5 does not track.
 */
export function dealProperties(
  d: DealSyncInput,
  availableProperties?: ReadonlySet<string>,
): Record<string, string> {
  const raw: Record<string, string | undefined> = {
    dealname: d.name,
    pipeline: PIPELINE_ID,
    dealstage: stageIdFor(d.stage),

    p5_brand: d.brand,
    p5_lead_source: d.leadSource,
    p5_lead_source_detail: d.leadSourceDetail ?? undefined,
    p5_project_type: hubspotProjectType(d.projectType),
    p5_property_address: d.propertyAddress ?? undefined,
    p5_property_city: d.propertyCity ?? undefined,
    p5_service_area: d.serviceArea ?? undefined,
    p5_assigned_team_member: d.assignedTeamMember ?? undefined,

    p5_sla_deadline: ms(d.slaDeadline),
    p5_sla_status: SLA_LABELS[d.slaStatus],
    p5_first_attempt_at: ms(d.firstAttemptAt),
    p5_first_two_way_at: ms(d.firstTwoWayAt),
    p5_next_action: d.nextAction ?? undefined,
    p5_next_action_at: ms(d.nextActionAt),
    p5_appointment_at: ms(d.appointmentAt),

    p5_external_lead_id: d.externalLeadId ?? undefined,
    p5_facebook_lead_id: d.facebookLeadId ?? undefined,
    p5_original_form: d.originalForm ?? undefined,
    p5_original_campaign: d.originalCampaign ?? undefined,
    p5_integration_sync_status: "Synced",

    description: dealDescription(d, availableProperties),
    amount: d.estimatedValue === null ? undefined : String(d.estimatedValue),
    hubspot_owner_id: d.hubspotOwnerId ?? undefined,
    closed_lost_reason: d.closedLostReason ?? undefined,
  };

  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(raw)) {
    if (v !== undefined && v !== "") out[k] = v;
  }
  const attributionFields: Record<string, string> = {
    gclid: "p5_gclid",
    gbraid: "p5_gbraid",
    wbraid: "p5_wbraid",
    fbclid: "p5_fbclid",
    utm_source: "p5_utm_source",
    utm_medium: "p5_utm_medium",
    utm_campaign: "p5_utm_campaign",
    utm_term: "p5_utm_term",
    utm_content: "p5_utm_content",
    landing_page: "p5_landing_page",
    referrer: "p5_referrer",
    service: "p5_service",
  };
  const details = requestDetailValues(d);
  for (const key of Object.keys(REQUEST_DETAIL_PROPERTIES) as (keyof typeof REQUEST_DETAIL_PROPERTIES)[]) {
    const property = REQUEST_DETAIL_PROPERTIES[key];
    const value = details[key];
    if (value && availableProperties?.has(property)) out[property] = value;
  }
  for (const [key, property] of Object.entries(attributionFields)) {
    const value = d.attribution?.[key];
    // Never guess that a custom field exists: an absent/unwritable property
    // would fail the entire CRM sync. A caller may omit the set to map no
    // optional attribution fields at all.
    if (value && availableProperties?.has(property)) out[property] = value;
  }
  return out;
}

/** Exported for the tests that guard the date-only conversion. */
export const __internal = { ms, utcMidnight };
