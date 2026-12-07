/**
 * Pricing health: a site is green only on the release version, the release
 * digest, a release it verified itself and matching calculations. A page that
 * answers, or a matching label, is never enough. No test reaches a live site.
 */
import assert from "node:assert/strict";
import test from "node:test";

import { boiseDate, boiseHour, checkPricingHealth, PRICING_SITES, renderHealthAlert } from "../app/lib/pricing-release/health.ts";
import { runPricingProbe } from "../lib/p5/pricingProbe.ts";
import { baselinePricing } from "../lib/p5/pricingReleaseScope.ts";
import { digestPricingSnapshot } from "../lib/p5/pricingRelease.ts";
import type { ActivePricing } from "../lib/p5/pricingContext.ts";

const base = baselinePricing();
const published: ActivePricing = { ...base, version: "P5-BID-2026-12-04", source: "published", generation: 3 };
const probe = runPricingProbe(published);
const TOKEN = "t".repeat(32);

type Answer = Record<string, unknown> | number | Error;
const good = (over: Record<string, unknown> = {}, probeOver: Record<string, unknown> = {}) => ({
  sha: "abc1234def", builtAt: "2026-12-07T12:00:00.000Z",
  pricingRelease: { version: published.version, digest: published.digest, source: "fetched", switchedOff: false, tokenConfigured: true, lastProblem: null,
    probe: { version: probe.probeVersion, cases: probe.cases, digest: probe.digest, missing: 0, lines: probe.lines, ...probeOver }, ...over },
});
function fetcher(answers: Record<string, Answer>, seen: { url: string; auth: string | null }[] = []): typeof fetch {
  return (async (input: URL | RequestInfo, init?: RequestInit) => {
    const url = new URL(String(input));
    seen.push({ url: url.toString(), auth: (init?.headers as Record<string, string>)?.authorization ?? null });
    const answer = answers[url.hostname] ?? good();
    if (answer instanceof Error) throw answer;
    if (typeof answer === "number") return new Response("no", { status: answer });
    return Response.json(answer);
  }) as typeof fetch;
}
const run = (answers: Record<string, Answer>, seen?: { url: string; auth: string | null }[]) =>
  checkPricingHealth(published, "manual", { fetcher: fetcher(answers, seen), token: TOKEN, now: new Date("2026-12-08T04:05:00Z") });
const site = (report: Awaited<ReturnType<typeof run>>, id: string) => report.sites.find(item => item.id === id)!;

test("all five sites on the same release with matching calculations are green", async () => {
  const seen: { url: string; auth: string | null }[] = [];
  const report = await run({}, seen);
  assert.equal(report.status, "green");
  assert.equal(report.sites.length, 5);
  assert.deepEqual(report.sites.map(item => item.id).sort(), ["cabinet", "construction", "handyman", "p5", "remodeling"]);
  // Only our own five sites are asked, over HTTPS, at the release endpoint.
  assert.deepEqual(seen.map(item => new URL(item.url).origin).sort(), PRICING_SITES.map(item => item.url).sort());
  for (const item of seen) { assert.match(item.url, /^https:\/\/[^/]+\/api\/p5-estimator\/release\?probe=detail$/); assert.equal(item.auth, `Bearer ${TOKEN}`); }
});

test("a matching version label with different contents is red", async () => {
  const report = await run({ "boisecabinet.co": good({ digest: "f".repeat(64) }) });
  assert.equal(site(report, "cabinet").status, "red");
  assert.equal(report.status, "red");
});

test("a site pricing from the compiled book is red and says why", async () => {
  const report = await run({ "boisehandyman.co": good({ version: base.version, digest: base.digest, source: "baseline", tokenConfigured: false }) });
  const row = site(report, "handyman");
  assert.equal(row.status, "red");
  assert.match(row.reasons.join(" "), /no pricing release token/);
  const off = await run({ "boisehandyman.co": good({ switchedOff: true }) });
  assert.equal(site(off, "handyman").status, "red");
});

test("the same release with a different calculation is red and names the calculation", async () => {
  const lines = structuredClone(probe.lines);
  const moved = lines.find(item => item.id === "kitchen-refresh-mid")!;
  moved.price = (moved.price as number) + 100;
  const report = await run({ "boiseremodeling.co": good({}, { digest: "e".repeat(64), lines }) });
  const row = site(report, "remodeling");
  assert.equal(row.status, "red");
  assert.deepEqual(row.differences.map(item => item.id), ["kitchen-refresh-mid"]);
});

test("unreachable, an error status or an unreadable release is red; never green by default", async () => {
  const report = await run({ "boiseconstruction.co": new Error("down"), "boisecabinet.co": 503, "boisehandyman.co": { pricingRelease: { error: "unavailable" } } });
  for (const id of ["construction", "cabinet", "handyman"]) assert.equal(site(report, id).status, "red", id);
  assert.equal(site(report, "p5").status, "green");
});

test("an older build, a held-over copy and a different probe edition are yellow", async () => {
  const report = await run({
    "boiseconstruction.co": { sha: "old", builtAt: "2026-12-05T16:16:56.777Z" },
    "boisecabinet.co": good({ source: "cached" }),
    "boisehandyman.co": good({}, { version: 999, digest: "d".repeat(64), lines: undefined }),
  });
  for (const id of ["construction", "cabinet", "handyman"]) assert.equal(site(report, id).status, "yellow", id);
  assert.equal(report.status, "yellow");
  assert.match(site(report, "construction").reasons.join(" "), /older build/);
});

test("the alert names each site in plain words and carries no figure", async () => {
  const report = await run({ "boisecabinet.co": good({ digest: "f".repeat(64) }) });
  const alert = renderHealthAlert(report);
  assert.match(alert.subject, /^Pricing check: 1 of 5 sites need attention$/);
  assert.match(alert.text, /PROBLEM {2}Boise Cabinet Co/);
  assert.match(alert.text, /OK {2}P5 Home Co/);
  for (const body of [alert.text, alert.html]) {
    assert.doesNotMatch(body, /\$\s?\d/, "no dollar figure");
    assert.doesNotMatch(body, /markup|ProCraft|—/i);
  }
  assert.doesNotMatch(alert.text, /margin/i);
  assert.match(alert.text, /different contents/);
});

test("the nightly check is 9 PM in Boise, summer and winter", () => {
  assert.equal(boiseHour(new Date("2026-12-08T04:00:00Z")), 21);
  assert.equal(boiseDate(new Date("2026-12-08T04:00:00Z")), "2026-12-07");
  assert.equal(boiseHour(new Date("2026-07-08T03:00:00Z")), 21);
  assert.equal(boiseHour(new Date("2026-12-08T03:59:00Z")), 20);
});

test("a release this site could not re-read never reports green", async () => {
  const report = await checkPricingHealth({ ...published, source: "cached" }, "daily", { fetcher: fetcher({}), token: TOKEN });
  assert.equal(report.status, "yellow");
  assert.equal(digestPricingSnapshot(published.snapshot), published.digest);
});
