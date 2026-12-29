/**
 * A draft estimate for a request that came with no price (owner, 29 November
 * 2026: "We need to make sure that all estimates are being created in qbo").
 *
 * The brand sites no longer compute a planning range of their own, so a
 * request form arrives with words and no figure. So that every lead still
 * has an estimate in QuickBooks to edit and send, the request is priced
 * here, by the SAME engine as the instant estimator and from the same
 * released cost book: the project the request names, at the estimator's
 * typical dimensions, mid finish. Nothing in it is the old engines' number.
 *
 * It is a starting point for a person, and says so on the estimate: the
 * customer was not shown this price and gave no dimensions. It is created
 * unsent, like every estimate the websites create.
 *
 * REQUEST_DRAFT_QBO=off turns it off.
 */

import { BRAND_CONFIGS } from "../estimator/brands.ts";
import { flowById } from "../estimator/flows.ts";
import { priceEstimate, priceWithheld, type PriceContext } from "../estimator/price.ts";
import type { BrandId, Submission } from "../estimator/types.ts";
import type { ActivePricing } from "../../../lib/p5/pricingContext.ts";
import { MAX_SITE_ESTIMATE_LINES, type SiteEstimate, type SiteEstimateLine } from "./intakeContract.ts";

export function requestDraftsOn(env: Readonly<Record<string, string | undefined>> = process.env): boolean {
  return env.REQUEST_DRAFT_QBO !== "off";
}

/** Words in a request that name a project the estimator prices. Checked in order: the specific before the general. */
const PROJECT_WORDS: [string, RegExp][] = [
  ["adu", /\b(adu|accessory dwelling|in-?law|granny|casita|garage conversion)\b/i],
  ["garage-shop", /\b(detached garage|garage|shop|pole barn|outbuilding)\b/i],
  ["custom-home", /\b(custom home|new home|new construction|new build|home build|build (a|my|our) (home|house)|build on (my|our|your) lot)\b/i],
  ["addition", /\b(addition|add(ing)? (a|on)|second stor(y|ey)|bump[- ]?out)\b/i],
  ["kitchen-cabinets", /\bkitchen cabinet|cabinets? for (a|the|my|our) kitchen\b/i],
  ["bathroom-vanity", /\b(vanity|vanities|bath(room)? cabinet)/i],
  ["cabinet-refresh", /\b(reface|refacing|refinish(ing)? cabinet|cabinet (refresh|refinish|paint))/i],
  ["built-ins", /\b(built-?ins?|bookshel(f|ves)|mudroom|closet|pantry|entertainment|media (wall|center)|laundry cabinet|garage cabinet)/i],
  ["kitchen-remodel", /\bkitchen/i],
  ["bathroom-remodel", /\b(bath(room)?|shower|tub)\b/i],
  // A brand that sells cabinets, asked about a kitchen or a bath, is being asked for cabinets.
  ["kitchen-cabinets", /\bkitchen/i],
  ["bathroom-vanity", /\bbath/i],
  ["basement-finish", /\bbasement/i],
  ["whole-home", /\b(whole[- ]?(home|house)|full (home|house)|entire (home|house)|home remodel|house remodel|gut)\b/i],
  ["flooring", /\b(floor(ing|s)?|lvp|hardwood|carpet|tile floor)\b/i],
  ["interior-paint", /\b(paint(ing)?|repaint)\b/i],
  ["kitchen-cabinets", /\bcabinet/i],
];

