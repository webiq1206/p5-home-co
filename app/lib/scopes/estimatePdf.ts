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
 * PDFs, the screen and the QuickBooks estimate cannot disagree. Pure: no
 * database, no network. The route decides who may ask for which.
 */

import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from "pdf-lib";

import { divisionName, divisionOrder, unitLabel, withoutDivisionPrefix } from "./divisions.ts";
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
};

const W = 612;
const H = 792;
const M = 48;
const INK = rgb(0.13, 0.13, 0.12);
const MUTED = rgb(0.42, 0.41, 0.39);
const RULE = rgb(0.82, 0.8, 0.76);
const BAND = rgb(0.95, 0.94, 0.91);
const TAN = rgb(0.72, 0.6, 0.42);

/** The standard fonts hold Windows-1252 only: anything else would throw. */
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
const qty = (n: number) => (Number.isInteger(n) ? String(n) : String(Math.round(n * 100) / 100));

function wrap(text: string, font: PDFFont, size: number, width: number): string[] {
  const out: string[] = [];
  for (const para of pdfText(text).split("\n")) {
    let line = "";
    for (const word of para.split(" ").filter(Boolean)) {
      let w = word;
      // A word wider than the column is cut, never allowed to run off the page.
      while (font.widthOfTextAtSize(w, size) > width && w.length > 1) {
        let n = w.length - 1;
        while (n > 1 && font.widthOfTextAtSize(w.slice(0, n), size) > width) n--;
        if (line) { out.push(line); line = ""; }
        out.push(w.slice(0, n));
        w = w.slice(n);
      }
      const next = line ? `${line} ${w}` : w;
      if (font.widthOfTextAtSize(next, size) > width && line) { out.push(line); line = w; } else line = next;
    }
    if (line) out.push(line);
  }
  return out;
}

/** What a line is called: its title, then its wording, never with a division in front. */
function lineWords(l: Pick<EstimateLine, "title" | "description">): { title: string; body: string } {
  const title = withoutDivisionPrefix((l.title ?? "").trim());
  const description = withoutDivisionPrefix((l.description ?? "").trim());
  if (!title) return { title: description, body: "" };
  const plain = (x: string) => x.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  if (plain(description) === plain(title)) return { title, body: "" };
  return { title, body: description };
}

/** A credit is arithmetic on the price, not work: it has no place in a scope of work. */
const isWork = (l: EstimateLine) => l.basis !== "project-service-credit" && l.price >= 0;

function byDivision(lines: EstimateLine[]): { code: string; lines: EstimateLine[] }[] {
  const codes = [...new Set(lines.map((l) => l.division))].sort((a, b) => divisionOrder(a) - divisionOrder(b));
  return codes.map((code) => ({ code, lines: lines.filter((l) => l.division === code) }));
}

class Sheet {
  pdf!: PDFDocument;
  font!: PDFFont;
  bold!: PDFFont;
  page!: PDFPage;
  y = 0;
  footer = "";
  /** Drawn again at the top of every new page (a table heading). */
  repeat: (() => void) | null = null;

  static async open(footer: string): Promise<Sheet> {
    const s = new Sheet();
    s.pdf = await PDFDocument.create();
    s.font = await s.pdf.embedFont(StandardFonts.Helvetica);
    s.bold = await s.pdf.embedFont(StandardFonts.HelveticaBold);
    s.footer = footer;
    s.addPage();
    return s;
  }
  addPage() {
    this.page = this.pdf.addPage([W, H]);
    this.y = H - M;
  }
  need(height: number) {
    if (this.y - height >= M + 24) return;
    this.addPage();
    this.repeat?.();
  }
  text(value: string, x: number, opts: { size?: number; bold?: boolean; color?: ReturnType<typeof rgb>; right?: number } = {}) {
    const size = opts.size ?? 9.5;
    const font = opts.bold ? this.bold : this.font;
    const t = pdfText(value);
    const at = opts.right !== undefined ? opts.right - font.widthOfTextAtSize(t, size) : x;
    this.page.drawText(t, { x: at, y: this.y, size, font, color: opts.color ?? INK });
  }
  para(value: string, x: number, width: number, opts: { size?: number; bold?: boolean; color?: ReturnType<typeof rgb>; gap?: number } = {}) {
    const size = opts.size ?? 9.5;
    const lead = size * 1.38;
    for (const line of wrap(value, opts.bold ? this.bold : this.font, size, width)) {
      this.need(lead);
      this.text(line, x, opts);
      this.y -= lead;
    }
    this.y -= opts.gap ?? 0;
  }
  rule(color = RULE) {
    this.page.drawLine({ start: { x: M, y: this.y }, end: { x: W - M, y: this.y }, thickness: 0.6, color });
  }
  band(height: number) {
    this.page.drawRectangle({ x: M, y: this.y - height + 13, width: W - 2 * M, height, color: BAND });
  }
  heading(value: string) {
    this.need(90);
    this.y -= 8;
    this.text(value.toUpperCase(), M, { size: 8.5, bold: true, color: MUTED });
    this.y -= 6;
    this.rule();
    this.y -= 14;
  }
  list(items: string[]) {
    for (const item of items.filter((i) => pdfText(i).trim())) {
      const lines = wrap(item, this.font, 9.5, W - 2 * M - 12);
      lines.forEach((line, i) => {
        this.need(13);
        if (i === 0) this.text("-", M);
        this.text(line, M + 12);
        this.y -= 13;
      });
    }
  }
  async bytes(): Promise<Uint8Array> {
    const pages = this.pdf.getPages();
    pages.forEach((p, i) => {
      p.drawLine({ start: { x: M, y: M + 6 }, end: { x: W - M, y: M + 6 }, thickness: 0.5, color: RULE });
      p.drawText(pdfText(this.footer), { x: M, y: M - 6, size: 7.5, font: this.font, color: MUTED });
      const n = `Page ${i + 1} of ${pages.length}`;
      p.drawText(n, { x: W - M - this.font.widthOfTextAtSize(n, 7.5), y: M - 6, size: 7.5, font: this.font, color: MUTED });
    });
    return this.pdf.save();
  }
}

