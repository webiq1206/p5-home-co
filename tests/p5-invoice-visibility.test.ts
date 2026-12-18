import { test } from "node:test";
import assert from "node:assert/strict";
import { visibleInvoice } from "../app/lib/portal/invoice-visibility.ts";

test("a held advance or private draw stays out of billing, regardless of balance or link", () => {
  for (const PrivateNote of [
    "UNSENT. Waiting for written approval.",
    "INTERNAL ONLY - DO NOT SEND TO CLIENT.",
    "Preconstruction. Internal-use only",
    "Do not issue until approved",
    "Not yet sent", "Draft only", "Hold for review"
  ]) {
    for (const Balance of [0, 450]) {
      assert.equal(visibleInvoice({ Id: "5", PrivateNote, Balance, EmailStatus: "EmailSent" }, "5"), false);
    }
  }
});

test("reject incomplete, mismatched, queued and voided documents", () => {
  for (const doc of [null, {}, { Id: "6" }, { Id: "5", sparse: true },
    { Id: "5", PrivateNote: [] }, { Id: "5", TxnStatus: "Draft" },
    { Id: "5", EmailStatus: "NeedToSend" }, { Id: "5", Status: "Voided" }]) {
    assert.equal(visibleInvoice(doc, "5"), false);
  }
});

test("a submitted invoice is not withheld simply because it was paid, printed or credited", () => {
  for (const PrivateNote of [null, "Converted from estimate", "Deposit sent by mail", "Drafting and design", "Applied credit"]) {
    assert.equal(visibleInvoice({ Id: "5", PrivateNote, EmailStatus: "NotSet" }, "5"), true);
    assert.equal(visibleInvoice({ Id: "5", PrivateNote, EmailStatus: "EmailSent" }, "5"), true);
  }
});
