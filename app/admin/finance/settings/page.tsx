import { requireFinanceViewer } from "../../page-access.ts";
/**
 * Finance settings (S106, S125, S140, S208): the decision register made
 * concrete. Every number here is policy the engines read - nothing is
 * hardcoded at a call site.
 */

import { checkDatabase } from "../../../lib/db.ts";
import { loadFinanceSettings } from "../../../lib/finance/settings.ts";
import { updateReserves } from "../actions.ts";
import { money } from "../queries.ts";

export const dynamic = "force-dynamic";

export default async function SettingsPage() {
  const user = await requireFinanceViewer();
  const db = await checkDatabase();
  if (!db.ok) {
    return (
      <main className="admin-main">
        <h1 className="admin-h1">Settings</h1>
        <div className="admin-notice admin-notice-error">
          <strong>Database unavailable</strong>
          {db.detail}
        </div>
      </main>
    );
  }

  const s = await loadFinanceSettings();
  const isAdmin = user?.role === "administrator";

  const role = (r: string) => r.replaceAll("_", " ");
  return (
    <main className="admin-main app-stack app-screen">
      <h1 className="admin-h1">Finance settings</h1>
      <p className="admin-sub">The figures the finance screens work from. Every change is recorded.</p>

      <form action={updateReserves} className="app-card" data-keep>
        <h2>Reserves and tax</h2>
        <label className="app-label">Cash we always keep in the bank ($)
          <input className="app-input" name="minimumOperatingReserve" type="number" inputMode="decimal" step="0.01" defaultValue={s.reserves.minimumOperatingReserve} disabled={!isAdmin} />
        </label>
        <label className="app-check">
          <input type="checkbox" name="confirmed" defaultChecked={s.reserves.minimumOperatingReserveConfirmed} disabled={!isAdmin} />
          <span>The owners confirmed this reserve</span>
        </label>
        <label className="app-label">Set aside for income tax, percent of profit
          <input className="app-input" name="taxRate" type="number" inputMode="decimal" step="0.1" min="0" max="60" defaultValue={Math.round(s.taxReserve.rate * 1000) / 10} disabled={!isAdmin} />
        </label>
        <label className="app-check">
          <input type="checkbox" name="taxConfirmed" defaultChecked={s.taxReserve.rateConfirmedByCpa} disabled={!isAdmin} />
          <span>The CPA confirmed this rate</span>
        </label>
        <label className="app-label">What an hour of our own labor costs us ($)
          <input className="app-input" name="internalLaborRate" type="number" inputMode="decimal" step="0.01" min="0" max="500" defaultValue={s.internalLabor?.costRatePerHour ?? 0} disabled={!isAdmin} />
        </label>
        <p className="app-muted">Wages and burden of a crew member. It prices the hours logged on a job. Leave it at 0 for the owners&apos; own hours: owner pay is already in the overhead every job carries, so job profit here is what is left after all owner pay, and a figure for owner hours would count that pay twice. Until both boxes are ticked, safe cash shows as provisional and one item stays open under Needs your attention.</p>
        {isAdmin ? (
          <div className="app-savebar"><button className="app-btn app-btn-primary" type="submit">Save settings</button></div>
        ) : (
          <p className="app-muted">Only an administrator can change these.</p>
        )}
      </form>

      <details className="app-details app-details-card">
        <summary>Who approves a bill</summary>
        <ul className="app-list">
          {s.billApprovalTiers.map((t, i) => (
            <li key={i}><div className="app-row"><b>{t.upTo === null ? "Anything larger" : `Up to ${money(t.upTo)}`}</b><span>{t.approvers.map(role).join(" and ")}</span></div></li>
          ))}
        </ul>
      </details>

      <details className="app-details app-details-card">
        <summary>When reminders go out</summary>
        <ul className="app-list">
          <li><div className="app-row"><span>Vendor paperwork expiring</span><b>{s.complianceReminderDays.join(", ")} days before</b></div></li>
          <li><div className="app-row"><span>Subscription renewals</span><b>{s.subscriptionAlertDays.join(", ")} days before</b></div></li>
          <li><div className="app-row"><span>Insurance renewals</span><b>{s.insuranceAlertDays.join(", ")} days before</b></div></li>
          <li><div className="app-row"><span>A forecast counts as old after</span><b>{s.forecastStaleDays} days</b></div></li>
          <li><div className="app-row"><span>An invoice counts as likely to be paid within</span><b>{s.highConfidenceArDays} days</b></div></li>
          <li><div className="app-row"><span>1099 threshold</span><b>{money(s.form1099Threshold)}</b></div></li>
          <li><div className="app-row"><span>Owner distributions</span><b>{s.distributionCadence}</b></div></li>
        </ul>
      </details>
    </main>
  );
}
