/**
 * Accept a completed estimate. Free of next/server so tests can call it with
 * a constructed Request.
 *
 * The browser sends selections and contact details. It never sends a price,
 * a quantity or a cost code, and there is nowhere in the body to put one:
 * the server prices the selections itself and returns the customer's view.
 * The response is built by customerEstimate(), which has no field that can
 * carry a cost.
 */

import { cabinetProject, readCabinets } from "./cabinetChoices.ts";
import { isDatabaseConfigured } from "../db.ts";
import { collectAttribution } from "../leads/attribution.ts";
import { savedFinance } from "../scopes/engine.ts";
import {loadProjectServiceDefaults} from "../../../lib/p5/projectServicePolicy.ts";
import { globalAcknowledgements, loadScopeSettings } from "../scopes/store.ts";
import { activeRelease, runWithPricing } from "../pricing-release/runtime.ts";
import type { ActivePricing } from "../../../lib/p5/pricingContext.ts";
import { brandConfig } from "./brands.ts";
import { flowById } from "./flows.ts";
import { customerEstimate, internalReport, priceEstimate, priceWithheld, type PriceContext, type PricedEstimate } from "./price.ts";
import { insertGuided, newToken, type GuidedRow } from "./store.ts";
import { publicEstimate, type Answers, type BrandId, type Contact, type PropertyFacts, type Submission, type Tier } from "./types.ts";

const MAX_BODY_BYTES = 24 * 1024;
const TIERS: Tier[] = ["builder", "mid", "high", "luxury"];

const text = (value: unknown, max: number): string => (typeof value === "string" ? value.replace(/\s+/g, " ").trim().slice(0, max) : "");

export type SubmitError = { field: string; message: string };

export function readContact(body: Record<string, unknown>): { contact: Contact | null; errors: SubmitError[] } {
  const raw = (body.contact ?? {}) as Record<string, unknown>;
  const errors: SubmitError[] = [];
  const firstName = text(raw.firstName, 60);
  const lastName = text(raw.lastName, 60);
  const email = text(raw.email, 160).toLowerCase();
  const phoneDigits = text(raw.phone, 40).replace(/\D/g, "").replace(/^1(?=\d{10}$)/, "");
  if (!firstName) errors.push({ field: "firstName", message: "Enter your first name." });
  if (!lastName) errors.push({ field: "lastName", message: "Enter your last name." });
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) errors.push({ field: "email", message: "Enter a valid email address." });
  if (phoneDigits.length !== 10) errors.push({ field: "phone", message: "Enter a 10-digit phone number." });
  if (errors.length) return { contact: null, errors };
  const phone = `(${phoneDigits.slice(0, 3)}) ${phoneDigits.slice(3, 6)}-${phoneDigits.slice(6)}`;
  return { contact: { firstName, lastName, email, phone, marketingConsent: raw.marketingConsent === true }, errors };
}

function readProperty(value: unknown): PropertyFacts | null {
  if (!value || typeof value !== "object") return null;
  const v = value as Record<string, unknown>;
  const n = (x: unknown, min: number, max: number) => (typeof x === "number" && Number.isFinite(x) && x >= min && x <= max ? x : null);
  const facts: PropertyFacts = {
    source: text(v.source, 120) || "public property records",
    county: text(v.county, 20) || null,
    parcel: text(v.parcel, 40) || null,
    jurisdiction: text(v.jurisdiction, 80) || null,
    permittingAuthority: text(v.permittingAuthority, 120) || null,
    zoning: text(v.zoning, 20) || null,
    subdivision: text(v.subdivision, 80) || null,
    lotAcres: n(v.lotAcres, 0.01, 2000),
    buildingSource: text(v.buildingSource, 120) || null,
    livingSqft: n(v.livingSqft, 200, 30_000),
    yearBuilt: n(v.yearBuilt, 1850, 2100),
    stories: n(v.stories, 1, 6),
    garageSpaces: n(v.garageSpaces, 1, 12),
    confirmed: v.confirmed === true,
  };
  return facts.parcel || facts.livingSqft || facts.yearBuilt || facts.lotAcres ? facts : null;
}

