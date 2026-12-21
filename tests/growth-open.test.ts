import { test } from "node:test";
import assert from "node:assert/strict";
import { placementRedirect } from "../app/lib/growth/open.ts";
import {
  normalizePlacementCode, PLACEMENT_SLUGS, PLACEMENT_SOURCES, validPair,
} from "../app/lib/growth/placement.ts";
import { growthAttribution } from "../app/lib/leads/growthAttribution.ts";

const quote = "https://p5homeco.com/quote";
const req = (headers: Record<string, string> = {}, method = "GET") => new Request(
  "https://other.invalid/r/p5/M01?next=https://other.invalid&phone=private&utm_source=other",
  { method, headers: { "user-agent": "Mozilla/5.0 Mobile Safari", ...headers } },
);

test("placement reservations agree with printed codes and CRM attribution", () => {
  for (const [input, expected] of [
    ["YS-001","jobsite"], ["TR-11","truck"], ["tl45","trailer"], ["m01","usps"],
    ["N01","north_end"], ["F01","showroom"], ["f02","agent"],
  ]) {
    for (const channel of PLACEMENT_SOURCES) assert.equal(validPair(input, channel), channel === expected);
  }
  assert.equal(normalizePlacementCode("YS-001"), "ys001");
  assert.ok(validPair("spring_1","event"));
  assert.ok(!validPair("spring_1","https://other.invalid"));
  assert.ok(!validPair("a".repeat(41),"jobsite"));
});

test("only allowlisted quote variants and tags reach the redirect; one Boise daily counter", async () => {
  for (const slug of PLACEMENT_SLUGS) {
    const calls: { sql: string; args: readonly string[] }[] = [];
    const res = await placementRedirect(req({ cookie:"private", "x-forwarded-for":"private" }), "YS-001", async (sql, args) => {
      calls.push({sql, args});
      return [{source:"jobsite", slug, location:"private"}];
    });
    assert.equal(calls.length, 2);
    assert.match(calls[0].sql, /SELECT source, slug FROM growth_placement WHERE code = \$1 AND active/);
    assert.deepEqual(calls[0].args, ["ys001"]);
    assert.match(calls[1].sql, /AT TIME ZONE 'America\/Boise'/);
    assert.match(calls[1].sql, /ON CONFLICT \(code, day\) DO UPDATE SET opens = growth_open.opens \+ 1/);
    assert.deepEqual(calls[1].args, ["ys001","jobsite",slug]);
    assert.equal(res.status, 302);
    assert.equal(res.body, null);
    assert.match(res.headers.get("cache-control")!, /no-store/);
    assert.match(res.headers.get("x-robots-tag")!, /noindex/);
    assert.equal(res.headers.get("referrer-policy"), "no-referrer");
    assert.equal(res.headers.get("set-cookie"), null);
    const url = new URL(res.headers.get("location")!);
    assert.equal(url.origin + url.pathname, quote + (slug ? "/" + slug : ""));
    const utm = Object.fromEntries(url.searchParams);
    assert.deepEqual(utm,{utm_source:"jobsite",utm_medium:"print",utm_campaign:"neighborhood",utm_content:"ys001"});
    const touch = growthAttribution({utm});
    assert.equal(touch.channel,"Jobsite");
    assert.equal(touch.code,"ys001");
  }
});

test("HEAD, previews, known bots and prefetches preserve the tagged link without recording opens", async () => {
  for (const request of [
    req({},"HEAD"), req({"user-agent":"Googlebot/2.1"}), req({"user-agent":"facebookexternalhit"}),
    req({"user-agent":"Slackbot-LinkExpanding"}), req({"user-agent":""}), req({"purpose":"preview"}),
    req({"sec-purpose":"prefetch;prerender"}), req({"next-router-prefetch":"1"}),
    req({"x-moz":"prefetch"}), req({"sec-fetch-dest":"image"}),
  ]) {
    let calls = 0;
    const res = await placementRedirect(request, "n01", async () => {
      calls++;
      return [{source:"north_end",slug:"kitchen-remodel"}];
    });
    assert.equal(calls,1);
    assert.equal(new URL(res.headers.get("location")!).searchParams.get("utm_content"),"n01");
  }
});

test("unknown, inactive, mismatched and unsafe links fall back to the untagged public quote", async () => {
  for (const code of ["../other","x/y","?a=1","🚲","", "ab@cd.example"]) {
    let calls = 0;
    const res = await placementRedirect(req(), code, async () => { calls++; return []; });
    assert.equal(calls,0);
    assert.equal(res.headers.get("location"), quote);
  }
  for (const rows of [
    [], [{source:"usps",slug:"//other.invalid"}], [{source:"usps",slug:"../admin"}],
    [{source:"usps",slug:"adu?utm_source=other"}], [{source:"agent",slug:""}],
    [{source:"arbitrary",slug:""}], [{source:null,slug:null}],
  ]) {
    let calls = 0;
    const res = await placementRedirect(req(),"m01",async () => { calls++; return rows; });
    assert.equal(calls,1);
    assert.equal(res.headers.get("location"), quote);
  }
});

test("a database outage still routes visitors, preserving attribution when only the counter fails", async () => {
  const unavailable = await placementRedirect(req(),"m01",async () => {throw Error("offline");});
  assert.equal(unavailable.headers.get("location"),quote);
  const writeError = await placementRedirect(req(),"m01",async sql => {
    if (sql.startsWith("INSERT")) throw Error("write failed");
    return [{source:"usps",slug:"kitchen-remodel"}];
  });
  assert.equal(writeError.headers.get("location"),
    quote + "/kitchen-remodel?utm_source=usps&utm_medium=print&utm_campaign=neighborhood&utm_content=m01");
});
