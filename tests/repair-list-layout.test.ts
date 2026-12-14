import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {test} from "node:test";
import vm from "node:vm";

const ui = readFileSync(new URL("../components/estimator/GuidedEstimator.tsx", import.meta.url),"utf8");

test("a saved non-plumbing repair opens on its own tab and in the phone picker", () => {
  const start = ui.indexOf("const savedJob =");
  const end = ui.indexOf("const inGroup =", start);
  assert.ok(start >= 0 && end > start);
  const options = [{id:"faucet",group:"Plumbing"},{id:"fan",group:"Electrical"}];
  const selected = ui.slice(start,end) + "\nopen";
  for (const taskGroup of [null,"Plumbing","retired"]) {
    const group = vm.runInNewContext(selected, {q:{options},counts:{fan:2},groups:options.map(o=>o.group),taskGroup});
    assert.equal(group,taskGroup === "Plumbing" ? "Plumbing" : "Electrical");
  }
  assert.match(ui,/const currentJob = [^;]+\?\? savedJob/);
});

test("the contact subform does not add an extra progress step on small screens", () => {
  const label = ui.match(/<span className=\{styles.count\}[^>]*>([^<]+)<\/span>/)?.[1];
  assert.ok(label);
  assert.match(label,/steps\.length/);
  assert.doesNotMatch(label,/shortList|namesDone/);
});
