import { readFileSync } from "node:fs";
import test from "node:test";
import assert from "node:assert/strict";

import {
  chunkIds,
  indexBatchRead,
  planDealClosures,
  type OpenLead,
  type RemoteDeal,
} from "../app/lib/integrations/hubspot-deal-closure.ts";

const lead = (id: number, hubspotDealId: string, stage = "New Lead"): OpenLead => ({ id, stage, hubspotDealId });

test("a deleted HubSpot deal and a Closed Lost stage both close the open lead", () => {
  const leads = [lead(82, "d82"), lead(88, "d88"), lead(93, "d93")];
  const remotes = new Map<string, RemoteDeal>([
    ["d82", { id: "d82", found: false, stageId: null, closedLostReason: null }],
    ["d88", { id: "d88", found: true, stageId: "closedlost", closedLostReason: "Chose another contractor" }],
    ["d93", { id: "d93", found: true, stageId: "appointmentscheduled", closedLostReason: null }],
  ]);
  assert.deepEqual(planDealClosures(leads, remotes), [
    { leadId: 82, hubspotDealId: "d82", action: "remove" },
    { leadId: 88, hubspotDealId: "d88", action: "close-lost", reason: "Chose another contractor" },
  ]);
});

test("eleven of twenty deleted deals are all planned, and a second pass is empty", () => {
  const leads = Array.from({ length: 20 }, (_, index) => lead(81 + index, String(1000 + index)));
  const remotes = new Map<string, RemoteDeal>();
  for (const item of leads) {
    const deleted = item.id >= 82 && item.id <= 87 || item.id >= 93 && item.id <= 97;
    remotes.set(item.hubspotDealId, deleted
      ? { id: item.hubspotDealId, found: false, stageId: null, closedLostReason: null }
      : { id: item.hubspotDealId, found: true, stageId: "closedlost", closedLostReason: null });
  }
  const first = planDealClosures(leads, remotes);
  assert.equal(first.length, 20);
  assert.equal(first.filter((plan) => plan.action === "remove").length, 11);
  assert.equal(first.filter((plan) => plan.action === "close-lost").length, 9);
  const closed = leads.map((item) => ({ ...item, stage: "Closed Lost" }));
  assert.deepEqual(planDealClosures(closed, remotes), []);
  const won = leads.map((item) => ({ ...item, stage: "Closed Won" }));
  assert.deepEqual(planDealClosures(won, remotes), []);
});

test("a read that does not mention a deal does not close it", () => {
  const body = indexBatchRead({
    results: [{ id: "88", properties: { dealstage: "appointmentscheduled" } }],
    errors: [{ category: "OBJECT_NOT_FOUND", context: { ids: ["82", "83"] } }, { category: "VALIDATION_ERROR", context: { id: "84" } }],
  });
  assert.equal(body.get("82")?.found, false);
  assert.equal(body.get("83")?.found, false);
  assert.equal(body.has("84"), false);
  assert.equal(body.get("88")?.found, true);
  assert.deepEqual(planDealClosures([lead(84, "84"), lead(88, "88")], body), []);
  assert.equal(indexBatchRead({}).size, 0);
  assert.deepEqual(chunkIds(["a", "b", "c"], 2), [["a", "b"], ["c"]]);
});

test("the watchdog closes deleted and closed-lost deals, and does not email anyone for it", () => {
  const watchdog = readFileSync(new URL("../app/lib/leads/watchdog.ts", import.meta.url), "utf8");
  const closure = readFileSync(new URL("../app/lib/integrations/hubspot-operations.ts", import.meta.url), "utf8");
  assert.match(watchdog, /reconcileHubSpotDealClosures/);
  assert.match(closure, /mirrorRemovedDeal/);
  assert.match(closure, /hubspot_closed_lost/);
  assert.doesNotMatch(closure, /sendEmail|sendMail|review_request/);
  assert.doesNotMatch(readFileSync(new URL("../app/lib/integrations/hubspot-deal-closure.ts", import.meta.url), "utf8"), /—/);
});
