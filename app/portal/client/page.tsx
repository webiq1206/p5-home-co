/**
 * Client portal (S152): the customer's own project, revenue side only.
 * Renders exclusively from clientPortalData - the projection layer guarantees
 * no internal cost, vendor pricing, margin or forecast can appear.
 */

import { redirect } from "next/navigation";

import { checkDatabase } from "../../lib/db.ts";
import { getPortalContact } from "../../lib/portal/auth.ts";
import { clientPortalData } from "../../lib/portal/queries.ts";
import { portalSignOut } from "../actions.ts";

export const dynamic = "force-dynamic";

function money(n: number): string {
  return n.toLocaleString("en-US", { style: "currency", currency: "USD" });
}

export default async function ClientPortalPage() {
  const db = await checkDatabase();
  if (!db.ok) redirect("/portal");
  const contact = await getPortalContact();
  if (!contact || contact.kind !== "client" || contact.projectId === null) {
    redirect("/portal");
  }
  const data = await clientPortalData(contact.projectId);
  if (!data) redirect("/portal?error=project");
  const p = data.project;

  return (
    <>
      <header className="portal-bar">
        <div className="admin-brand">
          P5 Home Co <small>Client portal</small>
        </div>
        <form action={portalSignOut}>
          <button type="submit">Sign out</button>
        </form>
      </header>
      <main className="admin-main p5-client">
        <h1 className="admin-h1">{p.name}</h1>
        <p className="admin-sub">
          {p.p5Id} · {p.status}
        </p>

        {!data.billingReady && <p className="portal-note">We don’t have confirmed invoice totals for this project yet. Please contact P5 to check your balance.</p>}
        <div className="fin-hero">
          <div className="admin-stat">
            <b>{money(p.revisedContract)}</b>
            <span>Contract incl. changes</span>
          </div>
          <div className="admin-stat">
            <b>{data.billingReady ? money(p.invoicedToDate) : "Pending"}</b>
            <span>Invoiced to date</span>
          </div>
          <div className="admin-stat">
            <b>{data.billingReady ? money(p.paidToDate) : "Pending"}</b>
            <span>Payments and credits</span>
          </div>
          <div className={data.billingReady && p.outstandingBalance > 0 ? "admin-stat admin-stat-alarm" : "admin-stat"}>
            <b>{data.billingReady ? money(p.outstandingBalance) : "Pending"}</b>
            <span>Open invoice balance</span>
          </div>
        </div>

        <section className="fin-section">
          <h2>Contract</h2>
          <div className="fin-table-wrap">
            <table className="fin-table">
              <tbody>
                <tr><td>Original contract</td><td className="fin-num">{money(p.contractAmount)}</td></tr>
                <tr><td>Approved change orders</td><td className="fin-num">{money(p.approvedChangeOrders)}</td></tr>
                <tr><td><strong>Revised contract</strong></td><td className="fin-num"><strong>{money(p.revisedContract)}</strong></td></tr>
              </tbody>
            </table>
          </div>
        </section>

        <section className="fin-section">
          <h2>Invoices</h2>
          <p className="fin-footnote">Your balance covers issued invoices. Future work and unbilled amounts are separate. Payments and credits reflect the most recent QuickBooks sync.</p>
          <div className="fin-table-wrap">
            <table className="fin-table p5-invoices">
              <thead>
                <tr><th>Invoice</th><th>Date</th><th>Due</th><th className="fin-num">Amount</th><th className="fin-num">Balance</th><th>Status</th></tr>
              </thead>
              <tbody>
                {data.invoices.map((inv, i) => (
                  <tr key={i} className="p5-invoice">
                    <td data-label="Invoice">{inv.number}</td>
                    <td data-label="Issued">{inv.date ?? "Not listed"}</td>
                    <td data-label="Due">{inv.due ?? "Not listed"}</td>
                    <td data-label="Amount" className="fin-num">{money(inv.amount)}</td>
                    <td data-label="Balance" className="fin-num">{money(inv.openBalance)}</td>
                    <td data-label="Status">
                      <span className={`fin-chip ${inv.status === "paid" ? "fin-chip-green" : inv.status === "open" ? "fin-chip-warning" : "fin-chip-info"}`}>
                        {inv.status}
                      </span>
                    </td>
                  </tr>
                ))}
                {data.invoices.length === 0 && (
                  <tr><td colSpan={6}>{data.billingReady ? "No invoices are listed yet." : "Invoice details are pending."}</td></tr>
                )}
              </tbody>
            </table>
          </div>
          <p className="fin-footnote">
            Payment links arrive with each emailed invoice. Questions? Reply to
            any invoice email and the P5 team will pick it up.
          </p>
        </section>
      </main>
    </>
  );
}
