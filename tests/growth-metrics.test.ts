import { test } from "node:test";
import assert from "node:assert/strict";
import { growthPeriod, summariseGrowth } from "../app/admin/growth/metrics.ts";

type Deal = Parameters<typeof summariseGrowth>[0][number];

function sample(patch: Partial<Deal> = {}): Deal {
  return {
    id: "10", brand: "P5 Home Co", stage: "New Lead", received: "2027-03-15", unassigned: true, estimated_value: null,
    inbound: false, blocked: false, due: null, overdue: false, upcoming: false, attempted: false, reached: false,
    legacy: false, on_time: false, minutes: null, booked: false, held: false, qualified: false,
    lead_source: "Organic Website", lead_source_detail: null, original_campaign: null, utm: null,
    ...patch,
  };
}

const monday = new Date("2027-03-15T06:02:00.000Z");
const r = growthPeriod({ ownerId: null, start: "2027-03-08", dueDay: "2027-03-16" }, monday);

test("Boise day and Monday roll over at midnight after DST, independent of server timezone", () => {
  assert.equal(r.today, "2027-03-15");
  assert.equal(r.monday, r.today);
  const earlier = growthPeriod({ ownerId: 1 }, new Date(+monday - 3 * 60_000));
  assert.equal(earlier.today, "2027-03-14");
  assert.equal(earlier.monday, "2027-03-08");
  assert.equal(earlier.start, "2027-02-13");
  assert.throws(() => growthPeriod({ownerId: 0}, monday));
  assert.throws(() => growthPeriod({ownerId: null, end: "2027-02-29"}, monday));
  assert.throws(() => growthPeriod({ownerId: null, start: "2027-03-16"}, monday));
});

test("current follow-ups include older open deals, never closed ones, independent of cohort", () => {
  const result = summariseGrowth([
    sample({stage: "Estimate Sent", received: "2027-03-01", estimated_value: "123.45", due: "2027-03-15", overdue: true}),
    sample({stage: "Estimate Sent", due: "2027-03-15", estimated_value: "0"}),
    sample({stage: "Estimate Sent", received: "2027-03-08"}),
    sample({stage: "Decision Pending", due: "2027-03-16", received: "2026-12-10"}),
    sample({stage: "Closed Lost", overdue: true, due: "2027-03-10", received: "2027-03-09"}),
  ], r);
  assert.deepEqual([result.open, result.estimatesSent, result.estimatesDue, result.pendingDecisions], [4, 3, 3, 1]);
  assert.deepEqual([result.today, result.week, result.month, result.total.leads], [1,1,4,3]);
  assert.deepEqual([result.overdue, result.dueToday, result.dueOnDay, result.dueInRange, result.missingDate], [1,1,1,2,1]);
  assert.deepEqual([result.openValue, result.openValueKnown], [123.45, 2]);
  assert.equal(result.total.lost, 1);
  assert.equal(result.stages.reduce((n, stage) => n + stage.count, 0), result.open);
});

test("appointments held require evidence; first attempt is independent of a reply and legacy timestamps", () => {
  const result = summariseGrowth([
    sample({stage:"Appointment Scheduled", booked:true, attempted:true, minutes:2, on_time:true, reached:true}),
    sample({held:true, qualified:true, attempted:true, minutes:10}),
    sample({legacy:true, attempted:true, minutes:5000}),
    sample(),
  ], r);
  assert.deepEqual([result.total.booked, result.total.held, result.total.qualified], [2,1,1]);
  assert.deepEqual([result.firstAttempts, result.onTime, result.unverifiedAttempts, result.missingAttempt], [2,1,1,1]);
  assert.equal(result.medianMinutes, 6);
  assert.equal(result.waiting, 2);
});

test("first-touch placement wins, and only matched project forecasts are measurable", () => {
  const result = summariseGrowth([
    sample({id:"a", stage:"Closed Won", utm:{ first_utm_content:"m01", first_utm_medium:"print", utm_content:"n01", utm_medium:"print" }}),
    sample({id:"b", stage:"Closed Won", utm:{utm_content:"M01", utm_medium:"print"}}),
    sample({id:"c", stage:"Closed Won", estimated_value:"12345.00", lead_source:"Phone", lead_source_detail:"YS-001"}),
    sample({id:"d", utm:{utm_content:"N01", utm_medium:"print"}}),
  ], r, { activeProjects: 3, byDeal: new Map([
    ["a", {contract:5000, profit:-50.1}], ["b",{contract:3000, profit:null}],
  ]) });
  assert.equal(result.sources.length, 3);
  assert.equal(result.sources[0].source, "USPS");
  assert.equal(result.sources[0].leads, 2);
  assert.equal(result.sources.find(s => s.code === "ys001")?.wonValue, null);
  assert.deepEqual([result.total.won, result.total.qualified, result.total.wonValue, result.total.wonValueKnown], [3,3,8000,2]);
  assert.deepEqual([result.total.expectedProfit, result.total.profitKnown], [-50.1,1]);
  assert.equal(result.activeProjects, 3);
  const none = summariseGrowth([],r);
  assert.equal(none.openValue, null);
  assert.equal(none.total.expectedProfit, null);
  assert.equal(none.activeProjects, null);
  assert.equal(none.medianMinutes, null);
});

test("a new inbound reply takes precedence over waiting and blocked contacts stay internal", () => {
  const result = summariseGrowth([
    sample({attempted:true, inbound:true}),
    sample({attempted:true, inbound:true, blocked:true}),
    sample({attempted:true, blocked:true}),
    sample({attempted:true}),
    sample({stage:"Closed Lost", inbound:true}),
  ], r);
  assert.equal(result.needsReply, 1);
  assert.equal(result.waiting, 1);
  assert.equal(result.open, 4);
});

test("month-to-date qualification follows receipt, across brands, independently of the selected week", () => {
  const earlier = growthPeriod({ownerId:null, start:"2027-02-22", end:"2027-02-28"}, monday);
  const result = summariseGrowth([
    sample({brand:"Boise Cabinet Co", qualified:true, stage:"Closed Won"}),
    sample({brand:"Boise Cabinet Co", qualified:true, received:"2027-03-01"}),
    sample({brand:"Boise Cabinet Co", qualified:true, received:"2027-02-28"}),
    sample({brand:"Boise Remodeling Co", booked:true}),
    sample({brand:null, qualified:true}),
    sample({brand:"Unrecognized brand", stage:"Closed Won"}),
    sample({brand:"P5 Home Co", stage:"Closed Won"}),
  ], earlier);
  assert.equal(result.total.qualified, 1);
  assert.equal(result.month, 6);
  const counts = new Map(result.monthByBrand.map(row => [row.brand, row.qualified]));
  assert.equal(counts.get("Boise Cabinet Co"), 2);
  assert.equal(counts.get("Boise Remodeling Co"), 0);
  assert.equal(counts.get("Other"), 2);
  assert.equal(counts.get("P5 Home Co"), 1);
  assert.equal(result.monthByBrand.reduce((n,row) => n+row.qualified,0), 5);
});