function header(s: Sheet, input: EstimatePdfInput, label: string) {
  s.page.drawRectangle({ x: M, y: s.y - 2, width: 28, height: 3, color: TAN });
  s.y -= 22;
  s.text("P5 Home Co", M, { size: 18, bold: true });
  s.text(label, 0, { size: 11, bold: true, color: MUTED, right: W - M });
  s.y -= 26;
  const left: [string, string][] = [
    ["Prepared for", input.project.clientName || "Client"],
    ["Job site", input.project.projectAddress || "Not recorded"],
  ];
  if (input.kind === "internal") {
    if (input.project.clientEmail) left.push(["Email", input.project.clientEmail]);
    if (input.project.clientPhone) left.push(["Phone", input.project.clientPhone]);
  }
  const right: [string, string][] = [
    ["Project", input.project.title],
    ["Date", input.dateLabel],
  ];
  if (input.versionNo !== null) right.push(["Scope version", String(input.versionNo)]);
  const top = s.y;
  const column = (rows: [string, string][], x: number, width: number) => {
    s.y = top;
    for (const [k, v] of rows) {
      s.text(k.toUpperCase(), x, { size: 7.5, bold: true, color: MUTED });
      s.y -= 12;
      s.para(v, x, width, { size: 10, gap: 5 });
    }
    return s.y;
  };
  const a = column(left, M, 250);
  const b = column(right, M + 290, W - 2 * M - 290);
  s.y = Math.min(a, b) - 4;
  s.rule(INK);
  s.y -= 18;
}

// ---------------------------------------------------------------------------
// Client
// ---------------------------------------------------------------------------

