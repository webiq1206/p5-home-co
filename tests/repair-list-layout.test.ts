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

function restoredDraft(project: string, fragment: string, step: string, valid = true) {
  const start = ui.indexOf("const hash=new URLSearchParams(location.hash.slice(1));");
  const end = ui.indexOf("}catch{ /* Storage may be disabled", start);
  assert.ok(start >= 0 && end > start);
  const body = ui.slice(start, end).replace(" as PerformanceNavigationTiming | undefined", "");
  const preset = {id: project, group: "work", questions: [{id:"tasks"}]};
  const answers = {tasks:{disposal:2}};
  const saved = {time: valid ? Date.now() : 1, project, step, answers, tier:"mid", cabinet:""};
  let index = 0, cabinet = "";
  vm.runInNewContext("(function(){" + body + "})()", {
    location:{hash:fragment}, URLSearchParams, embedded:true,
    performance:{getEntriesByType:()=>[{type:"navigate"}]}, preset,
    draftKey:"test", sessionStorage:{getItem:()=>JSON.stringify(saved)},
    flows:[preset], TIERS:["mid"], isVisible:()=>true, resolveAnswers:()=>answers,
    readCabinets:(code:string)=>code?[{code}]:[],
    setIndex:(at:number)=>{index=at}, setCabinet:(code:string)=>{cabinet=code},
    setTrade:()=>{}, setFlow:()=>{}, setTier:()=>{}, setAnswers:()=>{},
  });
  return {index,cabinet};
}

test("a fresh repair entry opens the list and a returning frame resumes review", () => {
  assert.equal(restoredDraft("handyman","#repair-list","review").index,1);
  assert.equal(restoredDraft("handyman","#repair-list&resume=1","review").index,2);
  assert.equal(restoredDraft("handyman","#repair-list&resume=1","address").index,0);
  assert.equal(restoredDraft("handyman","#repair-list&resume=1","review",false).index,1);
});

test("honor removed preferences on a return without ignoring new cabinet links", () => {
  assert.equal(restoredDraft("kitchen-cabinets","#cabinet=oak&resume=1","address").cabinet,"");
  assert.equal(restoredDraft("kitchen-cabinets","#cabinet=oak","address").cabinet,"oak");
});
