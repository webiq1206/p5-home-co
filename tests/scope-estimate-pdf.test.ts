/**
 * The two PDFs of a scope estimate (owner, 4 December 2026): the client file
 * carries the whole scope and ONE total, the internal file carries our cost,
 * the client price and the margin on every line.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { PDFDocument } from "pdf-lib";

import { pdfTextLayers } from "../lib/p5/pdfText.ts";
import { costTotals, estimatePdfFileName, pdfText, renderScopeEstimatePdf, usd, type EstimatePdfInput } from "../app/lib/scopes/estimatePdf.ts";
import type { EstimateLine, PricingResult } from "../app/lib/scopes/types.ts";

const line = (over: Partial<EstimateLine>): EstimateLine => ({
  id: "l", taskId: "t", phase: "construction" as EstimateLine["phase"], division: "09", item: "labor" as EstimateLine["item"],
  title: "Kitchen: drywall", description: "Hang and finish drywall on the new wall", quantity: 120, unit: "SF",
  unitCost: 2.11, cost: 253.2, unitPrice: 4.37, price: 524.4, basis: "cost-book", source: "09-20-01", optional: false, allowance: false, notes: [], ...over,
});

const lines: EstimateLine[] = [
  line({ id: "a" }),
  line({ id: "b", division: "06", title: "Frame the new wall", description: "Frame the new wall", quantity: 14, unit: "LF", unitCost: 9.13, cost: 127.82, unitPrice: 18.91, price: 264.74 }),
  line({ id: "c", division: "01", title: "Project overhead credit", description: "Credit", quantity: 1, unit: "EA", unitCost: 0, cost: 0, unitPrice: -31.17, price: -31.17, basis: "project-service-credit" }),
  line({ id: "d", division: "09", title: "Paint the ceiling — two coats", description: "Paint the ceiling", quantity: 1, unit: "LS", unitCost: 88.03, cost: 88.03, unitPrice: 181.19, price: 181.19, optional: true }),
];
const pricing: PricingResult = {
  lines, issues: [{ key: "k", kind: "estimated-quantity", blocking: false, message: "The wall length is an estimate." }],
  totals: { baseCost: 381.02, basePrice: 757.97, optionalPrice: 181.19, margin: 0.4973, laborHours: 6,
    profit: { grossProfit: 376.95, overhead: 151.59, reserve: 34.64, netProfit: 190.72, netMargin: 0.2516, targetNetMargin: 0.25, status: "on-target", notes: [] } },
  policy: { overheadRate: 0.2, profitRate: 0.25, contingencyRate: 0.1, laborRate: 125, finishTier: "mid", costBookSource: "P5 Cost Book", costBookVersion: "P5-BID-2026-11-25",
    pricingRelease: { version: "P5-BID-2026-12-04", digest: "abc", source: "published" } },
};
const input = (kind: "client" | "internal"): EstimatePdfInput => ({
  kind, project: { title: "Nelson kitchen wall", clientName: "Dana Nelson", clientEmail: "dana@example.invalid", clientPhone: "208 555 0100", projectAddress: "2002 Primrose Dr, Nampa, ID 83686" },
  versionNo: 3, dateLabel: "December 4, 2026",
  doc: { summary: "Add a wall between the kitchen and the dining room.", inclusions: ["Protection of the floors"], exclusions: ["Electrical changes"], assumptions: ["Work in normal hours"] },
  pricing,
});

/** Every string a PDF draws, read back out of its text layer. */
const words = async (bytes: Uint8Array): Promise<string> => (await pdfTextLayers(Buffer.from(bytes))).join("\n");

