/**
 * The two PDFs of a scope estimate (owner, 4 December 2026).
 *
 *   client    the whole scope of work, line by line and by division, with ONE
 *             price for the project. No line, unit or division price, and no
 *             cost, margin or markup anywhere in the file.
 *   internal  every line with our cost and the client price, division and job
 *             totals, gross profit and margin, and where the money goes.
 *
 * Both are built from the same priced lines the Pricing screen shows, so the
 * PDFs, the screen and the QuickBooks estimate cannot disagree. No database,
 * no network. The route decides who may ask for which.
 *
 * Both are drawn on the company letterhead (`openSheet()` in
 * lib/p5/estimatePdf.ts: the real logo, the contact block, the accent rule and
 * the footer), P5 Home Co's unless the caller passes a child site's.
 */

import { rgb, type PDFFont } from "pdf-lib";

import { openSheet, wrap as wrapWords, type PdfSheet, type SheetBrand } from "../../../lib/p5/estimatePdf.ts";

import { divisionName, divisionOrder, unitLabel, withoutDivisionPrefix } from "./divisions.ts";
import { internalMarginLabel } from "./lineCost.ts";
import type { EstimateLine, PricingResult, ScopeDoc } from "./types.ts";

export type EstimatePdfKind = "client" | "internal";

export type EstimatePdfInput = {
  kind: EstimatePdfKind;
  project: {
    title: string;
    clientName: string;
    clientEmail?: string | null;
    clientPhone?: string | null;
    projectAddress?: string | null;
  };
  versionNo: number | null;
  /** Shown as written, for example "December 4, 2026". */
  dateLabel: string;
  doc: Pick<ScopeDoc, "summary" | "inclusions" | "exclusions" | "assumptions">;
  pricing: PricingResult;
  /** Shown when the saved price is locked and the scope has changed. */
  lockNote?: string | null;
  /** Whose letterhead: the site the job came from. P5 Home Co when left out. */
  brand?: SheetBrand;
};

const P5: SheetBrand = {
  name: "P5 Home Co", domain: "p5homeco.com", accent: "#A58C72", phone: "(208) 477-1169", email: "hello@p5homeco.com",
  logo: "/brands/p5-home-co-lockup-dark.png", endorsed: false,
};

const MUTED = rgb(0.42, 0.41, 0.39);

/** Plain punctuation and no control characters, whatever a source document carried. */
export function pdfText(value: unknown): string {
  return String(value ?? "")
    .replace(/[‐-―]/g, "-")
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/…/g, "...")
    .replace(/×/g, "x")
    .replace(/[\t\r]/g, " ")
    .replace(/[^\n\x20-\x7e¡-ÿ]/g, "")
    .replace(/ {2,}/g, " ");
}

