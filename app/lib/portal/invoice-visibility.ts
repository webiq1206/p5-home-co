// Only the client projection uses this guard. Keep every transaction in
// the accounting ledger, including held advances and internal draws.
export function visibleInvoice(record: unknown, ref: string): boolean {
  if (!record || typeof record !== "object" || !ref) return false;
  const doc = record as Record<string, unknown>;
  if (doc.Id !== ref || doc.sparse === true) return false;
  if (doc.PrivateNote != null && typeof doc.PrivateNote !== "string") return false;
  const note = String(doc.PrivateNote ?? "").normalize("NFKC")
    .replace(/[\s_\u2010-\u2015-]+/gu, " ").trim();
  // A zero balance or a payment link never lifts a hold. Email status
  // alone cannot establish delivery for hand-delivered invoices.
  if (/\b(?:unsent|not (?:yet )?(?:sent|issued)|internal (?:use |accounting )?only|do not (?:send|issue|share|release|publish)|hold (?:for (?:approval|review)|until|sending)|draft only)\b/i.test(note)) return false;
  if (/^draft\b/i.test(note)) return false;
  for (const status of [doc.TxnStatus, doc.EmailStatus, doc.Status]) {
    if (status != null && typeof status !== "string") return false;
    if (/^(?:draft|unsent|needtosend|pendingsend|pendingapproval|void|voided|deleted)$/i
      .test(String(status ?? "").replace(/[\s_-]/g, ""))) return false;
  }
  return true;
}

// Return only the fields used by the server-side guard. Never spread this
// value into a client record or page. Both readers use the same column name.
export const invoiceReviewFields = `jsonb_build_object(
  'Id',t.raw->'Id','PrivateNote',t.raw->'PrivateNote','sparse',t.raw->'sparse',
  'TxnStatus',t.raw->'TxnStatus','EmailStatus',t.raw->'EmailStatus','Status',t.raw->'Status'
)`;
