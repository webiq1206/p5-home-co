import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { fileReadReport, takenFromFile } from "../app/lib/scopes/fileStatus.ts";
import { applyAnswer, deriveQuestions, nearDuplicatePrompt } from "../app/lib/scopes/gaps.ts";
import { internalMarginLabel } from "../app/lib/scopes/lineCost.ts";
import { priceEstimate } from "../app/lib/estimator/price.ts";
import { costBookRate } from "../app/lib/scopes/costbook.ts";
import { priceScope, toiletFixtureCode, withReleasePricing } from "../app/lib/scopes/pricing.ts";
import { DEFAULT_FINANCE } from "../lib/p5/pricing.ts";
import { quickBooksCreatedNotice } from "../app/lib/scopes/qboNotice.ts";
import { DEFAULT_SCOPE_SETTINGS, emptyScope, type ScopeDoc, type ScopeTask } from "../app/lib/scopes/types.ts";
import { MINIMUM_NET_MARGIN, NET_POLICY_VERSION } from "../lib/p5/netPricingPolicy.ts";
import { newProjectServices } from "../lib/p5/projectServices.ts";

const NOW = new Date("2026-12-05T12:00:00Z");
const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

function task(over: Partial<ScopeTask>): ScopeTask {
  return {
    id: "t1",
    title: "Install baseboard",
    description: "Install new baseboard.",
    phase: "construction",
    division: "06",
    bucket: "approved",
    certainty: "confirmed",
    performer: "subcontractor",
    evidence: [],
    ...over,
  };
}

function doc(tasks: ScopeTask[], extra: Partial<ScopeDoc> = {}): ScopeDoc {
  return { ...emptyScope(), summary: "Bathroom refresh", tasks, ...extra };
}

const ctx = (service = "bathroom") => ({
  service,
  finishTier: "mid" as const,
  settings: DEFAULT_SCOPE_SETTINGS,
  acknowledged: new Set<string>(),
  now: NOW,
});

test("a scopes job and an instant estimate on the same release use the same class policy, and net stays at or above the release floor", () => {
  const bare = doc([task({ costCode: "06-20-26", quantity: { value: 40, unit: "LF" } })]);
  const scopes = priceScope(withReleasePricing(bare), ctx());
  const instant = priceScope({ ...bare, pricingVersion: NET_POLICY_VERSION }, ctx());
  assert.equal(scopes.policy.jobClass, instant.policy.jobClass);
  assert.equal(scopes.policy.jobClassLabel, instant.policy.jobClassLabel);
  assert.equal(scopes.policy.overheadRate, instant.policy.overheadRate);
  assert.equal(scopes.policy.profitRate, instant.policy.profitRate);
  assert.equal(scopes.policy.grossTarget, instant.policy.grossTarget);
  assert.equal(scopes.policy.contingencyRate, instant.policy.contingencyRate);
  assert.equal(scopes.netPricing?.jobClass, instant.netPricing?.jobClass);
  assert.equal(scopes.netPricing?.netTarget, instant.netPricing?.netTarget);
  assert.equal(scopes.netPricing?.grossTarget, instant.netPricing?.grossTarget);
  assert.equal(scopes.netPricing?.otherCostRate, instant.netPricing?.otherCostRate);
  const floor = scopes.policy.minimumNet ?? MINIMUM_NET_MARGIN;
  assert.ok(floor >= 0.15);
  assert.ok((scopes.netPricing?.netMargin ?? 0) + 1e-9 >= floor);
  assert.ok((instant.netPricing?.netMargin ?? 0) + 1e-9 >= floor);
  assert.ok((scopes.policy.profitRate ?? 0) >= floor, "the shown profit target is the class net, not the old 12%");
  assert.equal(scopes.policy.policyApplied, true);
});