/** Words that name one of the handyman jobs the estimator prices. A job named is counted once. */
const HANDYMAN_WORDS: [string, RegExp][] = [
  ["faucet", /\bfaucet/i],
  ["toilet-replace", /\b(replace|new|install)\b[^.;]{0,30}\btoilet/i],
  ["toilet-repair", /\b(running|leak(ing|y)?|fix|repair)\b[^.;]{0,30}\btoilet|\btoilet\b[^.;]{0,30}\b(runs|running|leak)/i],
  ["disposal", /\bdisposal/i],
  ["caulk-tub", /\b(re-?caulk|caulk)\b[^.;]{0,30}\b(tub|shower)/i],
  ["fan", /\bceiling fan/i],
  ["light", /\blight fixture|\b(swap|replace|install|hang)\b[^.;]{0,20}\b(light|chandelier|pendant)/i],
  ["gfci", /\bgfci/i],
  ["outlet", /\b(outlet|switch|receptacle)/i],
  ["smoke", /\b(smoke|carbon monoxide|co) (detector|alarm)/i],
  ["patch-medium", /\b(large|big|medium)\b[^.;]{0,20}\b(drywall|hole|patch)/i],
  ["patch-small", /\b(drywall|sheetrock)\b[^.;]{0,20}\b(patch|repair|hole)|\bhole in (the|a|my) wall|\bpatch\b[^.;]{0,15}\b(drywall|wall|hole)/i],
  ["paint-room", /\bpaint\b[^.;]{0,25}\b(room|bedroom|wall|walls|office|hallway|bathroom|kitchen)/i],
  ["trim-caulk", /\b(caulk|paint)\b[^.;]{0,20}\b(trim|baseboard)/i],
  ["door-hang", /\b(hang|install|replace)\b[^.;]{0,20}\b(interior )?door\b/i],
  ["door-adjust", /\b(sticking|sticks|rubbing|won't (close|latch)|adjust)\b[^.;]{0,20}\bdoor|\bdoor\b[^.;]{0,20}\b(sticks|sticking|rubs|won't (close|latch))/i],
  ["weatherstrip", /\bweather ?strip/i],
  ["hang-heavy", /\bheavy\b[^.;]{0,15}\b(mirror|art|picture)/i],
  ["hang-art", /\b(hang|mount)\b[^.;]{0,20}\b(picture|pictures|mirror|art|frame)/i],
  ["shelf", /\b(shelf|shelves|shelving)\b/i],
  ["blinds", /\b(blinds|curtain rod|shades)\b/i],
  ["grab-bar", /\bgrab bar/i],
  ["furniture", /\bassembl(e|y)\b|\bfurniture\b/i],
  ["fence-post", /\bfence post/i],
  ["fence-boards", /\bfence\b/i],
  ["gate", /\bgate\b/i],
  ["gutters-2", /\bgutters?\b[^.;]{0,30}\b(two|2)[- ]stor/i],
  ["gutters-1", /\bgutters?\b/i],
  ["dryer-vent", /\bdryer vent/i],
];

/** The handyman jobs a request names, as the estimator's own answer (each once). Empty when it names none. */
export function handymanJobsFor(...texts: (string | null | undefined)[]): Record<string, number> {
  const text = texts.filter(Boolean).join(". ");
  const jobs: Record<string, number> = {};
  for (const [job, words] of HANDYMAN_WORDS) {
    if (!words.test(text)) continue;
    // The specific wins over the general it would also match.
    if (job === "outlet" && jobs.gfci) continue;
    if (job === "fence-boards" && jobs["fence-post"]) continue;
    if (job === "gutters-1" && jobs["gutters-2"]) continue;
    if (job === "hang-art" && jobs["hang-heavy"]) continue;
    if (job === "patch-small" && jobs["patch-medium"]) continue;
    jobs[job] = 1;
  }
  return jobs;
}

/** The estimator project a request names, among the ones its brand offers. Null when it names none. */
export function projectForRequest(brandName: string, ...texts: (string | null | undefined)[]): { brand: BrandId; project: string } | null {
  const entry = Object.entries(BRAND_CONFIGS).find(([, config]) => config.name === brandName);
  if (!entry) return null;
  const [brand, config] = entry as [BrandId, (typeof BRAND_CONFIGS)[BrandId]];
  for (const raw of texts) {
    const text = (raw ?? "").trim();
    if (!text) continue;
    // A site may send the estimator's own project id.
    const id = text.toLowerCase().replace(/[\s_]+/g, "-");
    if (config.projects.includes(id) && flowById(id)) return { brand, project: id };
    for (const [project, words] of PROJECT_WORDS) {
      if (config.projects.includes(project) && words.test(text)) return { brand, project };
    }
  }
  // Repairs and small jobs: the request has to name at least one job the estimator prices.
  if (config.projects.includes("handyman") && Object.keys(handymanJobsFor(...texts)).length) return { brand, project: "handyman" };
  return null;
}

export type RequestDraft = { estimate: SiteEstimate; project: string; projectTitle: string } | { estimate: null; reason: string };

const cents = (n: number) => Math.round(n * 100) / 100;

/**
 * Price the project a request names. Pure: the caller supplies the pricing
 * inputs and runs it inside the release in force.
 */
