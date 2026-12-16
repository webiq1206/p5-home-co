import test from "node:test";
import assert from "node:assert/strict";
import { BRAND_CONFIGS } from "../app/lib/estimator/brands.ts";
import { cases, checkRow } from "../scripts/guided-mail-check.ts";
import { confirmationWithPdf, sendCustomerEstimate } from "../app/lib/estimator/customerDelivery.ts";
import { SCHEDULE_URL } from "../app/lib/leads/scheduleLink.ts";
import { pdfTextLayers } from "../lib/p5/pdfText.ts";
const link = "https://p5homeco.com/estimator/e/test";
for (const entry of cases) {
  test(entry[0] + " gets one readable scope PDF, one project range and the scheduling link", async () => {
    const row = checkRow(entry);
    for (const d of row.customer_view.divisions) {
      Object.assign(d, { low: 123456789, high: 123456790 });
      for (const item of d.items) Object.assign(item, { cost: 987654321, margin: "INTERNALONLY" });
    }
    let sent = 0;
    const result = await sendCustomerEstimate(row, link, {
      name: "in memory",
      async send(to, message) {
        sent++;
        assert.equal(to, row.email);
        assert.ok(message.text.includes(link) && message.html.includes(link));
        assert.ok(message.text.includes(SCHEDULE_URL) && message.html.includes(SCHEDULE_URL));
        assert.ok(message.text.includes("PDF") && message.html.includes("PDF"));
        assert.equal(message.attachments?.length, 1);
        const attachment = message.attachments![0];
        assert.equal(attachment.contentType, "application/pdf");
        assert.ok(attachment.filename.startsWith(row.brand + "-estimate-"));
        assert.equal(attachment.content.subarray(0, 5).toString(), "%PDF-");
        const text = (await pdfTextLayers(attachment.content)).join(" ").replace(/\s+/g, " ");
        assert.ok(text.includes(row.customer_view.brandName));
        assert.ok(text.includes("hello@" + new URL(BRAND_CONFIGS[row.brand].site).hostname));
        assert.ok(text.includes(row.customer_view.estimateNumber));
        assert.doesNotMatch(text, /12345678|987654321|INTERNALONLY|gross margin|net margin|cost code/i);
        const range = row.customer_view.range;
        if (range && !row.price_withheld) {
          const amounts = text.match(/\$[\d,]+/g) || [];
          assert.deepEqual(amounts, [range.low, range.high].map(v => "$" + Math.round(v).toLocaleString("en-US")));
        } else assert.match(text, /Pricing pending review/);
        return { ok: true };
      }
    });
    assert.equal(sent, 1);
    assert.equal(result.ok, true);
  });
}
test("a review hold never discloses a previously saved range", async () => {
  const row = checkRow(cases[0]);
  const message = await confirmationWithPdf({ ...row, price_withheld: true }, link);
  const text = (await pdfTextLayers(message.attachments![0].content)).join(" ");
  assert.match(text, /Pricing pending review/);
  assert.doesNotMatch(text, /\$\d/);
});
test("a PDF preparation failure does not send a broken confirmation", async () => {
  let sends = 0;
  const result = await sendCustomerEstimate({ ...checkRow(cases[0]), brand: "unknown" }, link, {
    name: "memory", async send() { sends++; return { ok: true }; },
  });
  assert.equal(sends, 0);
  assert.equal(result.ok, false);
});

test("the cabinet PDF includes preferences without changing project totals", async () => {
  const row = checkRow(cases.find(c => c[0] === "cabinet")!);
  row.customer_view.summary.push("Cabinet preference: Beige Arizona · Slab · Black pulls · Quartz counter");
  const message = await confirmationWithPdf(row, link);
  const file = message.attachments![0].content;
  const content = (await pdfTextLayers(file)).join(" ").replace(/\s+/g, " ");
  assert.match(content, /CABINET PREFERENCES/);
  assert.match(content, /Beige Arizona.*Black pulls.*Quartz counter/);
  assert.match(content, /Schedule a one-hour walkthrough/);
});

test("multiple storage and mixed hardware survive the PDF as one design", async () => {
  const { readCabinets } = await import("../app/lib/estimator/cabinetChoices.ts");
  const row = checkRow(cases.find(c => c[0] === "cabinet")!);
  const before = JSON.stringify(row.customer_view.range);
  const [design] = readCabinets("matte-snow-white~modern-shaker~Black~Quartz~woodgrain-canyon-oak~knob.bar~standard.coffee.drawer.pantry~Mist");
  row.customer_view.summary.push("Cabinet preference: " + design.label);
  const message = await confirmationWithPdf(row, link);
  const content = (await pdfTextLayers(message.attachments![0].content)).join(" ").replace(/\s+/g, " ");
  for (const label of ["knobs on doors", "bar pulls on drawers", "Standard shelving", "Coffee station", "Drawer organizer", "Pull-out pantry"]) {
    assert.ok(content.includes(label), label);
  }
  assert.equal(JSON.stringify(row.customer_view.range), before);
});
