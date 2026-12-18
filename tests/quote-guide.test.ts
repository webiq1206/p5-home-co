import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { GUIDE_WORK, quoteScope } from "../app/quote/projectGuide.ts";
import { PROJECT_OPTIONS, brandForProject } from "../app/quote/options.ts";
import { BRAND_CONFIGS } from "../app/lib/estimator/brands.ts";
import { readShortRequest, shortRequestSummary } from "../app/lib/leads/shortRequest.ts";

test("the guided list covers every routable quote type, with five matching house pins", () => {
  const projects = PROJECT_OPTIONS.filter(item => item.brand !== "P5 Home Co").map(item => item.value);
  assert.deepEqual(GUIDE_WORK.map(item => item.project).sort(), projects.sort());
  const home = JSON.parse(readFileSync("components/studio/home.json", "utf8"));
  const teams = JSON.parse(home.model).teams.map(([team]: string[]) => team);
  const pins = GUIDE_WORK.filter(item => item.pin);
  assert.deepEqual(pins.map(item => brandForProject(item.project)), teams);
  assert.deepEqual(pins.map(item => item.pin!.number), ["01", "02", "03", "04", "05"]);
  assert.deepEqual(pins.map(item => item.label), ["New construction", "Remodeling", "Cabinets & built-ins", "Repairs & installs", "ADUs & conversions"]);
  for (const { pin, label } of pins) {
    const title = pin!.number + " · " + label.replaceAll("&", "&amp;");
    assert.ok(home.content.includes('aria-label="' + title + '" aria-pressed="false"'));
    assert.ok(home.content.includes(">" + title + "</option>"));
  }
  assert.ok(home.content.includes('/quote?service=unsure#request-form'));
  assert.equal(pins[1].estimate, null);
  assert.equal(pins[2].estimate, null);
  for (const item of GUIDE_WORK) {
    if (item.estimate) assert.ok(BRAND_CONFIGS.p5.projects.includes(item.estimate));
    else assert.ok(["Remodeling", "Cabinets & built-ins"].includes(item.label));
    const scope = quoteScope(item.project);
    assert.equal(scope.team, brandForProject(item.project));
    assert.equal(scope.lead, item);
    assert.equal(scope.prefix, "");
  }
});

test("unselected, stale or duplicate choices cannot add an unintended scope", () => {
  for (const value of [undefined, "", "unknown", "Something else, or I am not sure"]) {
    const scope = quoteScope(value, "Kitchen remodel");
    assert.equal(scope.team, "P5 Home Co");
    assert.equal(scope.lead, undefined);
    assert.equal(scope.prefix, "");
  }
  assert.equal(quoteScope("Home addition", "Home addition").second, undefined);
  assert.equal(quoteScope("Home addition", "unknown").second, undefined);
});

test("both kinds of request carry both projects, with one responsible team", () => {
  for (const first of GUIDE_WORK) for (const second of GUIDE_WORK) {
    if (first === second) continue;
    const scope = quoteScope(first.project, second.project);
    assert.equal(scope.team, quoteScope(second.project, first.project).team);
    for (const kind of ["request", "callback"]) {
      const data = new Map(Object.entries({
        project: scope.lead!.project, name: "Fixture", phone: "2085550102", request_type: kind,
        note: scope.prefix + (kind === "request" ? "Keep the original note" : ""),
      }));
      const checked = readShortRequest(key => data.get(key) ?? null);
      assert.ok(checked.ok);
      const summary = shortRequestSummary(checked.value);
      for (const item of [first, second]) assert.ok(summary.includes(item.project));
      if (kind === "request") assert.ok(summary.includes("Keep the original note"));
    }
  }
  assert.equal(quoteScope("Bathroom vanity", "Kitchen remodel").team, "Boise Remodeling Co");
  assert.equal(quoteScope("Garage conversion", "New custom home").team, "Boise Construction Co");
});

test("name and phone suffice only when the request already identifies the work", () => {
  for (const project of [...GUIDE_WORK.map(item => item.project), "", "unknown", "Something else, or I am not sure"]) {
    const data = new Map(Object.entries({ name: "Fixture", phone: "2085550102", project }));
    const checked = readShortRequest(key => data.get(key) ?? null);
    if (brandForProject(project) === "P5 Home Co") {
      assert.ok(!checked.ok);
      assert.equal(checked.field, "note");
    } else {
      assert.ok(checked.ok);
      assert.equal(checked.value.note, null);
      assert.ok(shortRequestSummary(checked.value).includes(project));
    }
  }
});