test("a website estimate and a scopes job for the same scope share one price, margin and profit target", () => {
  const finance = { ...DEFAULT_FINANCE, interestRate: 0, companyTaxRate: 0, netCostSource: "Parity fixture with all expenses included" };
  const now = new Date("2026-12-05T12:00:00Z");
  const web = priceEstimate(
    { brand: "p5", project: "bathroom-remodel", tier: "mid", answers: { bath: "hall", scope: "full", layout: "same", vanity: "single", shower: "keep" }, address: "100 Example Ave, Boise, ID 83702", property: null },
    { now, finance },
  );
  const scopes = priceScope(withReleasePricing({ ...web.doc, pricingVersion: undefined }), {
    service: web.service,
    finishTier: "mid",
    settings: DEFAULT_SCOPE_SETTINGS,
    finance,
    now,
    acknowledged: new Set(),
  });
  assert.equal(scopes.totals.basePrice, web.pricing.totals.basePrice);
  assert.equal(scopes.totals.margin, web.pricing.totals.margin);
  assert.equal(scopes.policy.profitRate, web.pricing.policy.profitRate);
  assert.equal(scopes.policy.overheadRate, web.pricing.policy.overheadRate);
  assert.equal(scopes.policy.contingencyRate, web.pricing.policy.contingencyRate);
  assert.equal(scopes.policy.jobClass, web.pricing.policy.jobClass);
  assert.equal(Math.round((scopes.totals.margin ?? 0) * 1000) / 10, 43.6);
  assert.equal(scopes.policy.profitRate, 0.18);
  assert.deepEqual(scopes.lines.map((line) => [line.id, line.price]), web.pricing.lines.map((line) => [line.id, line.price]));
});

test("project service cost stays zero and is labeled cost in overhead, and a null cost counts", () => {
  assert.equal(internalMarginLabel({ basis: "project-service", cost: 0, price: 125 }), "in overhead");
  assert.equal(internalMarginLabel({ basis: "internal-labor", cost: null, price: 250 }), "unknown");
  assert.notEqual(internalMarginLabel({ basis: "project-service", cost: 0, price: 125 }), "figure");
  const priced = priceScope(withReleasePricing(doc([
    task({ id: "labor", title: "Set the toilet", performer: "internal", costCode: null, laborHours: { value: 2, basis: "confirmed", note: null } }),
  ], { projectServices: newProjectServices() })), ctx());
  const labor = priced.lines.find((line) => line.basis === "internal-labor");
  assert.equal(labor?.cost, null);
  assert.equal(priced.totals.costGaps?.lines, 1);
  assert.ok((priced.totals.costGaps?.laborHours ?? 0) > 0);
  const services = priced.lines.filter((line) => line.basis === "project-service");
  assert.ok(services.length >= 1, "project management, administration and accounting are on the estimate");
  for (const line of services) {
    assert.equal(line.cost, 0);
    assert.equal(internalMarginLabel(line), "in overhead");
  }
});

test("the fixed-rate block names each line that still has no cost", () => {
  const priced = priceScope(withReleasePricing(doc([
    task({ id: "labor", title: "Set the toilet", performer: "internal", costCode: null, laborHours: { value: 2, basis: "confirmed", note: null } }),
  ])), ctx());
  const block = priced.issues.find((issue) => issue.key === "unknown-direct-cost");
  assert.ok(block?.blocking);
  assert.match(block?.message ?? "", /Set the toilet/);
  assert.ok(block?.lineIds?.some((id) => id.includes("labor")));
});

