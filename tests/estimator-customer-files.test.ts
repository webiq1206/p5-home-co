import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import {
  checkCustomerFile, CUSTOMER_FILE_ACCEPT, CUSTOMER_FILE_BYTES, CUSTOMER_FILE_LIMIT, CUSTOMER_KEY, CUSTOMER_PART_BYTES,
  customerFileKind, CustomerUploadError, filesAddedEmail, safeFileName, unannounced,
} from "../app/lib/estimator/files.ts";
import { classify } from "../app/lib/integrations/inbox-policy.ts";

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const key = "cust-0123456789abcdef0123456789abcdef";
const parts = (size: number) => Math.ceil(size / CUSTOMER_PART_BYTES);

test("plans, drawings, documents and photos are taken; anything that could run is not", () => {
  for (const name of ["Plan Set.PDF", "site.dwg", "a.dxf", "scope.docx", "bid.xlsx", "list.csv", "notes.txt"]) assert.equal(customerFileKind(name), "document", name);
  for (const name of ["kitchen.JPG", "x.heic", "y.png", "z.webp"]) assert.equal(customerFileKind(name), "photo", name);
  for (const name of ["run.exe", "page.html", "s.js", "a.svg", "archive.zip", "noextension", "plan.pdf.exe", "x.php"]) assert.equal(customerFileKind(name), null, name);
  for (const type of [".pdf", ".dwg", ".jpg", ".heic"]) assert.ok(CUSTOMER_FILE_ACCEPT.includes(type));
});

test("a file is checked before a byte is stored", () => {
  const ok = checkCustomerFile({ name: "Plans.pdf", size: 20_000_000, parts: parts(20_000_000), uploadKey: key });
  assert.deepEqual(ok, { kind: "document", name: "Plans.pdf" });
  const refused = (input: Parameters<typeof checkCustomerFile>[0], status: number) =>
    assert.throws(() => checkCustomerFile(input), (error: unknown) => error instanceof CustomerUploadError && error.status === status);
  refused({ name: "Plans.pdf", size: 1000, parts: 1, uploadKey: "staff-key-12345678" }, 400);
  refused({ name: "tool.exe", size: 1000, parts: 1, uploadKey: key }, 415);
  refused({ name: "Plans.pdf", size: 0, parts: 1, uploadKey: key }, 400);
  refused({ name: "Plans.pdf", size: CUSTOMER_FILE_BYTES + 1, parts: parts(CUSTOMER_FILE_BYTES + 1), uploadKey: key }, 413);
  // The number of pieces must be the number the size implies: no padding a small file into thousands of rows.
  refused({ name: "Plans.pdf", size: 1000, parts: 500, uploadKey: key }, 400);
  assert.ok(CUSTOMER_KEY.test(key) && !CUSTOMER_KEY.test("cust-short") && !CUSTOMER_KEY.test("cust-../../etc/passwd00000"));
  assert.equal(safeFileName("../../etc/pass\u0000wd.pdf"), ".._.._etc_pass_wd.pdf");
  assert.ok(CUSTOMER_FILE_LIMIT >= 5 && CUSTOMER_FILE_BYTES >= 200 * 1024 * 1024);
});

test("the team gets one note for a batch, and it is never copied into HubSpot as a lead", () => {
  const row = { brand: "remodeling", first_name: "Jordan", last_name: "Avery", customer_view: { projectName: "Kitchen remodel" } } as never;
  const files = [{ name: "Plans <final>.pdf", size: 48 * 1024 * 1024, kind: "document", addedAt: "2026-11-29T18:00:00.000Z" }, { name: "sink.jpg", size: 2000, kind: "photo", addedAt: "2026-11-29T18:00:05.000Z" }];
  const message = filesAddedEmail(row, files, "https://p5homeco.com/scopes/12");
  assert.equal(message.subject, "Files added: Jordan Avery, Kitchen remodel (Boise Remodeling Co)");
  assert.ok(!/^new lead/i.test(message.subject));
  // The real inbox policy: mail the site sends itself is logged in HubSpot only when its subject starts "New lead".
  const asMail = (subject: string) => ({
    messageId: "<m1@p5homeco.com>", subject, receivedAt: new Date().toISOString(), sentAt: new Date().toISOString(),
    from: [{ email: "hello@p5homeco.com", name: "P5 Home Co" }], to: [{ email: "hello@p5homeco.com", name: "" }], cc: [],
    text: message.text, html: message.html, headers: [], attachments: [], labels: ["\\Sent", "\\Inbox"],
  });
  assert.deepEqual(classify(asMail(message.subject) as never), { status: "ignored", reason: "internal-or-logging-sent" });
  assert.ok(message.text.includes("2 files") && message.text.includes("https://p5homeco.com/scopes/12") && message.text.includes("48 MB"));
  assert.ok(message.html.includes("Plans &lt;final&gt;.pdf") && !message.html.includes("<final>"));
  for (const body of [message.text, message.html, message.subject]) assert.ok(!body.includes("—"));
  assert.deepEqual(unannounced(files, null).length, 2);
  assert.deepEqual(unannounced(files, "2026-11-29T18:00:02.000Z").map((file) => file.name), ["sink.jpg"]);
  assert.deepEqual(unannounced(files, "2026-11-29T19:00:00.000Z"), []);
});

test("the customer is told a person refines the estimate, with no promise of when or of a new price", () => {
  const screen = read("components/estimator/EstimateUploads.tsx") + read("components/estimator/GuidedEstimator.tsx").match(/const UPLOAD_HINT = "[^"]+"/)![0];
  assert.ok(screen.includes("Have plans or a written scope?") && screen.includes("It is optional"));
  assert.ok(!/within|minutes|hours|same day|right away|instant quote|new price|updated price|\bquote\b|\bbid\b/i.test(screen.replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, "")));
  assert.ok(!screen.includes("—"));
  // On the estimate itself, on both the results screen and the saved link, never on a legacy estimate.
  const view = read("components/estimator/EstimateView.tsx");
  assert.equal(view.split("<EstimateUploads").length - 1, 1);
  assert.ok(view.indexOf("<EstimateUploads") > view.indexOf("styles.totalCard") && view.indexOf("<EstimateUploads") < view.indexOf('aria-label="Project overview"'));
});

test("uploads never touch the price and a customer never sees staff files", () => {
  const lib = read("app/lib/estimator/files.ts"), route = read("app/api/estimator/files/route.ts");
  assert.ok(!/priceScope|priceEstimate|customerEstimate\(|saveVersion|recordDelivery|createOrReviseEstimate|acceptProposal/.test(lib + route));
  // The files are read for the team as a proposal on the project; that is the only thing the upload starts.
  assert.ok(route.includes("processProject(projectId") && route.includes("ESTIMATOR_READ_UPLOADS") && route.includes("isAiConfigured()"));
  assert.ok(lib.includes("startsWith(CUSTOMER_KEY_PREFIX)") && lib.includes('mimeType: "application/octet-stream"'));
  assert.ok(route.includes("guidedByToken") && route.includes("allowIntakeRequest") && route.includes("customer_files_announced"));
});
