import test from "node:test";
import assert from "node:assert/strict";
import { notifyLeadDetailsAdded } from "../app/lib/notifications/lead-created.ts";
import { requestConfirmation } from "../app/lib/leads/scheduleEmail.ts";
import { BRAND_CONFIGS } from "../app/lib/estimator/brands.ts";

for (const brand of Object.values(BRAND_CONFIGS)) {
  test(brand.name + " separates project files and team actions from customer scheduling", async () => {
    const sent: string[] = [];
    await notifyLeadDetailsAdded({
      brand:brand.name, dealId:42, firstName:"Alex", lastName:"Sample", phone:"2085550102",
      email:"alex@example.com", lines:["File: Kitchen & bath.pdf https://p5homeco.com/admin/file/42", "Notes: <script>"],
    }, {subjectPrefix:"Files added", transport:{name:"capture",async send(_to,m){sent.push(m.html);return {ok:true};}}});
    assert.equal(sent.length,1);
    const [html] = sent;
    for (const s of [brand.name,"Files added","tel:+12085550102","sms:+12085550102","mailto:alex@example.com","/admin/file/42","Kitchen &amp; bath.pdf","/admin/lead/42","&lt;script&gt;"]) assert.ok(html.includes(s),s);
    assert.doesNotMatch(html,/<script>|<pre/);
    const client = requestConfirmation({firstName:"Alex",brandName:brand.name,accent:brand.accent,intent:"consult"});
    assert.ok(client.html.includes(brand.phoneTel));
    assert.ok(client.html.includes(brand.name));
    assert.doesNotMatch(client.html,/\/admin\/|12085550102|Internal pricing/);
  });
}