test("a toilet replacement adds the release fixture beside the labor, and a supplied fixture is zero", () => {
  const labor = task({
    id: "toilet",
    title: "Replace the toilet",
    description: "Set the toilet.",
    division: "22",
    costCode: "22-42-01",
    quantity: { value: 2, unit: "EA" },
  });
  const priced = priceScope(doc([labor]), ctx());
  const work = priced.lines.find((line) => line.id === "toilet:main")!;
  const fixture = priced.lines.find((line) => line.id === "toilet:fixture")!;
  const book = costBookRate("22-41-01", "mid", "bathroom")!;
  assert.equal(toiletFixtureCode(labor, doc([labor])), "22-41-01");
  assert.ok(fixture, "floor-mount fixture is added");
  assert.equal(fixture.bookCode, "22-41-01");
  assert.equal(fixture.quantity, 2);
  assert.equal(fixture.quantity, work.quantity);
  assert.equal(fixture.unitCost, book.amount);
  assert.ok(fixture.price > 0);
  assert.equal(priced.issues.some((issue) => /Fixture not included/.test(issue.message)), false);
  assert.equal(priced.lines.filter((line) => line.bookCode === "22-41-01").length, 1);

  const wallTask = task({ ...labor, title: "Replace the wall-hung toilet", description: "Wall-hung toilet with an in-wall carrier." });
  const wall = priceScope(doc([wallTask]), ctx());
  const wallFixture = wall.lines.find((line) => line.bookCode === "22-41-02")!;
  const wallBook = costBookRate("22-41-02", "mid", "bathroom")!;
  assert.equal(toiletFixtureCode(wallTask, doc([wallTask])), "22-41-02");
  assert.equal(wallFixture.unitCost, wallBook.amount);
  assert.equal(wallFixture.quantity, 2);

  const supplied = priceScope(doc([task({ ...labor, clientSuppliedFixture: true })]), ctx());
  const zero = supplied.lines.find((line) => line.id === "toilet:fixture")!;
  assert.equal(zero.cost, 0);
  assert.equal(zero.price, 0);
  assert.equal(zero.unitCost, 0);
  assert.ok(zero.notes.includes("Owner/client-supplied fixture."));
  assert.match(zero.description, /Owner\/client-supplied fixture/);

  const already = priceScope(doc([
    labor,
    task({ id: "fixture", title: "Toilet, floor-mount", division: "22", costCode: "22-41-01", quantity: { value: 2, unit: "EA" } }),
  ]), ctx());
  assert.equal(already.lines.filter((line) => line.id.endsWith(":fixture")).length, 0);
});

test("the toilet supply choice is on the details step and the line editor, with no customer cost", () => {
  const labor = task({
    id: "toilet",
    title: "Replace the toilet",
    description: "Set the toilet.",
    division: "22",
    costCode: "22-42-01",
    quantity: { value: 1, unit: "EA" },
  });
  const priced = priceScope(doc([labor]), ctx());
  const questions = deriveQuestions(doc([labor]), priced, new Map());
  const ask = questions.find((item) => item.key === "fixture:toilet");
  assert.ok(ask);
  assert.match(ask.prompt, /Who is supplying the toilet/);
  assert.doesNotMatch(`${ask.prompt} ${ask.help}`, /\bcost\b|\bmargin\b|\$\d/);
  const supplied = applyAnswer(doc([labor]), "fixture:toilet", { value: "The owner or client supplies the toilet" });
  assert.equal(supplied.tasks[0].clientSuppliedFixture, true);
  const kept = applyAnswer(doc([labor]), "fixture:toilet", { value: "We supply the toilet" });
  assert.equal(kept.tasks[0].clientSuppliedFixture, false);
  assert.equal(deriveQuestions(supplied, priceScope(supplied, ctx()), new Map()).some((item) => item.key === "fixture:toilet"), false);
  const screen = read("app/scopes/_components/PricingView.tsx");
  assert.match(screen, /Owner or client supplies the toilet/);
  assert.match(screen, /fixture-supplied/);
  assert.doesNotMatch(screen.slice(screen.indexOf("Owner or client supplies the toilet") - 400, screen.indexOf("Owner or client supplies the toilet") + 80), /\bmargin\b/);
});

test("near-duplicate optional questions are asked once", () => {
  assert.equal(nearDuplicatePrompt("Is there anything else you want in the bathroom?", "Anything else you want for the bathroom?"), true);
  const questions = deriveQuestions(doc([task({ id: "a", quote: { amount: 500, assetId: null } })], {
    openQuestions: [
      "Is there anything else you want in the bathroom?",
      "Anything else you want for the bathroom?",
      "Is there a preferred paint color?",
    ],
  }), priceScope(doc([task({ id: "a", quote: { amount: 500, assetId: null } })]), ctx()), new Map());
  const optional = questions.filter((question) => question.key.startsWith("open:"));
  assert.equal(optional.length, 2);
  assert.ok(optional.some((question) => /paint color/i.test(question.prompt)));
});