export const usd = (n: number) =>
  `${n < 0 ? "-" : ""}$${Math.abs(n).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const pct = (n: number) => `${(n * 100).toFixed(1)}%`;
const qty = (n: number) => (Math.round(n * 100) / 100).toLocaleString("en-US", { maximumFractionDigits: 2 });
/** A rate to the cent when that reproduces the line, otherwise to four places so quantity times rate is the amount shown. */
const rate = (unit: number, quantity: number, amount: number) =>
  Math.abs((Math.round(unit * 100) / 100) * quantity - amount) < 0.005
    ? usd(unit)
    : `$${unit.toLocaleString("en-US", { minimumFractionDigits: 4, maximumFractionDigits: 4 })}`;

const wrap = (text: string, font: PDFFont, size: number, width: number): string[] =>
  pdfText(text).split("\n").flatMap((para) => (para.trim() ? wrapWords(para, font, size, width) : []));

/** What a line is called: its title, then its wording, never with a division in front. */
function lineWords(l: Pick<EstimateLine, "title" | "description">): { title: string; body: string } {
  const title = withoutDivisionPrefix((l.title ?? "").trim());
  const description = withoutDivisionPrefix((l.description ?? "").trim());
  if (!title) return { title: description, body: "" };
  const plain = (x: string) => x.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  if (plain(description) === plain(title)) return { title, body: "" };
  // "Kitchen: Remove cabinets" over "Kitchen: Remove and haul away..." says the room twice.
  const room = /^([^:]{2,40}):\s+/.exec(title)?.[1];
  const body = room && description.toLowerCase().startsWith(`${room.toLowerCase()}:`) ? description.slice(room.length + 1).trim() : description;
  return { title, body };
}

/** A credit is arithmetic on the price, not work: it has no place in a scope of work. */
const isWork = (l: EstimateLine) => l.basis !== "project-service-credit" && l.price >= 0;

function byDivision(lines: EstimateLine[]): { code: string; lines: EstimateLine[] }[] {
  const codes = [...new Set(lines.map((l) => l.division))].sort((a, b) => divisionOrder(a) - divisionOrder(b));
  return codes.map((code) => ({ code, lines: lines.filter((l) => l.division === code) }));
}

type Sheet = PdfSheet;

function header(s: Sheet, input: EstimatePdfInput, label: string, color?: ReturnType<typeof rgb>) {
  const left: [string, string[]][] = [
    ["Prepared for", [input.project.clientName || "Client"]],
    ["Job site", [input.project.projectAddress || "Not recorded"]],
  ];
  if (input.kind === "internal") {
    left.push(["Email", [input.project.clientEmail ?? ""]], ["Phone", [input.project.clientPhone ?? ""]]);
  }
  const right: [string, string[]][] = [
    ["Project", [input.project.title]],
    ["Date", [input.dateLabel]],
  ];
  if (input.versionNo !== null) right.push(["Scope version", [String(input.versionNo)]]);
  s.header(label, left, right, color);
}

// ---------------------------------------------------------------------------
// Client
// ---------------------------------------------------------------------------

async function clientPdf(input: EstimatePdfInput): Promise<Uint8Array> {
  const s = await openSheet(input.brand ?? P5);
  const M = s.left;
  const W = s.right + s.left;
  header(s, input, "Estimate");
  const p = input.pricing;
  const base = p.lines.filter((l) => !l.optional && isWork(l));
  const optional = p.lines.filter((l) => l.optional && isWork(l));

  if (pdfText(input.doc.summary).trim()) {
    s.para(input.doc.summary, M, W - 2 * M, { size: 10, gap: 8 });
  }

  const scope = (lines: EstimateLine[]) => {
    for (const d of byDivision(lines)) {
      s.need(46);
      s.shade(20);
      s.text(divisionName(d.code), M + 8, { size: 10, bold: true });
      s.y -= 24;
      for (const l of d.lines) {
        const words = lineWords(l);
        // Our own project hours are part of the work, not a quantity or an allowance the client chooses.
        const ours = l.basis.startsWith("project-service");
        const amount = ours ? "" : `${qty(l.quantity)} ${unitLabel(l.unit)}`;
        const width = W - 2 * M - 110;
        const title = wrap(words.title + (l.allowance && !ours && !/allowance/i.test(words.title) ? " (allowance)" : ""), s.bold, 9.5, width);
        // A title never sits alone at the foot of a page with its wording on the next.
        s.need(13 * title.length + 4 + (words.body ? 14 : 0));
        title.forEach((line, i) => {
          s.text(line, M + 8, { bold: true });
          if (i === 0 && amount) s.text(amount, 0, { color: MUTED, right: W - M - 8 });
          s.y -= 13;
        });
        if (words.body) s.para(words.body, M + 8, width, { size: 9, color: MUTED });
        s.y -= 6;
      }
      s.y -= 4;
    }
  };

  s.heading("Scope of work");
  scope(base);

  // One price for the whole project. Nothing above this line carries a figure.
  s.need(70);
  s.y -= 6;
  s.rule(s.ink);
  s.y -= 26;
  s.text("Total for the project", M, { size: 12, bold: true });
  s.text(usd(p.totals.basePrice), 0, { size: 16, bold: true, right: W - M });
  s.y -= 16;
  s.text("One price for all of the work listed above.", M, { size: 8.5, color: MUTED });
  s.y -= 16;
  if (input.lockNote) {
    s.para(input.lockNote, M, W - 2 * M, { size: 8.5, gap: 8 });
  }
  s.y -= 8;

  if (optional.length) {
    s.heading("Optional work, not in the total");
    scope(optional);
    s.need(30);
    s.text("All optional work together", M, { size: 10, bold: true });
    s.text(usd(p.totals.optionalPrice), 0, { size: 11, bold: true, right: W - M });
    s.y -= 24;
  }

  const sections: [string, string[]][] = [
    ["Included", input.doc.inclusions ?? []],
    ["Not included", input.doc.exclusions ?? []],
    ["What this estimate assumes", input.doc.assumptions ?? []],
  ];
  for (const [title, items] of sections) {
    if (!items.some((i) => pdfText(i).trim())) continue;
    s.heading(title);
    s.list(items);
    s.y -= 6;
  }
  return s.bytes(`Estimate for ${input.project.clientName || "client"}  |  ${input.dateLabel}`);
}

// ---------------------------------------------------------------------------
// Internal
// ---------------------------------------------------------------------------

const BASIS: Record<string, string> = {
  "project-service": "Project service",
  "project-service-credit": "Credit",
  "cost-book": "Cost book",
  "written-quote": "Written quote",
  "internal-labor": "P5 labor",
  allowance: "Allowance",
  percentage: "Percentage",
  "trip-charge": "Trip charge",
  "site-estimate": "Website estimate",
};

function policyLine(p: PricingResult): string {
  const overhead = `overhead ${pct(p.policy.overheadRate)}`;
  const profit = `profit target ${pct(p.policy.profitRate)}`;
  const reserve = `reserve ${pct(p.policy.contingencyRate)}`;
  const rule = `${overhead}, ${profit}, ${reserve}`;
  if (!p.policy.jobClassLabel) return `Overhead ${pct(p.policy.overheadRate)}, profit target ${pct(p.policy.profitRate)}, reserve ${pct(p.policy.contingencyRate)}.`;
  const floor = p.policy.minimumNet != null ? ` Net does not go below ${pct(p.policy.minimumNet)}.` : "";
  const gross = p.policy.grossTarget != null ? ` Gross target ${pct(p.policy.grossTarget)}.` : "";
  const applied = p.policy.policyApplied === false ? " The line prices are not the class price yet, because a cost is still unknown." : "";
  return `Job class ${p.policy.jobClassLabel}: ${rule}.${gross} The price is the highest of the net minimum, the category gross-margin price, the visit minimum and a protected price.${floor}${applied}`;
}

/** Sums that say "unknown" instead of pretending when a cost is missing. */
export function costTotals(lines: Pick<EstimateLine, "cost" | "price">[]): { cost: number | null; price: number; profit: number | null; margin: number | null } {
  const price = Math.round(lines.reduce((a, l) => a + l.price, 0) * 100) / 100;
  if (lines.some((l) => l.cost === null)) return { cost: null, price, profit: null, margin: null };
  const cost = Math.round(lines.reduce((a, l) => a + (l.cost as number), 0) * 100) / 100;
  const profit = Math.round((price - cost) * 100) / 100;
  return { cost, price, profit, margin: price > 0 ? profit / price : null };
}

async function internalPdf(input: EstimatePdfInput): Promise<Uint8Array> {
  const s = await openSheet(input.brand ?? P5);
  const M = s.left;
  const W = s.right + s.left;
  header(s, input, "Internal pricing", rgb(0.62, 0.2, 0.14));
  const p = input.pricing;
  s.shade(22);
  s.text("For P5 only. This file shows our costs and margin. The client receives the other PDF.", M + 8, { size: 9, bold: true });
  s.y -= 28;
  if (input.lockNote) {
    s.para(input.lockNote, M, W - 2 * M, { size: 9, gap: 8 });
  }

  // Columns: description | qty | our unit cost | our cost | client unit price | client price | margin
  const X = { desc: M, qty: 312, ucost: 366, cost: 424, uprice: 478, price: 534, margin: W - M };
  const DESC_W = 216;
  const tableHead = () => {
    s.text("LINE", X.desc, { size: 7, bold: true, color: MUTED });
    s.text("QTY", 0, { size: 7, bold: true, color: MUTED, right: X.qty });
    s.text("OUR UNIT", 0, { size: 7, bold: true, color: MUTED, right: X.ucost });
    s.text("OUR COST", 0, { size: 7, bold: true, color: MUTED, right: X.cost });
    s.text("CLIENT UNIT", 0, { size: 7, bold: true, color: MUTED, right: X.uprice });
    s.text("CLIENT PRICE", 0, { size: 7, bold: true, color: MUTED, right: X.price });
    s.text("MARGIN", 0, { size: 7, bold: true, color: MUTED, right: X.margin });
    s.y -= 5;
    s.rule();
    s.y -= 12;
  };
  const money = (n: number | null) => (n === null ? "unknown" : usd(n));
  const marginText = (lines: EstimateLine[], t: { margin: number | null }) => {
    if (lines.some((l) => l.cost === null)) return "unknown";
    const sold = lines.filter((l) => l.price > 0);
    if (sold.length && sold.every((l) => l.basis === "project-service" && !((l.cost ?? 0) > 0))) return "in overhead";
    return t.margin === null ? "-" : pct(t.margin);
  };
  const figures = (lines: EstimateLine[], t: { cost: number | null; price: number; margin: number | null }, bold: boolean) => {
    s.text(money(t.cost), 0, { size: 8.5, bold, right: X.cost });
    s.text(usd(t.price), 0, { size: 8.5, bold, right: X.price });
    s.text(marginText(lines, t), 0, { size: 8.5, bold, right: X.margin });
  };

  const table = (title: string, total: string, lines: EstimateLine[]) => {
    if (!lines.length) return;
    s.heading(title);
    tableHead();
    s.repeat = tableHead;
    for (const d of byDivision(lines)) {
      s.need(40);
      s.text(`${d.code} ${divisionName(d.code)}`, X.desc, { size: 9, bold: true });
      s.y -= 14;
      for (const l of d.lines) {
        const words = lineWords(l);
        const title = wrap(words.title, s.regular, 8.5, DESC_W);
        const label = BASIS[l.basis] ?? l.basis;
        // The source often opens with the same words ("Written quote from ..."): say it once.
        const note = !l.source ? label : l.source.toLowerCase().startsWith(label.toLowerCase()) ? l.source : `${label}: ${l.source}`;
        const notes = wrap(note, s.regular, 7, DESC_W);
        s.need(11 * title.length + 9 * notes.length + 6);
        const marginKind = internalMarginLabel(l);
        const margin = marginKind === "figure" ? pct((l.price - (l.cost as number)) / l.price) : marginKind;
        title.forEach((line, i) => {
          s.text(line, X.desc, { size: 8.5 });
          if (i === 0) {
            s.text(`${qty(l.quantity)} ${pdfText(l.unit)}`, 0, { size: 8.5, right: X.qty });
            s.text(money(l.unitCost), 0, { size: 8.5, right: X.ucost });
            s.text(money(l.cost), 0, { size: 8.5, right: X.cost });
            s.text(rate(l.unitPrice, l.quantity, l.price), 0, { size: 8.5, right: X.uprice });
            s.text(usd(l.price), 0, { size: 8.5, right: X.price });
            s.text(margin, 0, { size: 8.5, right: X.margin });
          }
          s.y -= 11;
        });
        for (const line of notes) { s.text(line, X.desc, { size: 7, color: MUTED }); s.y -= 9; }
        s.y -= 4;
      }
      s.need(18);
      s.rule();
      s.y -= 12;
      s.text(`${divisionName(d.code)} total`, X.desc, { size: 8.5, bold: true });
      figures(d.lines, costTotals(d.lines), true);
      s.y -= 18;
    }
    s.need(24);
    s.rule(s.ink);
    s.y -= 14;
    s.text(total, X.desc, { size: 9.5, bold: true });
    figures(lines, costTotals(lines), true);
    s.y -= 22;
    s.repeat = null;
  };

  const base = p.lines.filter((l) => !l.optional);
  const optional = p.lines.filter((l) => l.optional);
  table("Base estimate", "Base estimate total", base);
  table("Optional work, not in the base total", "Optional work total", optional);

  // Totals: the saved engine figures, never re-derived differently here.
  s.heading("Totals and margin");
  const row = (k: string, v: string, bold = false) => {
    s.need(15);
    s.text(k, M, { size: 10, bold });
    s.text(v, 0, { size: 10, bold, right: W - M });
    s.y -= 15;
  };
  const t = p.totals;
  row("Client price (base estimate)", usd(t.basePrice), true);
  row("Our cost", t.baseCost === null ? "unknown" : usd(t.baseCost));
  if (t.baseCost !== null) row("Gross profit (price less our cost)", usd(Math.round((t.basePrice - t.baseCost) * 100) / 100));
  row("Gross margin", t.margin === null ? "unknown" : pct(t.margin), true);
  if (t.optionalPrice) row("Optional work, client price (separate)", usd(t.optionalPrice));
  row("P5 labor hours", String(t.laborHours));
  if (t.costGaps && (t.costGaps.lines > 0 || t.costGaps.laborHours > 0)) {
    const hours = t.costGaps.laborHours
      ? `, including ${t.costGaps.laborHours} labor hour${t.costGaps.laborHours === 1 ? "" : "s"} with no cost per hour`
      : "";
    s.para(`Cost and margin cannot be worked out yet: ${t.costGaps.lines} line${t.costGaps.lines === 1 ? "" : "s"} with no known cost${hours}.`, M, W - 2 * M, { size: 9, color: MUTED });
  }
  s.y -= 6;

  if (t.profit) {
    s.heading("Where the money goes");
    if (t.profit.ownerLabor) row(`Our own hours, in our cost (${t.profit.ownerLabor.hours} hours, billed at ${usd(t.profit.ownerLabor.billed)})`, usd(t.profit.ownerLabor.cost));
    row("Gross profit", usd(t.profit.grossProfit));
    row(t.profit.overheadRate === undefined ? `Overhead (${pct(p.policy.overheadRate)} of the price)` : `Overhead without owner salaries (${pct(t.profit.overheadRate)} of the price)`, usd(t.profit.overhead));
    row("Reserve built into the lines", usd(t.profit.reserve));
    row("Profit after overhead and reserve", usd(t.profit.netProfit), true);
    row("Profit margin", `${pct(t.profit.netMargin)} (target ${pct(t.profit.targetNetMargin)})`, true);
    if (t.profit.ownerLabor?.netAfterAllOwnerPay !== undefined) {
      row("Owner pay these hours do not carry (rest of this job's share)", usd(t.profit.ownerLabor.notOnJob ?? 0));
      row("Left after all owner pay", `${usd(t.profit.ownerLabor.netAfterAllOwnerPay)} (${pct(t.profit.ownerLabor.marginAfterAllOwnerPay ?? 0)})`, true);
    }
    s.list(t.profit.notes ?? []);
    s.y -= 6;
  }

  s.heading("Priced from");
  const release = p.policy.pricingRelease;
  s.list([
    `Cost book: ${release?.version ?? p.policy.costBookVersion}${release ? ` (${release.source})` : ""}`,
    `Finish: ${p.policy.finishTier}. P5 labor: ${usd(p.policy.laborRate)} an hour.`,
    policyLine(p),
  ]);
  s.y -= 6;

  if (p.issues.length) {
    s.heading("Still open on this pricing");
    s.list(p.issues.map((i) => `${i.blocking ? "Must be settled: " : ""}${i.message}`));
  }
  return s.bytes(`INTERNAL  |  Do not send to the client  |  ${input.dateLabel}`);
}

export async function renderScopeEstimatePdf(input: EstimatePdfInput): Promise<Uint8Array> {
  return input.kind === "internal" ? internalPdf(input) : clientPdf(input);
}

export function estimatePdfFileName(kind: EstimatePdfKind, clientName: string, title: string): string {
  const safe = (x: string) => pdfText(x).replace(/[^A-Za-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 50);
  const who = safe(clientName) || safe(title) || "project";
  return kind === "internal" ? `P5-internal-pricing-${who}.pdf` : `P5-estimate-${who}.pdf`;
}