async function clientPdf(input: EstimatePdfInput): Promise<Uint8Array> {
  const s = await Sheet.open(`P5 Home Co  |  Estimate for ${input.project.clientName || "client"}  |  ${input.dateLabel}`);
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
      s.band(20);
      s.text(divisionName(d.code), M + 8, { size: 10, bold: true });
      s.y -= 24;
      for (const l of d.lines) {
        const words = lineWords(l);
        const amount = `${qty(l.quantity)} ${unitLabel(l.unit)}`;
        const width = W - 2 * M - 110;
        const title = wrap(words.title + (l.allowance && !/allowance/i.test(words.title) ? " (allowance)" : ""), s.bold, 9.5, width);
        s.need(13 * title.length + 4);
        title.forEach((line, i) => {
          s.text(line, M + 8, { bold: true });
          if (i === 0) s.text(amount, 0, { color: MUTED, right: W - M - 8 });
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
  s.rule(INK);
  s.y -= 26;
  s.text("Total for the project", M, { size: 12, bold: true });
  s.text(usd(p.totals.basePrice), 0, { size: 16, bold: true, right: W - M });
  s.y -= 16;
  s.text("One price for all of the work listed above.", M, { size: 8.5, color: MUTED });
  s.y -= 24;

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
  return s.bytes();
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

/** Sums that say "unknown" instead of pretending when a cost is missing. */
export function costTotals(lines: Pick<EstimateLine, "cost" | "price">[]): { cost: number | null; price: number; profit: number | null; margin: number | null } {
  const price = Math.round(lines.reduce((a, l) => a + l.price, 0) * 100) / 100;
  if (lines.some((l) => l.cost === null)) return { cost: null, price, profit: null, margin: null };
  const cost = Math.round(lines.reduce((a, l) => a + (l.cost as number), 0) * 100) / 100;
  const profit = Math.round((price - cost) * 100) / 100;
  return { cost, price, profit, margin: price > 0 ? profit / price : null };
}

async function internalPdf(input: EstimatePdfInput): Promise<Uint8Array> {
  const s = await Sheet.open(`INTERNAL  |  P5 Home Co pricing for ${input.project.title}  |  ${input.dateLabel}  |  Do not send to the client`);
  header(s, input, "Internal pricing");
  const p = input.pricing;
  s.band(22);
  s.text("For P5 only. This file shows our costs and margin. The client receives the other PDF.", M + 8, { size: 9, bold: true });
  s.y -= 28;

  // Columns: description | qty | our unit cost | our cost | client unit price | client price | margin
  const X = { desc: M, qty: 300, ucost: 352, cost: 408, uprice: 462, price: 520, margin: W - M };
  const DESC_W = 200;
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
  const figures = (t: { cost: number | null; price: number; margin: number | null }, bold: boolean) => {
    s.text(money(t.cost), 0, { size: 8.5, bold, right: X.cost });
    s.text(usd(t.price), 0, { size: 8.5, bold, right: X.price });
    s.text(t.margin === null ? "-" : pct(t.margin), 0, { size: 8.5, bold, right: X.margin });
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
        const title = wrap(words.title, s.font, 8.5, DESC_W);
        const label = BASIS[l.basis] ?? l.basis;
        // The source often opens with the same words ("Written quote from ..."): say it once.
        const note = !l.source ? label : l.source.toLowerCase().startsWith(label.toLowerCase()) ? l.source : `${label}: ${l.source}`;
        const notes = wrap(note, s.font, 7, DESC_W);
        s.need(11 * title.length + 9 * notes.length + 6);
        const margin = l.cost === null || l.price <= 0 ? null : (l.price - l.cost) / l.price;
        title.forEach((line, i) => {
          s.text(line, X.desc, { size: 8.5 });
          if (i === 0) {
            s.text(`${qty(l.quantity)} ${pdfText(l.unit)}`, 0, { size: 8.5, right: X.qty });
            s.text(money(l.unitCost), 0, { size: 8.5, right: X.ucost });
            s.text(money(l.cost), 0, { size: 8.5, right: X.cost });
            s.text(usd(l.unitPrice), 0, { size: 8.5, right: X.uprice });
            s.text(usd(l.price), 0, { size: 8.5, right: X.price });
            s.text(margin === null ? "-" : pct(margin), 0, { size: 8.5, right: X.margin });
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
      figures(costTotals(d.lines), true);
      s.y -= 18;
    }
    s.need(24);
    s.rule(INK);
    s.y -= 14;
    s.text(total, X.desc, { size: 9.5, bold: true });
    figures(costTotals(lines), true);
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
  if (t.baseCost === null && t.costGaps) {
    s.para(`Cost and margin cannot be worked out yet: ${t.costGaps.lines} line${t.costGaps.lines === 1 ? "" : "s"} with no known cost and ${t.costGaps.laborHours} labor hours with no cost per hour.`, M, W - 2 * M, { size: 9, color: MUTED });
  }
  s.y -= 6;

  if (t.profit) {
    s.heading("Where the money goes");
    row("Gross profit", usd(t.profit.grossProfit));
    row(`Overhead (${pct(p.policy.overheadRate)} of the price)`, usd(t.profit.overhead));
    row("Reserve built into the lines", usd(t.profit.reserve));
    row("Profit after overhead and reserve", usd(t.profit.netProfit), true);
    row("Profit margin", `${pct(t.profit.netMargin)} (target ${pct(t.profit.targetNetMargin)})`, true);
    s.list(t.profit.notes ?? []);
    s.y -= 6;
  }

  s.heading("Priced from");
  const release = p.policy.pricingRelease;
  s.list([
    `Cost book: ${release?.version ?? p.policy.costBookVersion}${release ? ` (${release.source})` : ""}`,
    `Finish: ${p.policy.finishTier}. P5 labor: ${usd(p.policy.laborRate)} an hour.`,
    `Overhead ${pct(p.policy.overheadRate)}, profit target ${pct(p.policy.profitRate)}, reserve ${pct(p.policy.contingencyRate)}.`,
  ]);
  s.y -= 6;

  if (p.issues.length) {
    s.heading("Still open on this pricing");
    s.list(p.issues.map((i) => `${i.blocking ? "Must be settled: " : ""}${i.message}`));
  }
  return s.bytes();
}

export async function renderScopeEstimatePdf(input: EstimatePdfInput): Promise<Uint8Array> {
  return input.kind === "internal" ? internalPdf(input) : clientPdf(input);
}

export function estimatePdfFileName(kind: EstimatePdfKind, clientName: string, title: string): string {
  const safe = (x: string) => pdfText(x).replace(/[^A-Za-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 50);
  const who = safe(clientName) || safe(title) || "project";
  return kind === "internal" ? `P5-internal-pricing-${who}.pdf` : `P5-estimate-${who}.pdf`;
}
