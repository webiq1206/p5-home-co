"use client";

import type { PDFFont, PDFPage } from "pdf-lib";

type Value = string | number | null;
type Section = { title: string; headers: string[]; rows: Value[][] };
type Report = { name: string; period: string; notes: string[]; sections: Section[] };

const dollars = new Intl.NumberFormat("en-US", {
  style: "currency", currency: "USD", currencySign: "accounting",
});
const display = (value: Value) => typeof value === "number" ? dollars.format(value / 100) : value ?? "N/A";
const ink = "20231F", bronze = "705A45", bone = "F1EDE4", paper = "FBFAF6", red = "8A3B2F";

function columns({ headers, rows }: Section) {
  const count = rows.reduce((max, row) => Math.max(max, row.length), Math.max(headers.length, 1));
  return Array.from({ length: count }, (_, i) => {
    const label = headers[i] || `Column ${i + 1}`;
    const numeric = rows.some(row => typeof row[i] === "number");
    const length = rows.reduce((n, row) => Math.max(n, display(row[i]).length), label.length);
    return { i, label, numeric, length };
  });
}

async function workbook(report: Report) {
  const { default: ExcelJS } = await import("exceljs");
  const book = new ExcelJS.Workbook();
  book.creator = "P5 Home Co.";
  book.title = report.name;
  const sections = [...report.sections];
  if (report.notes.length || !sections.length) {
    sections.push({ title: "Notes", headers: ["Report notes"], rows: report.notes.map(note => [note]) });
  }
  const fill = (hex: string) => ({
    type: "pattern" as const, pattern: "solid" as const, fgColor: { argb: "FF" + hex },
  });
  const font = (hex: string, bold = false, size = 11) => ({
    name: "Calibri", size, bold, color: { argb: "FF" + hex },
  });
  // Keep cells literal, including strings beginning with formula characters.
  const lines = (text: string, width: number) => text.split(/\r?\n/).reduce(
    (n, line) => n + Math.max(1, Math.ceil(line.length / Math.max(1, width * 0.82))), 0);
  sections.forEach((section, index) => {
    const title = section.title.trim() || "Details";
    // The numeric prefix keeps titles unique after Excel's 31-character limit.
    const tab = `${index + 1} ${title.replace(/[\\/?*:[\]']/g, " ")}`.slice(0, 31).trim();
    const cols = columns(section);
    const sheet = book.addWorksheet(tab, {
      views: [{ state: "frozen", ySplit: 4, showGridLines: false }],
      pageSetup: { orientation: "landscape", fitToPage: true, fitToWidth: 1, fitToHeight: 0, printTitlesRow: "1:4" },
      headerFooter: { oddFooter: "&LP5 Home Co.  /  Private&R&P of &N" },
    });
    const widths = cols.map(({ i, length, numeric }) => {
      const width = cols.length === 1 ? 100 : Math.max(i === 0 ? 28 : 18, Math.min(numeric ? 27 : 54, length + 5));
      sheet.getColumn(i + 1).width = width;
      return width;
    });
    const total = widths.reduce((a, b) => a + b, 0);
    [report.name, report.period, title].forEach((text, i) => {
      if (cols.length > 1) sheet.mergeCells(i + 1, 1, i + 1, cols.length);
      const cell = sheet.getCell(i + 1, 1);
      cell.value = text;
      cell.font = font([paper, paper, bronze][i], i !== 1, [16, 11, 13][i]);
      cell.fill = fill(i === 2 ? bone : ink);
      cell.alignment = { wrapText: true, vertical: "middle", indent: 1 };
      sheet.getRow(i + 1).height = Math.min(409, 11 + lines(text, total * (i === 0 ? 0.62 : 0.85)) * [22, 16, 18][i]);
    });
    const headings = sheet.getRow(4);
    headings.height = 32;
    for (const { i, label } of cols) {
      const cell = headings.getCell(i + 1);
      cell.value = label;
      cell.font = font(paper, true);
      cell.fill = fill(bronze);
      cell.alignment = { wrapText: true, vertical: "middle", indent: 1 };
      headings.height = Math.min(409, Math.max(headings.height, 10 + 16 * lines(label, widths[i] - 4)));
    }
    section.rows.forEach((values, index) => {
      const row = sheet.getRow(index + 5);
      row.height = 23;
      for (const { i } of cols) {
        const value = values[i] ?? null;
        const cell = row.getCell(i + 1);
        const money = typeof value === "number";
        cell.value = money ? value / 100 : value;
        if (money) cell.numFmt = '"$"#,##0.00;("$"#,##0.00);"$"0.00';
        cell.font = font(money && value < 0 ? red : ink);
        cell.fill = fill(index % 2 ? paper : "FFFFFF");
        cell.alignment = { horizontal: money ? "right" : "left", wrapText: true, vertical: "middle", indent: 1 };
        if (typeof value === "string") row.height = Math.min(409, Math.max(row.height, 8 + 16 * lines(value, widths[i] - 2)));
      }
    });
    if (section.rows.length) {
      sheet.autoFilter = { from: { row: 4, column: 1 }, to: { row: section.rows.length + 4, column: cols.length } };
    } else {
      sheet.getCell("A5").value = "No rows for this period.";
    }
  });
  return new Uint8Array(await book.xlsx.writeBuffer());
}

