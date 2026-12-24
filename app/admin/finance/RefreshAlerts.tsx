"use client";

import { useActionState } from "react";
import { refreshFinanceAlerts } from "./actions.ts";

export default function RefreshAlerts() {
  const [message, submit, pending] = useActionState(async () => {
    try {
      return await refreshFinanceAlerts();
    } catch {
      return "Couldn’t confirm the refresh. Reload the page before trying again.";
    }
  }, "");
  return (
    <form action={submit} aria-busy={pending}>
      <button className="lead-action" type="submit" disabled={pending}>
        {pending ? "Checking QuickBooks…" : "Refresh QuickBooks and alerts"}
      </button>
      <p role="status" className="fin-footnote">
        {pending ? "Checking for fixes. Please wait." : message || "Checks posted entries and clears fixed alerts. No emails or changes in QuickBooks."}
      </p>
    </form>
  );
}
