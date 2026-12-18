import test from "node:test";
import assert from "node:assert/strict";
import { contactActions, mailFrame, mailParagraph, operationalMail } from "../lib/p5/mailDesign.ts";
import { ESTIMATOR_BRAND as brand } from "../lib/p5/brand.ts";

test("lead actions use only the supplied, valid destinations", () => {
  const phone = "(208) 555-0102", email = "alex+project@example.com";
  assert.equal(contactActions({}), "");
  assert.equal(contactActions({phone:"missing",email:"alex@example.com\r\nBcc:copy@example.com"}), "");
  assert.doesNotMatch(contactActions({phone}), /mailto:/);
  assert.doesNotMatch(contactActions({email}), /tel:|sms:/);
  const html = contactActions({phone,email,address:"1 A & B St"});
  for (const destination of ["tel:+12085550102","sms:+12085550102","mailto:alex+project@example.com","query=1%20A%20%26%20B%20St"]) {
    assert.ok(html.includes(destination), destination);
  }
  assert.ok(!html.includes(brand.phone));
  assert.ok(!contactActions({email:"test?x@example.com"}).includes("mailto:test?x"));
});

test("branded letters protect user text and remain usable with images off", () => {
  const bad = '<img src=x onerror="bad()">';
  const html = mailFrame({title:bad, content:mailParagraph(bad)});
  assert.doesNotMatch(html, /<img src=x/);
  assert.ok(html.includes('alt="'+brand.name+'"'));
  assert.ok(html.includes('<b>'+brand.name+'</b>'));
  assert.match(html,/width=device-width/);
  assert.match(html,/overflow-wrap:anywhere/);
  assert.match(operationalMail("Review",bad),/\/admin\/p5-estimators/);
  assert.doesNotMatch(operationalMail("Review", bad),/tel:|sms:|mailto:|<img src=x/);
});
