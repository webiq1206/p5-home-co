/** What to say after the QuickBooks step. The write asks for a Project; the words follow the flag QuickBooks sent back. */
export function quickBooksCreatedNotice(isProject: boolean | null, next: "create" | "update"): string {
  if (isProject === false) {
    return "QuickBooks sub-customer created. It is not a Project. Convert it in QuickBooks, then the estimate can be filed under it.";
  }
  if (isProject === true) {
    return next === "update"
      ? "QuickBooks project created. You can update the estimate now."
      : "QuickBooks project created. You can create the estimate now.";
  }
  return "QuickBooks record created. Check whether it is a Project or a sub-customer before filing the estimate.";
}