export type SubmitDeps = {
  /** Pricing inputs saved by the team. Defaults read them from the database. */
  loadContext?: () => Promise<PriceContext>;
  /** The approved pricing release for this request. Defaults to the active one. */
  pricingRelease?: () => Promise<ActivePricing>;
  store?: typeof insertGuided;
  /** Called once for a newly stored estimate, to run delivery after the response. */
  deliver?: (row: GuidedRow, estimate: PricedEstimate) => void;
  /** Per-address limit. Returns false to refuse. */
  allow?: (request: Request) => Promise<boolean>;
};

export async function defaultContext(): Promise<PriceContext> {
  const [settings, finance, acknowledged, projectServiceDefaults] = await Promise.all([loadScopeSettings(), savedFinance(), globalAcknowledgements(),loadProjectServiceDefaults()]);
  return { settings, finance, acknowledged,projectServiceDefaults };
}

export async function handleSubmit(request: Request, deps: SubmitDeps = {}): Promise<Response> {
  let raw: string;
  try {
    raw = await request.text();
  } catch {
    return Response.json({ ok: false, error: "Expected a JSON object." }, { status: 400 });
  }
  if (new TextEncoder().encode(raw).byteLength > MAX_BODY_BYTES) return Response.json({ ok: false, error: "Request too large." }, { status: 413 });
  let body: Record<string, unknown>;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("not an object");
    body = parsed as Record<string, unknown>;
  } catch {
    return Response.json({ ok: false, error: "Expected a JSON object." }, { status: 400 });
  }
  // Honeypot: a field no person can see or fill.
  if (text(body.company_website, 200)) return Response.json({ ok: false, error: "We could not accept that request." }, { status: 422 });

  const brand = brandConfig(text(body.brand, 20));
  const flow = flowById(text(body.project, 40));
  if (!brand || !flow || !brand.projects.includes(flow.id)) return Response.json({ ok: false, error: "That project is not available." }, { status: 400 });
  if (!brand.live) return Response.json({ ok: false, error: "This estimator is not open yet." }, { status: 403 });
  const clientKey = text(body.clientKey, 64);
  if (!/^[A-Za-z0-9-]{16,64}$/.test(clientKey)) return Response.json({ ok: false, error: "Please reload the page and try again." }, { status: 400 });
  const { contact, errors } = readContact(body);
  if (!contact) return Response.json({ ok: false, errors }, { status: 422 });

  if (deps.allow) {
    let allowed: boolean;
    try {
      allowed = await deps.allow(request);
    } catch (error) {
      // The limiter itself failed (database down). Say so plainly instead of blaming the visitor.
      console.error("[estimator] rate limit check failed:", (error as Error).message);
      return Response.json({ ok: false, error: `We could not prepare your estimate just now. Please call ${brand.phoneDisplay}.` }, { status: 503 });
    }
    if (!allowed) return Response.json({ ok: false, error: `Too many requests from this connection. Please call ${brand.phoneDisplay}.` }, { status: 429 });
  }
  if (!deps.store && !isDatabaseConfigured()) {
    console.error("[estimator] DATABASE_URL is not configured; refusing the submission.");
    return Response.json({ ok: false, error: `We could not prepare your estimate just now. Please call ${brand.phoneDisplay}.` }, { status: 503 });
  }

  const tier = (TIERS as string[]).includes(text(body.tier, 12)) ? (text(body.tier, 12) as Tier) : "mid";
  const address = text(body.address, 240) || null;
  const submission: Submission = {
    brand: brand.id as BrandId,
    project: flow.id,
    tier,
    answers: (body.answers && typeof body.answers === "object" && !Array.isArray(body.answers) ? body.answers : {}) as Answers,
    address,
    property: readProperty(body.property),
    contact,
    clientKey,
    attribution: collectAttribution((body.attribution ?? {}) as Record<string, unknown>) ?? {},
    elapsedMs: typeof body.elapsedMs === "number" && body.elapsedMs > 0 && body.elapsedMs < 86_400_000 ? Math.round(body.elapsedMs) : null,
  };

  try {
    const context = await (deps.loadContext ?? defaultContext)();
    // One approved pricing release for the whole request: the price, both projections and the stored record.
    const release = await (deps.pricingRelease ?? activeRelease)();
    const outcome = await runWithPricing(release, async () => {
      const estimate = priceEstimate(submission, context);
      if (!estimate.doc.tasks.length) return Response.json({ ok: false, error: "Choose at least one item." }, { status: 422 });
      const withheld = priceWithheld(estimate);
      // QuickBooks keeps the itemized estimate for the team and never emails it
      // to the customer (owner decision, 16 November 2026).
      const officialCopy = "after-review";
      const view = customerEstimate(estimate, { token: newToken(), address, createdAt: new Date(), officialCopy });
      // Preferences are labels only. No client-supplied text or values enter pricing.
      const looks=cabinetProject(estimate.project) ? readCabinets(body.cabinet) : [];
      if (looks.length) view.summary = [...view.summary, ...looks.map(l=>"Cabinet preference: "+l.label)];
      const { row, created } = await (deps.store ?? insertGuided)({
        submission: { ...submission, tier: estimate.tier, answers: estimate.answers },
        estimate,
        customerView: view,
        internal: internalReport(estimate),
        priceWithheld: withheld,
      });
      return { row, created, estimate };
    });
    if (outcome instanceof Response) return outcome;
    const { row, created, estimate } = outcome;
    if (created) deps.deliver?.(row, estimate);
    // A repeat returns the estimate stored the first time, never a second one.
    // publicEstimate also strips division prices from an estimate stored before 16 November 2026.
    return Response.json({ ok: true, estimate: publicEstimate(row.customer_view) }, { status: created ? 201 : 200 });
  } catch (error) {
    console.error("[estimator] submit failed:", (error as Error).message);
    return Response.json({ ok: false, error: `We could not prepare your estimate just now. Please call ${brand.phoneDisplay}.` }, { status: 500 });
  }
}

