import { mailFrame, mailButton } from "../../../lib/p5/mailDesign.ts";
/**
 * Pricing health: is every site pricing from the release p5homeco.com published?
 *
 * Each site answers `/api/p5-estimator/release` with the release it prices from
 * (version, SHA-256 digest, where it came from) and a hash of a fixed set of
 * calculations made with it (lib/p5/pricingProbe.ts). This module asks all five,
 * runs the same calculations here on the published release, and compares.
 *
 * Green needs all of: the same version, the same release digest, a release the
 * site verified itself (not a held-over copy), and the same calculation hash.
 * A page that loads, a deploy that finished or a matching label is never enough.
 *
 * Read only everywhere but its own table. It prices nothing for a customer,
 * creates no lead and sends nothing to a customer.
 */
import { runPricingProbe, PRICING_PROBE_VERSION, type ProbeLine } from "../../../lib/p5/pricingProbe.ts";
import type { ActivePricing } from "../../../lib/p5/pricingContext.ts";

export type SiteStatus = "green" | "yellow" | "red";
export type HealthKind = "daily" | "release" | "manual";

export const PRICING_SITES = [
  { id: "p5", brand: "P5 Home Co", url: "https://p5homeco.com",
    estimators: ["Instant estimate (every brand's frame)", "Document estimator", "Scopes and estimates", "Request drafts for QuickBooks"] },
  { id: "construction", brand: "Boise Construction Co", url: "https://boiseconstruction.co", estimators: ["Document estimator", "Instant estimate (framed from p5homeco.com)"] },
  { id: "remodeling", brand: "Boise Remodeling Co", url: "https://boiseremodeling.co", estimators: ["Document estimator", "Instant estimate (framed from p5homeco.com)"] },
  { id: "cabinet", brand: "Boise Cabinet Co", url: "https://boisecabinet.co", estimators: ["Document estimator", "Instant estimate (framed from p5homeco.com)"] },
  { id: "handyman", brand: "Boise Handyman Co", url: "https://boisehandyman.co", estimators: ["Document estimator", "RE-10 repairs", "Instant estimate (framed from p5homeco.com)"] },
] as const;

export type SiteHealth = {
  id: string; brand: string; url: string; estimators: readonly string[];
  status: SiteStatus;
  /** Plain words: why it is this colour. */
  reasons: string[];
  version: string | null; digest: string | null; source: string | null;
  probeDigest: string | null; probeCases: number | null;
  build: { sha: string | null; builtAt: string | null };
  /** Calculations that differ from the published release, when the site let us read its figures. */
  differences: { id: string; code: string; expected: number | null; actual: number | null }[];
  checkedAt: string;
};

export type HealthReport = {
  status: SiteStatus; kind: HealthKind; checkedAt: string;
  expected: { version: string; digest: string; source: string; generation: number | null; probeDigest: string; probeCases: number };
  sites: SiteHealth[];
};

type Fetcher = typeof fetch;
const worst = (values: SiteStatus[]): SiteStatus => values.includes("red") ? "red" : values.includes("yellow") ? "yellow" : "green";
const price = (line: ProbeLine | undefined) => line ? line.price : null;

type SiteAnswer = {
  sha?: unknown; builtAt?: unknown;
  pricingRelease?: {
    error?: unknown; version?: unknown; digest?: unknown; source?: unknown; switchedOff?: unknown; tokenConfigured?: unknown;
    lastProblem?: unknown; probe?: { version?: unknown; cases?: unknown; digest?: unknown; missing?: unknown; lines?: unknown };
  };
};