async function pdf(report: Report) {
  const { PDFDocument, StandardFonts, rgb } = await import("pdf-lib");
  const doc = await PDFDocument.create();
  doc.setTitle(report.name);
  doc.setAuthor("P5 Home Co.");
  const body = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const color = (hex: string) => rgb(parseInt(hex.slice(0, 2), 16) / 255,
    parseInt(hex.slice(2, 4), 16) / 255, parseInt(hex.slice(4), 16) / 255);
  const glyphs = new Set(body.getCharacterSet());
  const safe = (s: string) => Array.from(s.normalize("NFC").replace(/−/g, "-").replace(/→/g, " to ")
    .replace(/Δ/g, "change").replace(/\s+/g, " "), ch => glyphs.has(ch.codePointAt(0)!) ? ch : "?").join("");
  const width = 792, height = 612, left = 30, span = width - 2 * left, end = height - 42;
  let page: PDFPage, y = 0;
  function text(s: string, x: number, top: number, size: number, font = body, hex = ink, right = false) {
    page.drawText(s, { x: right ? x - font.widthOfTextAtSize(s, size) : x, y: height - top, font, size, color: color(hex) });
  }
  function wrap(s: string, space: number, size: number, font: PDFFont = body) {
    const result: string[] = [];
    let line = "";
    for (const word of safe(s).split(" ")) {
      const next = line ? line + " " + word : word;
      if (font.widthOfTextAtSize(next, size) <= space) {
        line = next;
        continue;
      }
      if (line) result.push(line);
      if (font.widthOfTextAtSize(word, size) <= space) {
        line = word;
        continue;
      }
      line = "";
      for (const ch of word) {
        if (font.widthOfTextAtSize(line + ch, size) > space) {
          result.push(line);
          line = "";
        }
        line += ch;
      }
    }
    result.push(line);
    return result;
  }
  function stripe(top: number, h: number, hex: string) {
    page.drawRectangle({ x: left, y: height - top - h, width: span, height: h, color: color(hex) });
  }
  function startPage() {
    page = doc.addPage([width, height]);
    text("P5 HOME CO.    /    FINANCE", left, 28, 9, bold, bronze);
    text("PRIVATE", width - left, 28, 9, bold, bronze, true);
    stripe(36, 1, "A58C72");
    y = 43;
  }
  function paragraph(value: string, size: number, font = body, hex = ink) {
    for (const line of wrap(value, span, size, font)) {
      if (y + size + 4 > end) startPage();
      text(line, left, y + size, size, font, hex);
      y += size + 4;
    }
  }
  startPage();
  paragraph(report.name, 21, bold);
  paragraph(report.period, 11, bold, bronze);
  y += 6;
  for (const note of report.notes) {
    paragraph(note, 9);
    y += 3;
  }
  if (!report.sections.length) paragraph("No rows for this period.", 10);
  for (const section of report.sections) {
    const cols = columns(section);
    // Wide tables repeat their identifying column rather than shrinking the type.
    const panels = [cols.slice(0, 8)];
    for (let i = 8; i < cols.length; i += 7) panels.push([cols[0], ...cols.slice(i, i + 7)]);
    for (const [panel, fields] of panels.entries()) {
      const suffix = panels.length > 1 ? `   /   ${panel + 1} of ${panels.length}` : "";
      const title = section.title + suffix;
      const base = fields.map<number>(col => col.numeric ? 85 : 58);
      const weight = fields.map(col => col.numeric ? 1 : Math.min(52, col.length));
      const spare = span - base.reduce((a, b) => a + b);
      const total = weight.reduce((a, b) => a + b);
      const sizes = base.map((b, i) => b + spare * weight[i] / total);
      const labels = fields.map((col, i) => wrap(col.label, sizes[i] - 12, 8.5, bold));
      const headHeight = 10 + Math.max(...labels.map(v => v.length)) * 11;
      function heading(continued = false) {
        if (continued || y + 56 + headHeight > end) startPage();
        y += 9;
        paragraph(title + (continued ? "   /   continued" : ""), 12, bold, bronze);
        y += 3;
        if (y + headHeight + 22 > end) startPage();
        stripe(y, headHeight, ink);
        let x = left;
        fields.forEach((col, i) => {
          labels[i].forEach((line, n) => text(line, col.numeric ? x + sizes[i] - 6 : x + 6,
            y + 13 + n * 11, 8.5, bold, paper, col.numeric));
          x += sizes[i];
        });
        y += headHeight;
      }
      heading();
      if (!section.rows.length) {
        y += 5;
        paragraph("No rows for this period.", 9);
      }
      section.rows.forEach((values, rowIndex) => {
        const lines = fields.map((col, i) => wrap(display(values[col.i]), sizes[i] - 12, 9));
        const count = Math.max(...lines.map(v => v.length));
        if (y + count * 12 + 8 > end && count * 12 + headHeight < 490) heading(true);
        let offset = 0;
        while (offset < count) {
          if (y + 20 > end) heading(true);
          const take = Math.min(count - offset, Math.floor((end - y - 8) / 12));
          if (take < 1) throw new Error("Please shorten the column headings for PDF export.");
          const h = take * 12 + 8;
          if (rowIndex % 2) stripe(y, h, paper);
          let x = left;
          fields.forEach((col, i) => {
            const value = values[col.i];
            const hex = typeof value === "number" && value < 0 ? red : value == null ? bronze : ink;
            lines[i].slice(offset, offset + take).forEach((line, n) =>
              text(line, col.numeric ? x + sizes[i] - 6 : x + 6, y + 13 + n * 12, 9, body, hex, col.numeric));
            x += sizes[i];
          });
          y += h;
          stripe(y, 0.5, "DFDCD4");
          offset += take;
        }
      });
      y += 10;
    }
  }
  const pages = doc.getPages();
  pages.forEach((p, i) => {
    page = p;
    stripe(height - 33, 0.6, "A58C72");
    text("P5 Home Co.    /    USD    /    N/A indicates unavailable data", left, height - 18, 8, body, bronze);
    text(`${i + 1} of ${pages.length}`, width - left, height - 18, 8, bold, bronze, true);
  });
  return doc.save();
}

/** Export only the supplied snapshot. No additional data reads or uploads. */
export async function exportFinance(format: "pdf" | "xlsx", report: Report): Promise<void> {
  const bytes = format === "pdf" ? await pdf(report) : await workbook(report);
  const type = format === "pdf" ? "application/pdf" : "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
  const link = document.createElement("a");
  link.href = URL.createObjectURL(new Blob([new Uint8Array(bytes)], { type }));
  const name = `${report.name} ${report.period}`.replace(/[^a-z0-9]+/gi, "_").slice(0, 96).replace(/^_|_$/g, "");
  link.download = `P5_${name || "Finance"}.${format}`;
  try {
    document.body.appendChild(link);
    link.click();
  } finally {
    link.remove();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  }
}