test("each uploaded file reports what was read or why it was not", () => {
  const scope = doc([task({ id: "a", title: "Replace the toilet", evidence: [{ assetId: 7, quote: "toilet" }] })]);
  const taken = takenFromFile(scope, 7);
  assert.deepEqual(taken, ["Replace the toilet"]);
  assert.equal(fileReadReport({ id: 7, state: "ready", error: null, usedInVersion: 3, label: "plan.pdf", fileName: "plan.pdf" }, taken).headline, "Read");
  assert.match(fileReadReport({ id: 7, state: "ready", error: null, usedInVersion: 3, label: "plan.pdf", fileName: "plan.pdf" }, taken).detail, /Replace the toilet/);
  const unread = fileReadReport({ id: 8, state: "ready", error: null, usedInVersion: null, label: "photo.jpg", fileName: "photo.jpg" }, []);
  assert.equal(unread.headline, "Not read yet");
  const failed = fileReadReport({ id: 9, state: "failed", error: "photo.jpg: the file is incomplete or damaged.", usedInVersion: null, label: "photo.jpg", fileName: "photo.jpg" }, []);
  assert.equal(failed.headline, "Could not be read");
  assert.match(failed.detail, /incomplete or damaged/);
});

test("a QuickBooks create says sub-customer when that is what came back", () => {
  assert.match(quickBooksCreatedNotice(false, "create"), /sub-customer created/);
  assert.doesNotMatch(quickBooksCreatedNotice(false, "create"), /project created/);
  assert.match(quickBooksCreatedNotice(true, "create"), /project created/);
  assert.match(quickBooksCreatedNotice(null, "update"), /Check whether it is a Project or a sub-customer/);
});

test("a pricing preview does not publish, and the screen can discard a check", () => {
  const route = read("app/api/admin/pricing-release/route.ts");
  const preview = route.slice(route.indexOf('if (action === "preview"'), route.indexOf("if (action === \"publish\""));
  assert.match(preview, /if \(action === "preview"\) return json/);
  assert.ok(preview.indexOf('if (action === "preview") return json') < preview.indexOf("stagePricingRelease"));
  assert.ok(!/promotePricingRelease/.test(preview.slice(0, preview.indexOf('if (action === "stage")'))), "preview returns before any publish");
  const screen = read("app/admin/pricing/PricingReleases.tsx");
  assert.match(screen, /Price changes/);
  assert.match(screen, /Rule changes/);
  assert.match(screen, /Name changes/);
  assert.match(screen, /Discard this check/);
  assert.equal(screen.split("Discard this check").length, 4);
});

test("the lead page has the admin tab bar and links to the estimate and the client folder", () => {
  const page = read("app/admin/lead/[id]/page.tsx");
  assert.match(page, /<AdminChrome user=\{user\} active="leads"/);
  assert.match(page, /tab=estimate/);
  assert.match(page, /Client folder/);
  assert.match(page, />Scope</);
});

test("phone tab strips keep a visible scrollbar and the selected tab is charcoal", () => {
  const css = read("app/admin/admin.css");
  const finance = read("app/admin/finance/finance.css");
  assert.match(css, /\.admin-body \.app-tabs \{[^}]*scrollbar-width: thin/);
  assert.match(css, /scrollbar-color: #383837/);
  assert.doesNotMatch(css, /\.admin-body \.app-tabs::-webkit-scrollbar \{ display: none/);
  assert.match(css, /\.admin-body \.app-tab\[aria-selected="true"\] \{ background: #383837/);
  assert.match(css, /aria-label="Estimator setup"/);
  assert.match(css, /:has\(\.app-tabs\[aria-label="Estimator setup"\]\) \.admin-nav \{ display: none/);
  assert.match(finance, /scrollbar-width: thin/);
  assert.doesNotMatch(finance, /scrollbar-width: none/);
  const setup = read("app/admin/p5-estimators/page.tsx");
  assert.match(setup, /aria-selected=\{tab===id\}/);
  assert.match(read("app/admin/AdminEnhance.tsx"), /scrollIntoView/);
});
