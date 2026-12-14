import test from "node:test";
import assert from "node:assert/strict";
import { plannerAnswers } from "../components/estimator/plannerAnswers.ts";
import { FLOWS } from "../app/lib/estimator/flows.ts";
import { resolveAnswers } from "../app/lib/estimator/types.ts";

test("studio choices stay within each actual estimator flow", () => {
  for (const [brand, project, data, expected] of [
    ["construction","custom-home",[3000,1,1,1],{sqft:3000}],
    ["remodeling","kitchen-remodel",[3],{scope:"redesign"}],
    ["cabinet","kitchen-cabinets",[4,2,1,3],{size:"large"}],
    ["handyman","handyman",[1,2,0,1],{tasks:{"door-adjust":1,shelf:2,"patch-small":1}}],
  ] as const) {
    const plan = plannerAnswers(brand, project, data);
    assert.deepEqual(plan?.answers, expected);
    const resolved = resolveAnswers(FLOWS.find((flow) => flow.id === project)!, plan!.answers);
    for (const [key,value] of Object.entries(expected)) assert.deepEqual(resolved[key],value);
    assert.equal(plannerAnswers("p5",project,data),null);
    assert.equal(plannerAnswers(brand,project,[...data,"unknown"]),null);
  }
});

test("unmapped visual preferences never select a price tier or personal details", () => {
  assert.deepEqual(plannerAnswers("cabinet","kitchen-cabinets",[0,0,0,0])?.answers,{});
  for(const data of [null,{},[1,-1,0,2],[1,2,7,2],[0,1,"2",3],[0,0,0,0],[NaN,0,0,1],[1.5,0,0,0]])
    assert.equal(plannerAnswers("handyman","handyman",data),null);
  assert.equal(plannerAnswers("construction","custom-home",[2200,0,0,1]),null);
  assert.deepEqual(plannerAnswers("remodeling","bathroom-remodel",[1])?.answers,{scope:"refresh"});
  assert.equal(plannerAnswers("remodeling","bathroom-remodel",[4]),null);
});
