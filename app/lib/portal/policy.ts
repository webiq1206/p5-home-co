import { createHash } from "node:crypto";
export function digest(...parts: unknown[]) {
  return createHash("sha256").update(JSON.stringify(parts)).digest("hex");
}
export const cents = (value: number) => Math.round(value * 100);
export function confirmed(
  original: number,
  changes: number,
  billed: number,
  verified: boolean,
) {
  const total = cents(original) + cents(changes);
  return verified && original > 0 && total > 0 && cents(billed) <= total;
}
export function paymentLink(input: unknown) {
  if (typeof input !== "string") return null;
  try {
    const url = new URL(input);
    return url.protocol === "https:" &&
      !url.port &&
      !url.username &&
      !url.password &&
      [
        "connect.intuit.com",
        "quickbooks.intuit.com",
        "app.qbo.intuit.com",
        "invoice.intuit.com",
        "payments.intuit.com",
      ].includes(url.hostname) &&
      url.pathname.length > 1
      ? url.href
      : null;
  } catch {
    return null;
  }
}
export function paymentRows(lines: unknown, invoices: Set<string>) {
  if (!Array.isArray(lines)) return [];
  return lines.flatMap((line) => {
    const links = line?.LinkedTxn;
    if (
      !Array.isArray(links) ||
      links.length !== 1 ||
      links[0]?.TxnType !== "Invoice" ||
      !invoices.has(links[0].TxnId) ||
      typeof line.Amount !== "number" ||
      !Number.isFinite(line.Amount) ||
      line.Amount <= 0
    )
      return [];
    return [{ invoice: String(links[0].TxnId), amount: line.Amount }];
  });
}
export function displayDate(value: string | null) {
  if (!value) return "Date pending";
  const day = /^\d{4}-\d{2}-\d{2}$/.test(value);
  return new Date(day ? value + "T12:00:00Z" : value).toLocaleDateString(
    "en-US",
    {
      month: "short",
      day: "numeric",
      year: "numeric",
      timeZone: "America/Boise",
    },
  );
}