test("the client PDF shows the whole scope and one total, and no other figure", async () => {
  const text = await words(await renderScopeEstimatePdf(input("client")));
  for (const s of ["Kitchen: drywall", "Hang and finish drywall on the new wall", "Frame the new wall", "Finishes", "Total for the project", "$757.97", "Electrical changes", "Work in normal hours"]) {
    assert.ok(text.includes(s), `client PDF is missing "${s}"`);
  }
  // The only dollar figures are the project total and the one optional total.
  const figures = [...text.matchAll(/-?\$[\d,]+\.\d\d/g)].map((m) => m[0]).sort();
  assert.deepEqual(figures, ["$181.19", "$757.97"]);
  for (const banned of ["cost", "margin", "markup", "profit", "overhead", "reserve", "credit", "09-20-01", "2.11", "4.37", "524.40", "INTERNAL"]) {
    assert.ok(!text.toLowerCase().includes(banned.toLowerCase()), `client PDF must not say "${banned}"`);
  }
});

test("the internal PDF shows our cost and the client price on every line, totals and margin", async () => {
  const text = await words(await renderScopeEstimatePdf(input("internal")));
  for (const s of ["Do not send to the client", "OUR COST", "CLIENT PRICE", "MARGIN",
    "$2.11", "$253.20", "$4.37", "$524.40", "$9.13", "$127.82", "$18.91", "$264.74", "-$31.17", "$88.03", "$181.19",
    "Finishes total", "Base estimate total", "$381.02", "$757.97", "49.7%", "Gross profit", "$376.95",
    "Profit after overhead and reserve", "$190.72", "25.2% (target 25.0%)", "P5-BID-2026-12-04", "The wall length is an estimate."]) {
    assert.ok(text.includes(s), `internal PDF is missing "${s}"`);
  }
});

test("a missing cost reads unknown, never zero", async () => {
  assert.deepEqual(costTotals([{ cost: null, price: 100 }, { cost: 10, price: 50 }]), { cost: null, price: 150, profit: null, margin: null });
  assert.deepEqual(costTotals([{ cost: 40, price: 100 }]), { cost: 40, price: 100, profit: 60, margin: 0.6 });
  const p = { ...pricing, lines: lines.map((l) => ({ ...l, cost: null, unitCost: null })), totals: { ...pricing.totals, baseCost: null, margin: null, profit: null, costGaps: { laborHours: 6, lines: 2 } } };
  const text = await words(await renderScopeEstimatePdf({ ...input("internal"), pricing: p }));
  assert.ok(text.includes("unknown"));
  assert.ok(!text.includes("$0.00"));
  assert.match(text, /2 lines with no known cost, including 6 labor hours with no cost per hour/);
});

test("text the standard fonts cannot draw is made safe, and long scopes run to more pages", async () => {
  assert.equal(pdfText("a — b “q” ☃ é"), 'a - b "q" é');
  assert.equal(usd(-1234.5), "-$1,234.50");
  const many = { ...pricing, lines: Array.from({ length: 140 }, (_, i) => line({ id: `x${i}`, title: `Line ${i} ${"word ".repeat(30)}` })) };
  for (const kind of ["client", "internal"] as const) {
    const bytes = await renderScopeEstimatePdf({ ...input(kind), pricing: many });
    assert.ok((await PDFDocument.load(bytes)).getPageCount() > 3);
  }
  assert.equal(estimatePdfFileName("client", "Dana Nelson", "x"), "P5-estimate-Dana-Nelson.pdf");
  assert.equal(estimatePdfFileName("internal", "", "Nelson kitchen wall"), "P5-internal-pricing-Nelson-kitchen-wall.pdf");
});

test("the route gives the internal PDF to P5 employees only and saves nothing", () => {
  const route = readFileSync(new URL("../app/api/scopes/[id]/estimate/pdf/route.ts", import.meta.url), "utf8");
  assert.match(route, /kind === "internal" && !seesInternal\(g\.user\)[^\n]*403/);
  assert.ok(route.indexOf("seesInternal(g.user)") < route.indexOf("loadWorkspace(id"), "the check comes before anything is loaded");
  assert.ok(!/addAsset|syncProjectFiles|qboRequest|sendMail|INSERT|UPDATE/.test(route));
  const ui = readFileSync(new URL("../app/scopes/_components/EstimatePdfs.tsx", import.meta.url), "utf8");
  assert.match(ui, /ws\.viewer\.internal && <a[^>]*kind=internal/);
});

