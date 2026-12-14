import { letterheadFor } from "../scopes/letterhead.ts";
import { openSheet } from "../../../lib/p5/estimatePdf.ts";
import { SCHEDULE_URL } from "../leads/scheduleLink.ts";
import type { Message } from "../notifications/render.ts";
import type { Transport, SendResult } from "../notifications/transport.ts";
import { brandConfig } from "./brands.ts";
import { customerConfirmation } from "./emails.ts";
import type { GuidedRow } from "./store.ts";
import { publicEstimate } from "./types.ts";

type Recipient = Pick<GuidedRow, "brand" | "first_name" | "last_name" | "email" | "price_withheld" | "customer_view">;
const dollars = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });

/** Use only the saved customer projection. Never render the internal report or a QuickBooks document. */
export async function confirmationWithPdf(row: Recipient, viewUrl: string): Promise<Message> {
  const brand = brandConfig(row.brand);
  if (!brand) throw new Error("Unknown estimate brand");
  const view = publicEstimate(row.customer_view);
  const sheet = await openSheet(letterheadFor(brand.name));
  const { left, width } = sheet;
  const ref = view.estimateNumber;
  const when = new Date(view.createdAt).toLocaleDateString("en-US", {
    timeZone: "America/Boise", month: "long", day: "numeric", year: "numeric",
  });
  sheet.header("Preliminary estimate", [
    ["Prepared for", [[row.first_name, row.last_name].filter(Boolean).join(" ")]],
    ["Project", [view.projectName]],
  ], [
    ["Prepared by", [brand.name]],
    ["Estimate", [ref, when]],
  ]);
  const range = row.price_withheld ? null : view.range;
  const showPrice = range && Number.isFinite(range.low) && Number.isFinite(range.high)
    && range.low > 0 && range.high >= range.low;
  sheet.heading("Project total");
  sheet.para(showPrice ? dollars.format(range.low) + " to " + dollars.format(range.high) : "Pricing pending review",
    left, width, { size: 17, bold: true, gap: 5 });
  sheet.para("For planning only. We confirm the scope, measurements and selections before preparing a written proposal.",
    left, width, { size: 10, gap: 6 });
  sheet.need(32);
  const label = "Schedule a one-hour walkthrough";
  sheet.text(label, left, { size: 11, color: sheet.ink, bold: true });
  sheet.link(left, sheet.y - 3, sheet.bold.widthOfTextAtSize(label, 11), 16, SCHEDULE_URL);
  sheet.y -= 18;
  sheet.rule();
  const preferences = (view.summary ?? []).filter(item => item.startsWith("Cabinet preference: "));
  if (preferences.length) {
    sheet.heading("Cabinet preferences");
    sheet.list(preferences.map(s => s.slice("Cabinet preference: ".length)));
  }
  sheet.heading("Scope of work");
  for (const division of view.divisions) {
    if (!division.items.length) continue;
    sheet.need(48);
    sheet.para(division.name, left, width, { size: 11, bold: true, gap: 4 });
    for (const item of division.items) {
      const qty = item.unit === "EA" || item.unit === "LS"
        ? item.quantity === 1 ? "" : item.quantity + " x "
        : item.quantity.toLocaleString("en-US") + " " + item.unit.toLowerCase() + " ";
      sheet.para(qty + item.text + (item.allowance ? " (allowance)" : ""), left + 12, width - 12, { size: 10, gap: 4 });
    }
    sheet.y -= 5;
  }
  if (!view.divisions.some(d => d.items.length)) sheet.list(view.summary ?? []);
  if (view.assumptions?.length) { sheet.heading("Assumptions"); sheet.list(view.assumptions); }
  if (view.exclusions?.length) { sheet.heading("Not included"); sheet.list(view.exclusions); }
  const content = await sheet.bytes("Preliminary estimate");
  const safeRef = String(ref || "estimate").replace(/[^a-zA-Z0-9_-]+/g, "").slice(0, 44);
  return {
    ...customerConfirmation(row, viewUrl),
    attachments: [{ filename: brand.id + "-estimate-" + safeRef + ".pdf", contentType: "application/pdf", content }],
  };
}

/** A rendering failure stays eligible for the ordinary retry pass. */
export async function sendCustomerEstimate(row: Recipient, viewUrl: string, transport: Transport): Promise<SendResult> {
  try {
    return await transport.send(row.email, await confirmationWithPdf(row, viewUrl));
  } catch {
    return { ok: false, error: "Unable to prepare or deliver the customer estimate PDF." };
  }
}
