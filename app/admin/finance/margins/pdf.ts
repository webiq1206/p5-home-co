import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from "pdf-lib";
import { dollars as cash, percent as margin, type MarginReport } from "./model.ts";

const color = (hex: number) => rgb((hex >> 16) / 255, ((hex >> 8) & 255) / 255, (hex & 255) / 255);
const ink = color(0x191b1a), bronze = color(0x705a45), accent = color(0xa58c72);
const muted = color(0x515853), hairline = color(0xdcdad3), paper = color(0xf5f2ec);
const negative = color(0x943d2c);

/** Render exactly the filtered snapshot. No new QuickBooks reads, uploads or stored files. */
export async function marginPdf(report: MarginReport): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const [body, bold, display] = await Promise.all([
    StandardFonts.Helvetica, StandardFonts.HelveticaBold, StandardFonts.TimesRoman,
  ].map(font => doc.embedFont(font)));
  const title = report.basis === "estimate" ? "Estimated job margins" : "Actual job margins";
  doc.setTitle(title + " | " + report.period);
  doc.setAuthor("P5 Home Co.");
  // Standard PDF fonts use WinAnsi. Keep the project code visible even for names
  // that contain unsupported symbols. Never fail a whole export on one glyph.
  const glyphs = new Set(body.getCharacterSet());
  const safe = (value: string) => Array.from(value.normalize("NFC").replace(/\s+/g, " ").trim(),
    ch => glyphs.has(ch.codePointAt(0)!) ? ch : "?").join("");
  const width = 612, height = 792, left = 34, right = width - left, bottom = 710;
  let page: PDFPage, y = 0;

  function text(value: string, x: number, top: number, size = 9, font = body, fill = ink,
    limit = right - x, alignRight = false) {
    const s = safe(value);
    if (!s) return;
    const measured = font.widthOfTextAtSize(s, size);
    const scale = measured > limit ? limit / measured : 1;
    page.drawText(s, { x: alignRight ? x - measured * scale : x, y: height - top,
      size: size * scale, font, color: fill });
  }
  function wrap(value: string, limit: number, size: number, font = body) {
    const lines: string[] = [];
    let line = "";
    for (const word of safe(value).split(" ")) {
      const candidate = line ? line + " " + word : word;
      if (font.widthOfTextAtSize(candidate, size) <= limit) {
        line = candidate;
        continue;
      }
      if (line) lines.push(line);
      line = "";
      for (const ch of word) {
        if (font.widthOfTextAtSize(line + ch, size) > limit) {
          lines.push(line);
          line = "";
        }
        line += ch;
      }
    }
    if (line) lines.push(line);
    return lines;
  }
  function rule(top: number, fill = hairline, thickness = 0.55) {
    page.drawRectangle({ x: left, y: height - top, width: right - left, height: thickness, color: fill });
  }
  function header() {
    page = doc.addPage([width, height]);
    text("P5 HOME CO.", left, 39, 12, bold);
    text("FINANCE    /    INTERNAL", 132, 39, 8, bold, bronze);
    text("As of " + report.asOf, right, 39, 8.5, body, muted, 290, true);
    rule(50, accent, 1.2);
    text(title, left, 81, 25, display);
    text(report.period, right, 79, 10.5, bold, bronze, 272, true);
    y = 99;
    for (const line of wrap(report.subtitle, right - left, 9.5)) {
      text(line, left, y, 9.5, body, muted);
      y += 12;
    }
    for (const line of wrap(report.sync, right - left, 8.5)) {
      text(line, left, y, 8.5, body, muted);
      y += 11;
    }
    for (const line of wrap(report.warning, right - left, 9, bold)) {
      text(line, left, y + 2, 9, bold, negative);
      y += 12;
    }
    y += 6;
  }

  const { rows, total } = report;
  const coverage = rows.length === 1 ? (total.count ? "Included in totals" : "Excluded from totals")
    : `${total.count} of ${rows.length} jobs included in totals`;
  const missing = report.omitted ? `   /   ${report.omitted} outside this view with no date` : "";
  function summary() {
    page.drawRectangle({ x: left, y: height - y - 93, width: right - left, height: 93, color: paper });
    const half = (right - left) / 2;
    const metrics = [["Job profit", total.profit], ["Before office costs", total.before]] as const;
    metrics.forEach(([label, value], index) => {
      const x = left + half * index;
      const amount = total.count ? value : null;
      text(label, x + 14, y + 19, 10.5, bold, bronze);
      text(cash(amount), x + 14, y + 47, 22, bold, value < 0 ? negative : ink, half - 113);
      text(margin(amount, total.revenue), x + half - 14, y + 47, 14, bold, value < 0 ? negative : ink, 78, true);
    });
    page.drawRectangle({ x: width / 2, y: height - y - 51, width: 0.65, height: 40, color: hairline });
    rule(y + 61);
    const amounts = [["Revenue", total.revenue], ["Job cost", total.cost], ["Office labor", total.office]] as const;
    amounts.forEach(([label, value], index) => {
      const x = left + index * (right - left) / 3;
      text(label, x + 14, y + 81, 9, body, muted);
      text(cash(total.count ? value : null), x + 168, y + 81, 10, bold, ink, 99, true);
    });
    y += 112;
    text(coverage + missing, left, y, 9, bold, bronze);
    y += 14;
  }

  const columns = [
    ["Revenue", 262, 72], ["Job cost", 338, 70], ["Office labor", 408, 64],
    ["Job profit", 484, 70], ["Before office costs", 572, 81],
  ] as const;
  function tableHead() {
    rule(y, accent);
    text("Project", left + 4, y + 14, 8.8, bold, bronze);
    for (const [label, x, space] of columns) text(label, x, y + 14, 8.8, bold, bronze, space, true);
    rule(y + 21);
    y += 21;
  }
  function more() {
    header();
    text(coverage + missing, left, y + 8, 9, bold, bronze);
    y += 20;
    tableHead();
  }
  // A single job reads as a calculation from revenue to each result. Keep any
  // available figures even if one missing input excludes it from the portfolio.
  function detail(row: MarginReport["rows"][number]) {
    const titleLines = wrap(row.name || row.code, right - left, 19, display);
    const notes = wrap(row.reasons.join("  ·  "), right - left, 10);
    if (y + titleLines.length * 22 + notes.length * 14 + 315 > bottom) return false;
    rule(y, accent);
    y += 10;
    for (const name of titleLines) {
      y += 22;
      text(name, left, y, 19, display);
    }
    const identity = [row.code || `Job ${row.id}`, row.date].filter(Boolean).join("   /   ");
    text(identity, left, y + 18, 10, bold, bronze, 260);
    text(coverage + missing, right, y + 18, 9, body, muted, 270, true);
    y += 53;
    text("Calculation", left, y, 10, bold, bronze);
    text("Amount", right - 112, y, 10, bold, bronze, 130, true);
    text("Margin", right - 12, y, 10, bold, bronze, 94, true);
    y += 9;
    rule(y, accent);
    const steps = [
      ["Revenue", report.basis === "estimate" ? "Net contract including approved changes" : "Recorded revenue for the selected dates", row.revenue, false],
      ["Less job cost", report.basis === "estimate" ? "Budget including the office allowance" : "Recorded job costs for the selected dates", row.cost, false],
      ["Job profit", "Revenue less job cost", row.profit, true],
      ["Add back office labor", "Internal management, administration and accounting only", row.office, false],
      ["Before office costs", "Job profit plus office labor", row.before, true],
    ] as const;
    for (const [label, explanation, amount, isResult] of steps) {
      if (isResult) page.drawRectangle({ x: left, y: height - y - 45, width: right - left, height: 45, color: paper });
      text(label, left + 10, y + 19, 12, isResult ? bold : body);
      text(explanation, left + 10, y + 33, 9, body, muted, 254);
      const fill = amount == null ? muted : amount < 0 ? negative : ink;
      text(cash(amount), right - 112, y + 24, isResult ? 15 : 12, isResult ? bold : body, fill, 143, true);
      if (isResult) text(margin(amount, row.revenue), right - 12, y + 24, 13, bold, fill, 88, true);
      y += 45;
      rule(y);
    }
    if (notes.length) text("Review", left, y + 22, 10, bold, bronze);
    y += 24;
    for (const note of notes) {
      y += 14;
      text(note, left, y, 10);
    }
    return true;
  }
  header();
  const single = rows.length === 1 && detail(rows[0]);
  if (!single) {
    summary();
    tableHead();
    if (!rows.length) text("No projects match this selection.", left + 4, y + 24, 11, body, muted);
  }

  for (const row of single ? [] : rows) {
    const id = row.code || `Job ${row.id}`;
    const names = wrap(row.name || id, 143, 9.1, bold);
    const identity = [id, row.date].filter(Boolean).join("   /   ");
    const excluded = row.profit == null || row.before == null;
    const reasons = [excluded ? "Excluded from totals" : "", ...row.reasons].filter(Boolean).join("  ·  ");
    const noteLines = wrap(reasons, right - left - 8, 8.5);
    const blockHeight = 13 + (names.length + 1) * 11 + noteLines.length * 11;
    if (y + Math.min(blockHeight, 490) > bottom) more();
    const amounts = [row.revenue, row.cost, row.office, row.profit, row.before];
    columns.forEach(([, x, space], index) => {
      const amount = amounts[index];
      const fill = amount != null && amount < 0 ? negative : amount == null ? muted : ink;
      text(cash(amount), x, y + 14, 9.3, index >= 3 ? bold : body, fill, space, true);
      if (index >= 3) text(margin(amount, row.revenue), x, y + 25, 8.6, body, fill, space, true);
    });
    y += 3;
    for (const name of names) {
      if (y + 11 > bottom) more();
      text(name, left + 4, y + 11, 9.1, bold);
      y += 11;
    }
    if (y + 11 > bottom) more();
    text(identity, left + 4, y + 11, 8, body, muted, 143);
    y += 11;
    for (const line of noteLines) {
      if (y + 11 > bottom) more();
      text(line, left + 4, y + 11, 8.5, body, bronze);
      y += 11;
    }
    y += 10;
    rule(y);
  }

  const pages = doc.getPages();
  pages.forEach((sheet, index) => {
    page = sheet;
    rule(722, accent);
    text("Job profit equals revenue less job cost. The second figure adds back internal management, admin and accounting labor once.",
      left, 736, 8.5, body, muted);
    text("Each margin divides the amount by revenue. Totals use only jobs with both amounts. N/A means unavailable.",
      left, 748, 8.5, body, muted);
    text("P5 HOME CO.    /    PRIVATE", left, 766, 8, bold, bronze);
    text(`Page ${index + 1} of ${pages.length}`, right, 766, 8.5, bold, bronze, 100, true);
  });
  return doc.save();
}