test("in QuickBooks the internal PDF is never attached to an email, and sits on the estimate and the project", async () => {
  const { estimatePdfKey, estimatePdfTargets, estimatePdfsToQuickBooks } = await import("../app/lib/scopes/estimatePdfSync.ts");
  const both = estimatePdfTargets("77", "501");
  assert.deepEqual(both.internal, [
    { ref: { type: "Estimate", value: "77" }, includeOnSend: false },
    { ref: { type: "Customer", value: "501" }, includeOnSend: false },
  ]);
  assert.deepEqual(both.client, [{ ref: { type: "Estimate", value: "77" }, includeOnSend: true }]);
  // Before the project exists the internal file is on the estimate alone, still never sent.
  assert.deepEqual(estimatePdfTargets("77", null).internal, [{ ref: { type: "Estimate", value: "77" }, includeOnSend: false }]);
  // A new version, or a project created later, is a new pair of files.
  assert.notEqual(estimatePdfKey("77", 4, null), estimatePdfKey("77", 5, null));
  assert.notEqual(estimatePdfKey("77", 4, null), estimatePdfKey("77", 4, "501"));
  const saved = process.env.SCOPE_PDFS_QBO;
  process.env.SCOPE_PDFS_QBO = "off";
  assert.equal(estimatePdfsToQuickBooks(), false);
  delete process.env.SCOPE_PDFS_QBO;
  assert.equal(estimatePdfsToQuickBooks(), true);
  if (saved !== undefined) process.env.SCOPE_PDFS_QBO = saved;
  // The internal file goes straight to QuickBooks and is never a project file, so it cannot reach Drive or HubSpot.
  const source = readFileSync(new URL("../app/lib/scopes/estimatePdfSync.ts", import.meta.url), "utf8");
  assert.doesNotMatch(source, /insertAsset|createAsset|syncProjectFiles\(|from "[^"]*(hubspot|drive)/i);
  const attach = source.slice(source.indexOf("export async function attachEstimatePdfs"));
  assert.match(attach, /priceLock\?\.needsReprice/);
  assert.ok(attach.indexOf("priceLock?.needsReprice") < attach.indexOf("renderScopeEstimatePdf"), "the QuickBooks PDF path checks the reprice flag before it renders");
});

test("a job from a child site prints that site's letterhead; anything else prints P5 Home Co", async () => {
  const { letterheadFor } = await import("../app/lib/scopes/letterhead.ts");
  assert.equal(letterheadFor("Boise Handyman Co").logo, "/brands/letterhead/boise-handyman-co.png");
  assert.equal(letterheadFor("Boise ADU Co").name, "Boise Construction Co");
  for (const unknown of [null, undefined, "", "Somebody Else"]) assert.equal(letterheadFor(unknown).name, "P5 Home Co");
  const text = await words(await renderScopeEstimatePdf({ ...input("client"), brand: letterheadFor("Boise Cabinet Co") }));
  assert.match(text, /hello@boisecabinet\.co/);
  assert.match(text, /A P5 HOME CO COMPANY/);
  assert.match(text, /Nick Perkins, Owner/);
  assert.doesNotMatch(text, /hello@p5homeco\.com/);
});

test("final audit: a client PDF is never made from a scope with work still open, and sending from QuickBooks states what its form prints", async () => {
  const { readFileSync } = await import("node:fs");
  const route = readFileSync("app/api/scopes/[id]/estimate/pdf/route.ts", "utf8");
  assert.match(route, /kind === "client" && ws\.readiness\.status !== "ready"/);
  const buttons = readFileSync("app/scopes/_components/EstimatePdfs.tsx", "utf8");
  assert.match(buttons, /ready \? <a className="sc-btn" href=\{`\$\{base\}\?kind=client`\}/);
  const panel = readFileSync("app/scopes/_components/EstimatePanel.tsx", "utf8");
  assert.match(panel, /Rate and Amount columns are off/);
  assert.match(panel, /disabled=\{!!busy \|\| qboDown \|\| !columnsOff\}/);
  assert.doesNotMatch(panel, /Send estimate to client/);
});