// Planning is read-only. No draft, lead, token, delivery or analytics conversion.
// The submit path always calculates again, never trusting a displayed amount.
export async function handlePreview(request: Request, deps: Pick<SubmitDeps,"allow"|"loadContext"|"pricingRelease"> = {}) {
  const fail = (status:number) => Response.json({ok:false},{status});
  if (!request.headers.get("content-type")?.startsWith("application/json")) return fail(415);
  if (Number(request.headers.get("content-length")) > MAX_BODY_BYTES) return fail(413);
  let data;
  try {
    const s = await request.text();
    if (s.length > MAX_BODY_BYTES) return fail(413);
    data = JSON.parse(s);
  } catch { return fail(400); }
  if (!Array.isArray(data?.items) || !data.items.length || data.items.length > 8) return fail(400);
  const brand = brandConfig(text(data.brand,32));
  if (!brand?.live) return fail(400);
  const inputs: Parameters<typeof priceEstimate>[0][] = [];
  for (const item of data.items) {
    const flow = flowById(text(item?.project,40));
    if (!flow || !brand.projects.includes(flow.id) || !TIERS.includes(item.tier) ||
        !item.answers || typeof item.answers !== "object" || Array.isArray(item.answers)) return fail(422);
    inputs.push({ brand:brand.id,project:flow.id,answers:item.answers as Answers,tier:item.tier as Tier,address:null,property:readProperty(data.property) });
  }
  try {
    if (deps.allow && !await deps.allow(request)) return fail(429);
    const [context,release] = await Promise.all([(deps.loadContext ?? defaultContext)(),(deps.pricingRelease ?? activeRelease)()]);
    const ranges = await runWithPricing(release, async () => inputs.map(input => {
      const priced = priceEstimate(input,context);
      if (!priced.doc.tasks.length || priceWithheld(priced)) return null;
      return {low:priced.range.low,high:priced.range.high};
    }));
    return Response.json({version:release.version,ranges},{headers:{"Cache-Control":"private, no-store"}});
  } catch { return fail(503); }
}
