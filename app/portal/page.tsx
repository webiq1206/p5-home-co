/**
 * Portal sign-in: request a one-time email link. The confirmation reads the
 * same whether or not the address is registered.
 */

import Link from "next/link";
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
    if (
      contact &&
      (contact.kind === "vendor" || contact.projectId !== null) &&
      !params.error
    ) {
      redirect(contact.kind === "vendor" ? "/portal/vendor" : "/portal/client");
    }
  }

  return (
    <main className="p5-access">
      <div className="p5-access-grid">
        <div className="p5-welcome">
          <Link href="/" prefetch={false}>
            <img
              src="/brands/p5-home-co-lockup-dark.svg"
              width="151"
              height="30"
              alt="P5 Home Co"
            />
          </Link>
          <h1>Project portal</h1>
          <p>Check progress, view invoices and photos, or message your team.</p>
        </div>
        <section aria-labelledby="p5-signin">
          <h2 id="p5-signin">Sign in by email</h2>
          <p>
            Use your project email. Your one-time link expires in 15 minutes.
          </p>
          {params.sent && (
            <p role="status" className="lead-ok">
              If registered, check your inbox for a link.
            </p>
          )}
          {params.error && (
            <p role="alert" className="lead-error-block lead-error">
              Request a new link or contact P5 for help.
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
                <input
                  name="email"
                  type="email"
                  required
                  autoComplete="email"
                />
              </label>
              <button className="lead-action lead-action-primary" type="submit">
                Email me a sign-in link
              </button>
            </form>
          )}
          <p className="p5-access-help">
            Need access? <a href="tel:+12084771169">Call P5</a> or{" "}
            <a href="mailto:hello@p5homeco.com">email us</a>.
          </p>
        </section>
        <p className="p5-vendor-note">
          Vendors can use the same sign-in for their own workspace.
        </p>
      </div>
    </main>
  );
}
