import type { ProjectView } from "../../lib/finance/dashboard.ts";

/** A job can have saved P5 amounts while a QuickBooks update is unresolved.
 * Keep the saved inputs visible, but never certify them as the current forecast. */
export function projectSourceIssue(v: ProjectView): string {
  const { head, books, result, target } = v;
  if (["Draft","Proposal","Contract Pending","Cancelled"].includes(head.status)) return "Check the contract status.";
  if (!head.qboCustomerId || !books?.connected) return "Check the QuickBooks job link.";
  if (books.stale || books.currentLink === false) return "Check the latest QuickBooks refresh and job link.";
  if (books.notes.some(note => note.includes("currency"))) return "Check the reporting currency.";
  if (result.revisedContract <= 0 || target?.basis !== "Net contract" || target.conflict)
    return "Confirm the client price and contract terms.";
  const localChanges = v.changeOrders.reduce((sum, change) => sum +
    (change.status === "approved" && !change.qboEstimateId ? Math.round(change.price * 100) : 0), 0);
  if (books.estimates.length && Math.round(result.revisedContract * 100) !== books.price + localChanges)
    return "Match the client price and approved changes in QuickBooks.";
  return "";
}

export function budgetIssue(v: ProjectView, now = Date.now()): string {
  const { books, result } = v;
  if (result.revisedBudget <= 0 || (v.linesWithoutBudget && !v.liveCost)) return "Complete the cost budget.";
  if (books?.stale || books?.currentLink === false) return "Check the latest QuickBooks budget refresh.";
  if (books?.budgetId && !books.native) return "Refresh the linked QuickBooks budget.";
  if (books?.native && !books.native.archived && books.native.state === "LOCKED") {
    const age = now - Date.parse(books.native.updated);
    if (!Number.isFinite(age) || age < -60000 || age >= 36 * 3600000) return "Refresh the linked budget.";
  }
  if (books?.estimates.some(e => e.conflict) || books?.notes.some(note => note.includes("differs from the QuickBooks budget")) ||
      (books?.complete && books.budget !== Math.round(result.revisedBudget * 100)))
    return "QuickBooks and P5 cost figures need review.";
  return "";
}
