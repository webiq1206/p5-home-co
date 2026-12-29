/**
 * A request that arrives with no price still gets a draft estimate for
 * QuickBooks, priced by the instant estimator's engine from the cost book
 * (owner, 29 November 2026: "We need to make sure that all estimates are
 * being created in qbo").
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { BRAND_CONFIGS } from "../app/lib/estimator/brands.ts";
import { readSiteEstimate } from "../app/lib/leads/intakeContract.ts";
import { buildRequestDraft, handymanJobsFor, projectForRequest, requestDraftsOn } from "../app/lib/leads/request-draft.ts";
import { siteEstimatePricing, siteEstimateTool } from "../app/lib/leads/site-estimate.ts";

test("the words of a request name the project, among the ones its brand offers", () => {
  const pick = (brand: string, ...texts: (string | null)[]) => projectForRequest(brand, ...texts)?.project ?? null;
  assert.equal(pick("Boise Remodeling Co", "Kitchen remodel"), "kitchen-remodel");
  assert.equal(pick("Boise Remodeling Co", null, "", "We want to redo our primary bathroom and shower"), "bathroom-remodel");
  assert.equal(pick("Boise Remodeling Co", "whole-home"), "whole-home");
  assert.equal(pick("Boise Remodeling Co", "Finish the basement"), "basement-finish");
  assert.equal(pick("Boise Remodeling Co", "Room addition"), "addition");
  assert.equal(pick("Boise Construction Co", "New construction", "custom home on our lot"), "custom-home");
  assert.equal(pick("Boise Construction Co", "Detached ADU"), "adu");
  assert.equal(pick("Boise Construction Co", "30x40 shop"), "garage-shop");
  assert.equal(pick("Boise Cabinet Co", "Kitchen"), "kitchen-cabinets");
  assert.equal(pick("Boise Cabinet Co", "bathroom vanity"), "bathroom-vanity");
  assert.equal(pick("Boise Cabinet Co", "Mudroom built-ins"), "built-ins");
  assert.equal(pick("Boise Handyman Co", "Paint two bedrooms"), "interior-paint");
  // Repairs: the jobs the request names, each once, the specific over the general.
  assert.equal(pick("Boise Handyman Co", "Handyman", "Replace the kitchen faucet and a GFCI outlet, and my bedroom door sticks"), "handyman");
  assert.deepEqual(handymanJobsFor("Replace the kitchen faucet and a GFCI outlet, and my bedroom door sticks"), { faucet: 1, gfci: 1, "door-adjust": 1 });
  assert.deepEqual(handymanJobsFor("Clean gutters on a two story house; replace a fence post"), { "fence-post": 1, "gutters-2": 1 });
  assert.deepEqual(handymanJobsFor("Need some help around the house"), {});
  const repairs = buildRequestDraft("Boise Handyman Co", ["Handyman", "Replace a faucet and install a ceiling fan"], {});
  assert.ok(repairs.estimate && repairs.estimate.lines.length >= 2, "the named jobs are priced");
  assert.match(repairs.estimate!.notes[0], /one of each/);
  // A brand is never given a project it does not offer, and unknown words name nothing.
  assert.equal(pick("Boise Handyman Co", "Kitchen remodel"), null);
  assert.equal(pick("Boise Handyman Co", "Need some help around the house"), null);
  assert.equal(pick("Boise Remodeling Co", "Something else entirely"), null);
  assert.equal(pick("Not a brand", "Kitchen remodel"), null);
});

test("every project a brand offers is drafted from the cost book, or says plainly why not", () => {
  let drafted = 0;
  for (const config of Object.values(BRAND_CONFIGS)) {
    if (!config.live) continue;
    for (const project of config.projects) {
      const draft = buildRequestDraft(config.name, [project], {});
      if (!draft.estimate) {
        assert.match(draft.reason, /no draft estimate|no lines/, `${config.name} ${project}`);
        continue;
      }
      drafted++;
      const e = draft.estimate;
      assert.equal(e.kind, "request-draft");
      assert.equal(e.verified, true);
      assert.ok(e.lines.length > 0 && e.lines.length <= 60, `${config.name} ${project}: ${e.lines.length} lines`);
      assert.equal(Math.round(e.lines.reduce((sum, line) => sum + line.amount, 0) * 100), Math.round(e.base * 100), "the lines are the total, to the cent");
      assert.ok(e.low <= e.base && e.base <= e.high, `${config.name} ${project}: the total sits inside its range`);
      assert.match(e.notes[0], /was not shown this price/);
      // The estimate reader takes it from this server, exactly as built.
      const read = readSiteEstimate(e, { internal: true });
      assert.equal(read.problem, null, `${config.name} ${project}: ${read.problem}`);
      assert.equal(read.estimate?.base, e.base);
      // What goes to QuickBooks carries customer prices only.
      const pricing = siteEstimatePricing(config.name as never, read.estimate!);
      assert.ok(pricing.lines.every((line) => line.cost === null));
      // QuickBooks holds customer prices only: no internal word in a line or a note.
      assert.equal(/cost|margin|mark-?up|profit|overhead|contingenc/i.test(JSON.stringify([e.lines, e.notes, e.label])), false, `${config.name} ${project}: an internal word would reach QuickBooks`);
    }
  }
  assert.ok(drafted >= 10, `only ${drafted} projects could be drafted`);
});

test("a post can never claim to be a draft priced here, and the switch turns drafting off", () => {
  const body = { kind: "request-draft", low: 1000, high: 2000, base: 1500 };
  assert.equal(readSiteEstimate(body).estimate, null);
  assert.equal(readSiteEstimate(JSON.stringify(body)).estimate, null);
  assert.equal(readSiteEstimate(body, { internal: true }).estimate?.kind, "request-draft");
  assert.equal(requestDraftsOn({}), true);
  assert.equal(requestDraftsOn({ REQUEST_DRAFT_QBO: "off" }), false);
  assert.match(siteEstimateTool("request-draft", "Boise Remodeling Co"), /^Draft estimate for a request on Boise Remodeling Co/);
});

test("the intake drafts only for a request: never a callback, the guided estimator or the document estimator", () => {
  const handler = readFileSync(new URL("../app/api/leads/intake/handler.ts", import.meta.url), "utf8");
  assert.ok(handler.includes('extras.requestKind !== "callback" && ![DOCUMENT_ESTIMATE_FORM, PROJECT_REQUEST_FORM].includes('));
  assert.ok(handler.includes("if (deps.skipLeadAlert || alerts.siteEstimate || !(dealId > 0)) return;"));
});

test("request drafts keep fixed service items separate from cabinet sales", () => {
  const draft = buildRequestDraft("Boise Cabinet Co", ["kitchen-cabinets"], {});
  assert.ok(draft.estimate);
  const estimate = readSiteEstimate(draft.estimate, { internal: true }).estimate;
  assert.ok(estimate);
  const pricing = siteEstimatePricing("Boise Cabinet Co", estimate);
  const services = pricing.lines.filter(line => line.sku);
  assert.deepEqual(services.map(line => line.sku).sort(), ["01-31-03", "01-31-04", "01-31-05"]);
  assert.equal(new Set(services.map(line => line.qboItemId)).size, 3);
  assert.ok(services.every(line => line.unitPrice === 125 && line.cost === null));
  assert.ok(pricing.lines.some(line => line.item === "Cabinet Installation"));
  assert.equal(pricing.totals.basePrice, estimate.base);
});

test("document cabinet supply, installation and separate freight resolve without splitting included delivery", () => {
  for (const brand of ["P5 Home Co", "Boise Cabinet Co"] as const) {
    for (const service of ["cabinet-product", "cabinet-install"]) {
      const estimate = readSiteEstimate({
        kind: "document", label: "Document estimate, " + service, verified: true,
        low: 1000, high: 1000, base: 1000,
        lines: [
          { division: "Cabinets", title: "Base cabinets including delivery", amount: 720 },
          { division: "Other Project Work", title: "Cabinet freight", amount: 80 },
          { division: "Cabinets", title: "Install wall cabinets", amount: 200 },
        ],
      }).estimate;
      assert.ok(estimate);
      const pricing = siteEstimatePricing(brand, estimate);
      assert.deepEqual(pricing.lines.map(l => l.item), [
        service === "cabinet-product" ? "Cabinet Product" : "Cabinet Installation",
        "Cabinet Freight and Delivery", "Cabinet Installation",
      ]);
      assert.deepEqual(pricing.lines.map(l => l.price), [720, 80, 200]);
      assert.equal(pricing.totals.basePrice, estimate.base);
    }
  }
});
