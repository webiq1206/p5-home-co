import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { asksForPrice, instantEstimateHref, noteReply } from "../app/lib/chat/noteReply.ts";

test("a price question gets no dollar figure and a working instant-estimate link", () => {
  const kitchen = noteReply("How much does a kitchen remodel cost?");
  assert.equal(asksForPrice("How much does a kitchen remodel cost?"), true);
  assert.equal(kitchen.href, "https://boiseremodeling.co/instant-estimate");
  assert.match(kitchen.content, /instant preliminary estimate/);
  assert.match(kitchen.content, /name and phone/);
  assert.match(kitchen.content, /call back/);
  assert.doesNotMatch(`${kitchen.content} ${kitchen.href}`, /\$[\d,]+|\bquote\b|\bbid\b|final price|near me|—/);
  assert.equal(instantEstimateHref("How much is an RE-10 repair?"), "https://boisehandyman.co/instant-estimate");
  assert.equal(instantEstimateHref("How much does a new home cost?"), "https://boiseconstruction.co/instant-estimate");
  assert.equal(noteReply("How much will this cost?").href, "https://p5homeco.com/instant-estimate");
  const ordinary = noteReply("The hallway door sticks.");
  assert.equal(ordinary.href, null);
  assert.match(ordinary.content, /name and phone/);
  const chat = readFileSync(new URL("../components/SiteChat.tsx", import.meta.url), "utf8");
  assert.match(chat, /noteReply\(text\)/);
  assert.match(chat, /href=\{line\.href\}/);
});
