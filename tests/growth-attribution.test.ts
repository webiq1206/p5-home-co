import test from "node:test";
import assert from "node:assert/strict";
import { collectAttribution, sourceFromAttribution } from "../app/lib/leads/attribution.ts";
import { growthAttribution, growthSourceLabel, normalizePlacementCode, recentTouch, summarizeSourceChannels } from "../app/lib/leads/growthAttribution.ts";
import { dealProperties, type DealSyncInput } from "../app/lib/integrations/hubspot-map.ts";
import { mergeAttribution } from "../app/quote/attribution.ts";

const print = (source: string, code: string) => ({
  utm_source: source, utm_medium: "print", utm_campaign: "neighborhood", utm_content: code,
});

test("existing printed artwork and future sign and fleet codes survive the quote and report correctly", () => {
  for (const [src, id, channel] of [
    ["usps", "m01", "USPS"], ["north_end", "n01", "North End News"],
    ["showroom", "f01", "Showroom"], ["agent", "f02", "Agent"],
    ["jobsite", "YS-001", "Jobsite"], ["truck", "TR-001", "Truck"], ["trailer", "TL-001", "Trailer"],
    ["hoa", "hoa01", "HOA"], ["flyer", "fl01", "Flyer"],
  ]) {
    const touch = print(src, id);
    const utm = collectAttribution({landing_page: "/quote?" + new URLSearchParams(touch) + "&private=skip"});
    assert.equal(sourceFromAttribution(utm), "Other");
    assert.equal(utm?.utm_content, id);
    assert.ok(!utm?.landing_page.includes("private"));
    assert.equal(growthAttribution({utm}).channel, channel);
    assert.equal(growthAttribution({utm}).code, id.toLowerCase().replace("-", ""));
  }
});

test("distinct subsequent submissions retain first campaign credit with separate latest attribution", () => {
  const utm = mergeAttribution({
    ...print("usps", "m01"), first_utm_source: "usps", first_utm_medium: "print",
    first_utm_content: "m01", first_utm_campaign: "neighborhood",
  }, print("north_end", "n01"));
  assert.equal(growthAttribution({utm}).code, "m01");
  assert.equal(growthAttribution({utm}).recentCode, "n01");
  const recent = recentTouch({...print("showroom","f01"), email:"someone@example.invalid", reported_code:"ys-001"});
  assert.ok(recent);
  assert.equal(recent.recent_email, undefined);
  assert.equal(recent.recent_reported_code, undefined);
  const result = growthAttribution({utm: {...utm,...recent}});
  assert.equal(result.code, "m01");
  assert.equal(result.recentCode, "f01");
  assert.equal(result.recentSource, "showroom");
});

test("phone sources supplement intake without redirecting credit from existing ad evidence", () => {
  const user = { reported_source: "Jobsite", reported_code: "YS-001", reported_prompt: "Near school" };
  assert.equal(growthSourceLabel({lead_source:"Phone", utm:user}), "Jobsite · YS001");
  assert.equal(growthSourceLabel({lead_source:"Phone",lead_source_detail:"YS-001"}), "Jobsite · YS001");
  assert.equal(growthSourceLabel({lead_source:"Phone",lead_source_detail:"A person called from YS-001"}), "Phone");
  assert.equal(growthSourceLabel({lead_source:"Organic Website", utm:{...user,...print("agent","f02")}}), "Agent · F02");
  assert.equal(growthSourceLabel({lead_source:"Paid Search", utm:user}), "Paid Search");
  assert.equal(growthSourceLabel({lead_source:"Organic Website", utm: {...print("usps","m01"), first_gclid:"first"}}), "Paid Search");
  assert.equal(normalizePlacementCode(" ys-001 "), "ys001");
  assert.equal(normalizePlacementCode("not an ID"), null);
  assert.equal(normalizePlacementCode("abc?token=123"), null);
  assert.equal(growthAttribution({utm:{utm_source:"meta", utm_content:"cabinet_video_v2"}}).code, null);
  assert.equal(growthAttribution({utm:{utm_source:"meta", utm_content:"cabinet_video_v2"}}).creative,"cabinet_video_v2");
});

test("HubSpot preserves source text and sends verified fields only, without changing the original campaign", () => {
  const input = {
    name:"Sample",stage:"New Lead",leadSource:"Other",leadSourceDetail:"P5 quote",
    slaStatus:"on_track",estimatedValue:null, originalCampaign:"neighborhood",
    attribution:{...print("usps","m01"),...recentTouch(print("showroom","f01")),reported_source:"Agent",reported_code:"F02"},
  } as DealSyncInput;
  const output = dealProperties(input,new Set(["p5_utm_content","p5_utm_source"]));
  assert.equal(output.p5_lead_source,"Other");
  assert.match(output.p5_lead_source_detail,/P5 quote.*USPS.*M01.*F01.*Agent.*F02/);
  assert.equal(output.p5_utm_content,"f01");
  assert.equal(output.p5_utm_source,"showroom");
  assert.equal(output.p5_utm_medium,undefined);
  assert.equal(output.p5_original_campaign,"neighborhood");
  assert.equal(dealProperties(input).p5_utm_content,undefined);
});

test("a stale landing path cannot supply missing campaign fields to an unrelated ad", () => {
  const utm = collectAttribution({utm_source:"facebook",landing_page:"/quote?utm_source=agent&utm_medium=print&utm_content=f02"});
  assert.equal(utm?.utm_content,undefined);
  assert.equal(sourceFromAttribution(utm),"Social Media");
});

test("dashboard groups first-touch channels across placements and never double-counts a later scan", () => {
  const rows = [
    {lead_source:"Other", utm: {...print("jobsite", "ys001"), ...recentTouch(print("truck", "tr001"))}},
    {lead_source:"Phone", utm:{reported_source:"Jobsite", reported_code:"YS-002"}},
    {lead_source:"Organic Website", utm:print("usps", "m01")},
    {lead_source:"Other", utm:print("usps", "m02")},
    {lead_source:"Facebook Lead Ad", utm:{utm_source:"meta"}},
  ];
  assert.deepEqual(summarizeSourceChannels(rows), [
    {source:"Jobsite", count:2}, {source:"USPS", count:2}, {source:"Facebook Lead Ad", count:1},
  ]);
});

test("manual channels and social links can be reported without creating placements", () => {
  for (const [src,label] of [["reddit","Reddit"],["facebook_marketplace","Facebook Marketplace"]]) {
    assert.equal(growthAttribution({utm:{reported_source:label}}).channel,label);
    assert.equal(growthAttribution({utm:{utm_source:src,utm_medium:"social"}}).channel,label);
  }
});