export function buildRequestDraft(brandName: string, texts: (string | null | undefined)[], context: PriceContext, release?: ActivePricing | null): RequestDraft {
  const match = projectForRequest(brandName, ...texts);
  if (!match) return { estimate: null, reason: "The request does not name a project the estimator prices, so no draft estimate was made." };
  const submission: Submission = {
    brand: match.brand,
    project: match.project,
    tier: "mid",
    answers: match.project === "handyman" ? { tasks: handymanJobsFor(...texts) } : {},
    address: null,
    property: null,
    contact: { firstName: "", lastName: "", email: "", phone: "", marketingConsent: false },
    clientKey: "request-draft",
    attribution: {},
    elapsedMs: null,
  };
  const priced = priceEstimate(submission, context);
  if (!priced.doc.tasks.length) return { estimate: null, reason: `A ${priced.projectTitle} request needs the customer's choices before it can be priced, so no draft estimate was made.` };
  if (priceWithheld(priced)) return { estimate: null, reason: `The typical ${priced.projectTitle} could not be priced from the cost book (${priced.review.map((r) => r.code).join(", ") || "review"}), so no draft estimate was made.` };
  // Use the same priced sales rows as guided estimates. Carry only the
  // service SKU, never a caller-selected QuickBooks ID or an internal cost.
  let lines: SiteEstimateLine[] = priced.pricing.lines
    .filter((line) => !line.optional && line.price > 0)
    .map((line) => ({
      ...(line.sku ? { sku: line.sku } : {}),
      title: (line.description || line.item).slice(0, 200),
      description: null,
      quantity: line.quantity && line.quantity > 0 ? line.quantity : null,
      unit: line.unit ?? null,
      amount: cents(line.price),
      division: line.item === "Cabinet Product" || line.item === "Cabinet Installation" || line.item === "Cabinet Freight and Delivery"
        ? line.item : line.division ?? null,
    }));
  // Compact only ordinary work. Preserve each fixed service and each distinct
  // cabinet sales group so no project hours get folded into a trade total.
  if (lines.length > MAX_SITE_ESTIMATE_LINES) {
    const groups = new Map<string, number>();
    for (const row of lines) {
      if (row.sku) continue;
      const group = row.division ?? "90";
      groups.set(group, cents((groups.get(group) ?? 0) + row.amount));
    }
    lines = [
      ...Array.from(groups, ([division, amount]) => ({
        title: /^\d{2}$/.test(division) ? "Division " + division : division,
        description: null, quantity: null, unit: null, amount, division,
      })),
      ...lines.filter((line) => line.sku),
    ];
  }
  if (!lines.length || lines.length > MAX_SITE_ESTIMATE_LINES) return { estimate: null, reason: `The typical ${priced.projectTitle} has no lines a draft estimate can carry.` };
  const base = cents(lines.reduce((sum, line) => sum + line.amount, 0));
  const version = release?.version ?? priced.versions.pricingRelease?.version ?? priced.versions.costBook;
  return {
    project: match.project,
    projectTitle: priced.projectTitle,
    estimate: {
      kind: "request-draft",
      low: cents(Math.min(priced.range.low, base)),
      high: cents(Math.max(priced.range.high, base)),
      base,
      label: match.project === "handyman" ? `${priced.projectTitle}: ${priced.summary.join(", ")}`.slice(0, 200) : `${priced.projectTitle}, typical size, mid finish`,
      lines,
      verified: true,
      notes: [
        match.project === "handyman"
          ? `Draft priced by the instant estimator's engine (pricing release ${version}) for the jobs the request names, one of each. The customer was not shown this price.`
          : `Draft priced by the instant estimator's engine (pricing release ${version}) at its typical dimensions. The customer gave no dimensions and was not shown this price.`,
      ],
    },
  };
}

/** Price it with the saved pricing inputs, inside the pricing release in force. Null reason-carrying result when nothing can be drafted. */
export async function requestDraft(brandName: string, texts: (string | null | undefined)[]): Promise<RequestDraft> {
  if (!projectForRequest(brandName, ...texts)) return buildRequestDraft(brandName, texts, {});
  const [{ defaultContext }, { activeRelease, runWithPricing }] = await Promise.all([import("../estimator/submit.ts"), import("../pricing-release/runtime.ts")]);
  const [context, release] = await Promise.all([defaultContext(), activeRelease()]);
  return runWithPricing(release, async () => buildRequestDraft(brandName, texts, context, release));
}
