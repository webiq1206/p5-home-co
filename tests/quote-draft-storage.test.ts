import assert from "node:assert/strict";
import test from "node:test";
import { readQuoteDraft, saveQuoteDraft, clearQuoteDraft } from "../app/quote/draftStorage.ts";
import { QUOTE_SERVICES } from "../app/quote/services.ts";

const projects = ["", "Whole-home remodel", ...QUOTE_SERVICES.map(s => s.project)];
function memory() {
  const values = new Map<string, string>();
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, value); },
    removeItem: (key: string) => { values.delete(key); },
  };
}

for (const project of projects) {
  test(`Separate ${project || "general"} draft, reload and successful submission`, () => {
    const store = memory();
    const draft = { project, note: "Only on this page", mode: "callback" };
    saveQuoteDraft(store, draft);
    for (const other of projects) {
      if (other === project) continue;
      assert.equal(readQuoteDraft(store, other), null);
      saveQuoteDraft(store, { project: other });
    }
    assert.deepEqual(JSON.parse(readQuoteDraft(store, project)!), draft);
    clearQuoteDraft(store, project);
    assert.equal(readQuoteDraft(store, project), null);
    for (const other of projects.filter(p => p !== project)) {
      assert.deepEqual(JSON.parse(readQuoteDraft(store, other)!), { project: other });
    }
  });
}
test("legacy session migrates once on its original route and never comes back after submit", () => {
  const store = memory();
  const legacy = "p5-quote-form-v6";
  const kitchen = { project: "Kitchen remodel", note: "Island" };
  store.setItem(legacy, JSON.stringify(kitchen));
  assert.equal(readQuoteDraft(store, "Accessory dwelling unit (ADU)"), null);
  saveQuoteDraft(store, { project: "" });
  assert.deepEqual(JSON.parse(readQuoteDraft(store, kitchen.project)!), kitchen);
  saveQuoteDraft(store, kitchen);
  assert.equal(store.getItem(legacy), null);
  clearQuoteDraft(store, kitchen.project);
  assert.equal(readQuoteDraft(store, kitchen.project), null);
  store.setItem(legacy, "{");
  assert.equal(readQuoteDraft(store, kitchen.project), null);
});

test("a contact email does not force a closed editor to reopen", () => {
  const store = memory();
  for (const optionsOpen of [true, false]) {
    const draft = { project: "Kitchen remodel", email: "test@example.invalid", optionsOpen };
    saveQuoteDraft(store, draft);
    assert.deepEqual(JSON.parse(readQuoteDraft(store, draft.project)!), draft);
  }
});
