/**
 * Portal sign-in: request a one-time email link. The confirmation reads the
 * same whether or not the address is registered.
 */

import { redirect } from "next/navigation";

import { checkDatabase } from "../lib/db.ts";
import { getPortalContact } from "../lib/portal/auth.ts";
import { requestLoginLink } from "./actions.ts";

export const dynamic = "force-dynamic";

export default async function PortalLoginPage({
  searchParams,
}: {
  searchParams: Promise<{ sent?: string; error?: string }>;
}) {
  const db = await checkDatabase();
  const params = await searchParams;

  if (db.ok) {
    const contact = await getPortalContact();
    if (contact && (contact.kind === "vendor" || contact.projectId !== null) && !params.error) {
      redirect(contact.kind === "vendor" ? "/portal/vendor" : "/portal/client");
    }
  }

  return (
    <main className="p5-access">
      <div className="p5-access-grid">
        <div className="p5-welcome">
          <a href="/">P5 Home Co</a>
          <h1>Project portal</h1>
          <p>Check your contract, approved changes, invoice history and outstanding balance.</p>
          <p>Vendors can use the same sign-in for their own workspace.</p>
        </div>
        <section aria-labelledby="p5-signin">
        <h2 id="p5-signin">Sign in by email</h2>
        <p>Use the email address registered with P5. Your link works once and expires in 15 minutes.</p>
        {params.sent && (
          <p role="status" className="lead-ok">
            If that address is registered, a sign-in link is on its way.
          </p>
        )}
        {params.error && (
          <p role="alert" className="lead-error-block lead-error">
            We couldn’t open your project. Request a new link or contact P5 for help.
          </p>
        )}
        {!db.ok ? (
          <p role="alert" className="lead-error-block lead-error">
            The portal is temporarily unavailable. Please try again later.
          </p>
        ) : (
          <form action={requestLoginLink} className="lead-form">
            <label className="lead-field">
              <span>Email address</span>
              <input name="email" type="email" required autoComplete="email" />
            </label>
            <button className="lead-action lead-action-primary" type="submit">
              Email me a sign-in link
            </button>
          </form>
        )}
        <p className="p5-access-help">Need access? <a href="/contact">Contact P5</a> to confirm your project email.</p>
        </section>
      </div>
    </main>
  );
}