/** Judge one site's answer against the published release. Pure. */
export function judgeSite(site: (typeof PRICING_SITES)[number], answer: SiteAnswer | null, problem: string | null,
  expected: HealthReport["expected"], expectedLines: readonly ProbeLine[], now: Date): SiteHealth {
  const base: SiteHealth = { id: site.id, brand: site.brand, url: site.url, estimators: site.estimators, status: "red", reasons: [],
    version: null, digest: null, source: null, probeDigest: null, probeCases: null,
    build: { sha: typeof answer?.sha === "string" ? answer.sha : null, builtAt: typeof answer?.builtAt === "string" ? answer.builtAt : null },
    differences: [], checkedAt: now.toISOString() };
  if (!answer) return { ...base, reasons: [problem ?? "The site did not answer."] };
  const release = answer.pricingRelease;
  if (!release) return { ...base, status: "yellow", reasons: ["This site is on an older build that does not report its pricing release. Republish it."] };
  if (release.error) return { ...base, reasons: ["The site could not read its pricing release."] };
  const text = (value: unknown) => typeof value === "string" ? value : null;
  const out: SiteHealth = { ...base, version: text(release.version), digest: text(release.digest), source: text(release.source),
    probeDigest: text(release.probe?.digest), probeCases: typeof release.probe?.cases === "number" ? release.probe.cases : null };
  const red: string[] = [], yellow: string[] = [];
  if (release.switchedOff === true) red.push("Pricing releases are switched off on this site, so it prices from the book compiled into its build.");
  if (out.digest !== expected.digest || out.version !== expected.version) {
    red.push(out.source === "baseline" && release.tokenConfigured !== true
      ? "This site has no pricing release token, so it prices from the book compiled into its build."
      : out.version === expected.version
        ? `It reports ${expected.version} but with different contents. A matching name is not a matching book.`
        : `It prices from ${out.version ?? "an unknown release"}, not ${expected.version}.`);
  }
  if (release.probe?.version !== PRICING_PROBE_VERSION) yellow.push("Its calculation check is a different edition from this site's. Republish it so the two can be compared.");
  else if (out.probeDigest !== expected.probeDigest) red.push("Its calculations do not match the published release.");
  if (typeof release.probe?.missing === "number" && release.probe.missing > 0) red.push(`${release.probe.missing} cost code${release.probe.missing === 1 ? "" : "s"} the check needs could not be priced.`);
  if (out.source === "cached") yellow.push("It could not reach p5homeco.com on its last try and is holding the last release it verified.");
  else if (release.lastProblem) yellow.push("A recent read of the release failed. It recovered.");
  if (Array.isArray(release.probe?.lines)) {
    const theirs = new Map((release.probe.lines as ProbeLine[]).map(line => [line.id, line]));
    for (const line of expectedLines) {
      const actual = price(theirs.get(line.id));
      if (actual !== line.price) out.differences.push({ id: line.id, code: line.code, expected: line.price, actual });
    }
  }
  out.status = red.length ? "red" : yellow.length ? "yellow" : "green";
  out.reasons = red.length || yellow.length ? [...red, ...yellow] : ["Same release, same digest, and every check calculation matches."];
  return out;
}

async function askSite(url: string, fetcher: Fetcher, token: string | undefined): Promise<{ answer: SiteAnswer | null; problem: string | null }> {
  try {
    const target = new URL("/api/p5-estimator/release", url);
    const headers: Record<string, string> = { accept: "application/json" };
    // The figures behind the hash are internal: asked for only with the release token, over HTTPS, of our own sites.
    if (token && token.length >= 24) { target.searchParams.set("probe", "detail"); headers.authorization = `Bearer ${token}`; }
    const response = await fetcher(target, { headers, cache: "no-store", signal: AbortSignal.timeout(25_000) });
    if (!response.ok) return { answer: null, problem: `The site answered ${response.status}.` };
    return { answer: await response.json() as SiteAnswer, problem: null };
  } catch (error) {
    return { answer: null, problem: (error as Error)?.name === "TimeoutError" ? "The site did not answer in time." : "The site could not be reached." };
  }
}

/** Ask every site and compare. Never throws; an unreachable site is a red row. */
export async function checkPricingHealth(expected: ActivePricing, kind: HealthKind, options: { fetcher?: Fetcher; now?: Date; token?: string } = {}): Promise<HealthReport> {
  const now = options.now ?? new Date();
  const probe = runPricingProbe(expected);
  const want = { version: expected.version, digest: expected.digest, source: expected.source, generation: expected.generation ?? null, probeDigest: probe.digest, probeCases: probe.cases };
  const token = options.token ?? process.env.P5_PRICING_RELEASE_TOKEN?.trim();
  const sites = await Promise.all(PRICING_SITES.map(async site => {
    const { answer, problem } = await askSite(site.url, options.fetcher ?? fetch, token);
    return judgeSite(site, answer, problem, want, probe.lines, now);
  }));
  const own: SiteStatus[] = [];
  // This site holding a copy it could not re-read, or a check that cannot price a code, is a problem of the release itself.
  if (expected.source === "cached") own.push("yellow");
  if (probe.missing.length) own.push("red");
  return { status: worst([...sites.map(site => site.status), ...own]), kind, checkedAt: now.toISOString(), expected: want, sites };
}

export const boiseDate = (now: Date): string => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Boise" }).format(now);
export const boiseHour = (now: Date): number => Number(new Intl.DateTimeFormat("en-US", { timeZone: "America/Boise", hour: "numeric", hourCycle: "h23" }).format(now));

/** The private alert. Sent only when something is wrong. No rate, cost or target in it. */
export function renderHealthAlert(report: HealthReport): { subject: string; text: string; html: string } {
  const bad = report.sites.filter(site => site.status !== "green");
  const subject = `Pricing check: ${bad.length} of ${report.sites.length} sites need attention`;
  const lines = [
    `Published pricing: ${report.expected.version}.`,
    "",
    ...report.sites.map(site => `${site.status === "green" ? "OK" : site.status === "yellow" ? "CHECK" : "PROBLEM"}  ${site.brand}: ${site.reasons.join(" ")}`),
    "",
    "Open Pricing in P5 Admin to see each site and check again: https://p5homeco.com/admin/pricing",
  ];
  const escape = (value: string) => value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  return { subject, text: lines.join("\n"), html: mailFrame({title:"Pricing release",content:`<div style="font:15px/1.5 system-ui,sans-serif;color:#222">${lines.map(line => line ? `<p style="margin:0 0 8px">${escape(line)}</p>` : "").join("")}</div>${mailButton("https://p5homeco.com/admin/pricing","Open Pricing")}`}) };
}
