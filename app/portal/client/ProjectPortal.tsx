import { randomUUID } from "node:crypto";
import { redirect } from "next/navigation";
import Link from "next/link";
import {
  PUBLIC_PHONE_DISPLAY,
  PUBLIC_PHONE_TEL,
  PUBLIC_PHONE_SMS,
  PUBLIC_EMAIL,
} from "../../publicIdentity.ts";
import type { ProjectScope } from "../../lib/portal/assignments.ts";
import { clientPreview, projectAdmin, portalAdmin, resourceUrl } from "../../lib/portal/navigation.ts";
import {
  projectInfo,
  allocations,
  cabinet,
  type Cabinet,
} from "../../lib/portal/project.ts";
import { displayDate } from "../../lib/portal/policy.ts";
import { sharedFiles } from "../../lib/portal/files.ts";
import { portalSignOut } from "../actions.ts";
import { clientReply } from "./actions.ts";
import Gallery from "./Gallery.tsx";

const money = (n: number) =>
  n.toLocaleString("en-US", { style: "currency", currency: "USD" });
const sections = [
  ["home", "Home", "M3 10L12 3l9 7v10h-6v-6H9v6H3Z"],
  ["billing", "Billing", "M5 3h14v18l-3-2-4 2-4-2-3 2ZM9 8h6M9 12h6"],
  ["progress", "Progress", "M3 6h3m4 0h11M3 12h3m4 0h11M3 18h3m4 0h11"],
  ["files", "Files", "M3 5h7l2 3h9v11H3ZM3 10h18"],
  ["messages", "Messages", "M4 4h16v13h-9l-6 4v-4H3V4ZM8 9h8m-8 4h5"],
];
const notices: Record<string, string> = {
  sent: "Message posted to your project.",
  recorded:
    "Response recorded. P5 will review it before updating the contract.",
  changed:
    "This request has changed or already received a response. Review the latest details.",
  invalid: "Enter a message up to 4,000 characters.",
  check:
    "QuickBooks has a newer balance or different invoice details. Please confirm with billing before paying.",
  unavailable:
    "QuickBooks couldn’t open this invoice. Try again or contact billing.",
  noLink:
    "Online payment isn’t available for this invoice. Use your original invoice email or contact billing.",
};
function Contacts({ refId }: { refId: string }) {
  return (
    <div className="pj-contact">
      <a href={PUBLIC_PHONE_TEL}>Call P5</a>
      <a href={PUBLIC_PHONE_SMS}>Text P5</a>
      <a
        href={
          "mailto:" +
          PUBLIC_EMAIL +
          "?subject=" +
          encodeURIComponent(refId + " project question")
        }
      >
        Email P5
      </a>
    </div>
  );
}
async function Files({ id, photos, previewContact }: {
  id: number; photos: boolean; previewContact?: number;
}) {
  const list = await sharedFiles(id, photos).catch(() => false as const);
  if (list === false)
    return (
      <p>
        We couldn’t load your {photos ? "photos" : "documents"}. Try again or
        message P5.
      </p>
    );
  if (!list?.items?.length)
    return (
      <p>
        {photos
          ? "Your team will share progress photos here."
          : "Signed agreements, plans and warranties will appear here when shared."}
      </p>
    );
  if (photos) return <Gallery key={id} items={list.items} project={id} previewContact={previewContact} />;
  return (
    <>
      {list.items.map((item) => (
        <a
          className="pj-line pj-link"
          key={item.key}
          href={resourceUrl("file", id, previewContact) + "&key=" + item.key}
        >
          {item.name}
          <span>PDF ↓</span>
        </a>
      ))}
    </>
  );
}
function Selections({ info }: { info: Cabinet | null }) {
  return (
    <section>
      <h2>Cabinetry</h2>
      {info ? (
        <>
          {info.stage && <p>Current stage · {info.stage}</p>}
          {info.delivery && (
            <p>Estimated delivery · {displayDate(info.delivery)}</p>
          )}
          {info.install && (
            <p>Estimated installation · {displayDate(info.install)}</p>
          )}
          {info.rows.map((r, i) => (
            <div className="pj-line" key={i}>
              <span>{r.category}</span>
              <strong>
                {r.value}
                {r.status !== "selected" ? " · " + r.status : ""}
              </strong>
            </div>
          ))}
        </>
      ) : (
        <p>Selections are temporarily unavailable. Message P5 for help.</p>
      )}
    </section>
  );
}
function ReplyForm({ preview, children }: { preview: boolean; children: React.ReactNode }) {
  // The preview emits neither a form nor a server action reference.
  return preview ? <div>{children}</div> : <form action={clientReply}>{children}</form>;
}

export default async function ProjectPortal({
  scope, params, preview,
}: {
  scope: ProjectScope;
  params: { tab?: string; notice?: string };
  preview: boolean;
}) {
  const previewContact = preview ? scope.contact : undefined;
  const id = scope.project;
  const data = await projectInfo(id);
  if (!data) redirect(preview ? portalAdmin + "?result=inactive" : "/portal?error=project");
  const p = data.project;
  const tab = sections.some((s) => s[0] === params.tab) ? params.tab : "home";
  const url = (key: string, project = String(id), contact = String(scope.contact)) =>
    (preview ? clientPreview(project, contact) : "/portal/client?project=" + project) +
    "&tab=" + key;
  const open = data.invoices
    .filter((i) => i.openBalance > 0)
    .sort((a, b) => (a.due || "9999").localeCompare(b.due || "9999"));
  const next = open[0],
    due = next?.due;
  const today = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Boise",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
  const requests = data.entries.filter(
    (e) => e.kind === "change" && !e.decision,
  );
  const updates = data.entries
    .filter((e) => e.kind === "progress" || e.kind === "milestone")
    .sort((a, b) =>
      (a.event_on ?? a.posted).localeCompare(b.event_on ?? b.posted),
    );
  const upcoming = updates.find((e) => e.event_on && e.event_on >= today);
  const messages = data.entries.filter((e) => e.kind === "message");
  const records =
    tab === "billing" ? await allocations(data.customer, data.invoices) : [];
  const invoice = (key: string) =>
    resourceUrl("invoice", id, previewContact) +
    "&invoice=" +
    encodeURIComponent(key);
  const notice =
    params.notice && Object.hasOwn(notices, params.notice)
      ? notices[params.notice]
      : null;
  const billing =
    "mailto:accounting@p5homeco.com?subject=" +
    encodeURIComponent(p.p5Id + " billing question");
  const synced = data.synced
    ? new Date(data.synced).toLocaleString("en-US", {
        dateStyle: "medium",
        timeStyle: "short",
        timeZone: "America/Boise",
      }) + " MT"
    : null;
  const nav = (
    <nav aria-label="Project">
      {sections.map(([key, name, path]) => (
        <Link
          prefetch={false}
          key={key}
          aria-current={tab === key ? "page" : undefined}
          href={url(key)}
        >
          <svg
            viewBox="0 0 24 24"
            width="22"
            height="22"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.7"
            strokeLinejoin="round"
            strokeLinecap="round"
            aria-hidden="true"
          >
            <path d={path} />
          </svg>
          {name}
        </Link>
      ))}
    </nav>
  );
  return (
    <div className="pj">
      {preview && (
        <aside className="pj-preview" aria-label="Administrator controls">
          <div>
            <span><strong>Read-only preview</strong>{scope.name}</span>
            <Link href={projectAdmin(id)} prefetch={false}>View as admin</Link>
          </div>
        </aside>
      )}
      <header>
        <div>
          <Link href={url("home")} prefetch={false}>
            <img
              alt="P5 Home Co"
              width="151"
              height="30"
              src="/brands/p5-home-co-lockup-light.svg"
            />
          </Link>
          {nav}
          <div className="pj-direct">
            <a aria-label="Call P5" href={PUBLIC_PHONE_TEL}>
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <path d="M5 3h3l2 5-2 2c1 2 4 5 6 6l2-2 5 2v3q0 2-2 2C11 21 3 13 3 5q0-2 2-2Z" />
              </svg>
            </a>
            <a
              aria-label="Email P5"
              href={
                "mailto:" +
                PUBLIC_EMAIL +
                "?subject=" +
                encodeURIComponent(p.p5Id + " project question")
              }
            >
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <rect x="2" y="4" width="20" height="16" rx="2" />
                <path d="m3 6 9 7 9-7" />
              </svg>
            </a>
          </div>
          {preview ? (
            <Link href={portalAdmin} prefetch={false}>All projects</Link>
          ) : (
            <form action={portalSignOut}>
              <button>Sign out</button>
            </form>
          )}
        </div>
      </header>
      <main>
        {scope.projects.length > 1 ? (
          <details className="pj-switch">
            <summary>Switch project · {scope.projects.length}</summary>
            {scope.projects.map((o) => (
              <Link
                key={o.id}
                prefetch={false}
                aria-current={o.id === String(id) ? "true" : undefined}
                href={url("home", o.id, o.contact)}
              >
                {o.name}
              </Link>
            ))}
          </details>
        ) : null}
        <div className="pj-eyebrow">
          {p.p5Id} ·{" "}
          {data.division === "P5 Corporate / Shared"
            ? "P5 Home Co"
            : data.division}
        </div>
        <h1>
          {tab === "home" ? p.name : sections.find((s) => s[0] === tab)![1]}
        </h1>
        {tab === "home" ? (
          <p className="pj-status">{p.status}</p>
        ) : (
          <p className="pj-sub">{p.name}</p>
        )}
        {notice && (
          <div role="status" className="pj-notice">
            {notice} {tab === "billing" && <a href={billing}>Email billing</a>}
          </div>
        )}
        <div className="pj-grid">
          {(tab === "home" || tab === "billing") && (
            <section className="pj-hero">
              <div className="pj-eyebrow">Open invoice balance</div>
              <strong>
                {data.billingReady ? money(p.outstandingBalance) : "Pending"}
              </strong>
              <p>
                {!data.billingReady
                  ? "No confirmed invoice balance yet."
                  : !next
                    ? "All issued invoices are paid."
                    : (open.length > 1 ? money(next.openBalance) + " · " : "") +
                      "Invoice " +
                      next.number +
                      (due
                        ? (due < today ? " was due " : " due ") +
                          displayDate(due)
                        : " · Due date pending")}
              </p>
              {!data.fresh && data.billingReady && (
                <p>Last known balance. Updates are delayed.</p>
              )}
              <div className="pj-buttons">
                {next && (preview && next.online ? (
                  <button className="pj-primary" disabled>
                    View &amp; pay{open.length > 1 ? " #" + next.number : ""}
                  </button>
                ) : (
                  <a
                    className="pj-primary"
                    href={invoice(next.ref) + (next.online ? "" : "&pdf=1")}
                  >
                    {next.online ? "View & pay" : "Invoice PDF"}
                    {open.length > 1 ? " #" + next.number : ""}
                  </a>
                ))}
                {tab === "home" ? (
                  <Link href={url("billing")} prefetch={false}>
                    Billing details
                  </Link>
                ) : (
                  <a href={billing}>Email billing</a>
                )}
              </div>
            </section>
          )}
          {tab === "home" && (
            <>
              <section>
                <h2>Up next</h2>
                {requests.length > 0 && (
                  <Link
                    className="pj-link"
                    prefetch={false}
                    href={url("progress")}
                  >
                    {requests.length === 1
                      ? "Review a proposed change"
                      : "Review " + requests.length + " proposed changes"}{" "}
                    →
                  </Link>
                )}
                {upcoming ? (
                  <>
                    <div className="pj-eyebrow">
                      {displayDate(upcoming.event_on)}
                    </div>
                    <p>{upcoming.body}</p>
                  </>
                ) : !requests.length ? (
                  <p>
                    {updates.at(-1)?.body ??
                      "Your team will post the next project update here."}
                  </p>
                ) : null}
                <Link
                  className="pj-link"
                  href={url("progress")}
                  prefetch={false}
                >
                  View progress →
                </Link>
              </section>
              <section>
                <h2>Your P5 team</h2>
                <Contacts refId={p.p5Id} />
                <Link
                  className="pj-link"
                  prefetch={false}
                  href={url("messages")}
                >
                  {messages[0] && !messages[0].client
                    ? "Read the latest reply"
                    : "Message your team"}{" "}
                  →
                </Link>
              </section>
              <section>
                <h2>Project files</h2>
                <p>Find your photos and shared documents in one place.</p>
                <Link className="pj-link" prefetch={false} href={url("files")}>
                  Open files →
                </Link>
              </section>
            </>
          )}
          {tab === "billing" && (
            <>
              <section>
                <h2>Contract</h2>
                {data.verified ? (
                  <>
                    {[
                      ["Original contract", p.contractAmount],
                      ["Approved changes", p.approvedChangeOrders],
                      ["Revised contract", p.revisedContract],
                      ...(data.billingReady
                        ? [
                            [
                              "Not yet invoiced",
                              p.revisedContract - p.invoicedToDate,
                            ],
                          ]
                        : []),
                    ].map(([label, value]) => (
                      <div key={label} className="pj-line">
                        <span>{label}</span>
                        <strong>{money(Number(value))}</strong>
                      </div>
                    ))}
                  </>
                ) : (
                  <p>
                    Contract total pending confirmation by P5. Your invoice
                    balance is separate.
                  </p>
                )}
                {data.billingReady && (
                  <>
                    <div className="pj-line">
                      Invoiced to date<strong>{money(p.invoicedToDate)}</strong>
                    </div>
                    <div className="pj-line">
                      Payments and credits<strong>{money(p.paidToDate)}</strong>
                    </div>
                  </>
                )}
                <p className="pj-small">
                  Open balance covers issued invoices only.{" "}
                  {synced
                    ? "QuickBooks updated " + synced + "."
                    : "Waiting for QuickBooks."}
                </p>
              </section>
              <section>
                <h2>Invoices</h2>
                {!data.billingReady && <p>Invoice details are pending.</p>}
                {[
                  ...open,
                  ...data.invoices.filter((i) => i.openBalance === 0),
                ].map((i) => (
                  <article key={i.ref}>
                    <div className="pj-line">
                      <b>#{i.number}</b>
                      <span>{i.status}</span>
                    </div>
                    <p>
                      Issued {displayDate(i.date)} · {money(i.amount)}
                    </p>
                    {i.openBalance > 0 && (
                      <p>
                        {money(i.openBalance)} open ·{" "}
                        {i.due
                          ? "Due " + displayDate(i.due)
                          : "Due date pending"}
                      </p>
                    )}
                    <div className="pj-buttons">
                      {i.openBalance > 0 && i.online && (preview ? (
                        <button className="pj-link" disabled>View &amp; pay</button>
                      ) : (
                        <a className="pj-link" href={invoice(i.ref)}>
                          View &amp; pay
                        </a>
                      ))}
                      {i.openBalance > 0 && !i.online && (
                        <a
                          className="pj-link"
                          href={
                            "mailto:accounting@p5homeco.com?subject=" +
                            encodeURIComponent(
                              p.p5Id +
                                " payment options for invoice " +
                                i.number,
                            )
                          }
                        >
                          Ask about payment
                        </a>
                      )}
                      <a className="pj-link" href={invoice(i.ref) + "&pdf=1"}>
                        Download PDF
                      </a>
                    </div>
                  </article>
                ))}
                <p className="pj-small">
                  When available, online payments open in QuickBooks. Otherwise,
                  use the payment instructions on your invoice or contact
                  billing.
                </p>
              </section>
              <section>
                <h2>Payment history</h2>
                {records.length ? (
                  <>
                    {records.map((r, i) => (
                      <div key={i} className="pj-line">
                        <a
                          className="pj-link"
                          href={
                            resourceUrl("record", id, previewContact) +
                            "&key=" +
                            r.key
                          }
                        >
                          {displayDate(r.date)} · #{r.number} · PDF ↓
                        </a>
                        <strong>{money(r.amount)}</strong>
                      </div>
                    ))}
                    <p className="pj-small">
                      Download a payment record by selecting its date. Credits
                      and unmatched payments may appear only in totals.
                    </p>
                  </>
                ) : (
                  <p>No individual payment records are available yet.</p>
                )}
                <a className="pj-link" href={billing}>
                  Request a receipt
                </a>
                {data.dates.length > 0 && (
                  <p>
                    Planned invoice dates ·{" "}
                    {data.dates.map((d) => displayDate(d.date)).join(", ")}
                  </p>
                )}
              </section>
            </>
          )}
          {tab === "progress" && (
            <>
              {data.entries
                .filter((e) => e.kind === "change")
                .map((e) => (
                  <section key={e.id}>
                    <div className="pj-eyebrow">Proposed change</div>
                    <h2>{money(Number(e.price))}</h2>
                    <p>{e.body}</p>
                    {e.decision ? (
                      <p>
                        {e.decision === "approved"
                          ? "Approved by client"
                          : "Revision requested"}{" "}
                        · {displayDate(e.decided)}
                      </p>
                    ) : (
                      <ReplyForm preview={preview}>
                        <input type="hidden" name="project" value={id} />
                        <input type="hidden" name="entry" value={e.id} />
                        <input
                          type="hidden"
                          name="order"
                          value={e.change_id!}
                        />
                        <details>
                          <summary>Review options</summary>
                          <p>
                            This records your decision for P5 review. Signed
                            terms and billing stay separate.
                          </p>
                          <div className="pj-buttons">
                            <button
                              className="pj-primary"
                              name="decision"
                              disabled={preview}
                              value="approved"
                            >
                              Approve change
                            </button>
                            <button
                              className="pj-link"
                              name="decision"
                              disabled={preview}
                              value="revision"
                            >
                              Request revision
                            </button>
                          </div>
                        </details>
                      </ReplyForm>
                    )}
                  </section>
                ))}
              <section>
                <h2>Project timeline</h2>
                <p>{p.status}</p>
                {updates.length ? (
                  updates.map((e) => (
                    <article key={e.id}>
                      <div className="pj-eyebrow">
                        {e.kind === "milestone" ? "Scheduled" : "Update"} ·{" "}
                        {displayDate(e.event_on || e.posted)}
                      </div>
                      <p>{e.body}</p>
                    </article>
                  ))
                ) : (
                  <p>Your team hasn’t posted a schedule yet.</p>
                )}
              </section>
              {data.cabinet_cipher && (
                <Selections info={await cabinet(p.p5Id, data.cabinet_cipher)} />
              )}
              <section>
                <h2>Progress photos</h2>
                <Files id={id} previewContact={previewContact} photos />
              </section>
            </>
          )}
          {tab === "files" && (
            <>
              <section>
                <h2>Photos</h2>
                <Files id={id} previewContact={previewContact} photos />
              </section>
              <section>
                <h2>Documents</h2>
                <Files id={id} previewContact={previewContact} photos={false} />
              </section>
            </>
          )}
          {tab === "messages" && (
            <>
              <section>
                <h2>Project conversation</h2>
                <ReplyForm preview={preview}>
                  <input type="hidden" name="project" value={id} />
                  {!preview && <input type="hidden" name="key" value={randomUUID()} />}
                  <label>
                    Message to P5
                    <textarea
                      name="message"
                      disabled={preview}
                      maxLength={4000}
                      required
                      rows={3}
                    />
                  </label>
                  <p className="pj-small">
                    Shared with P5 and everyone invited to this project. For
                    urgent help, call us.
                  </p>
                  <button className="pj-primary" disabled={preview}>Send message</button>
                </ReplyForm>
                {messages.map((e) => (
                  <article key={e.id}>
                    <div className="pj-eyebrow">
                      {e.client ? "Client" : "P5 team"} ·{" "}
                      {displayDate(e.posted)}
                    </div>
                    <p>{e.body}</p>
                  </article>
                ))}
              </section>
              <section>
                <h2>Contact P5</h2>
                <Contacts refId={p.p5Id} />
                <a className="pj-link" href={PUBLIC_PHONE_TEL}>
                  {PUBLIC_PHONE_DISPLAY}
                </a>
                <br />
                <a className="pj-link" href={"mailto:" + PUBLIC_EMAIL}>
                  {PUBLIC_EMAIL}
                </a>
                <br />
                <a className="pj-link" href={billing}>
                  Email accounting
                </a>
                <article>
                  <h3>{preview ? "Previewing as" : "Signed in as"}</h3>
                  <p>
                    {scope.name}
                    <br />
                    {scope.email}
                  </p>
                  <a
                    className="pj-link"
                    href={
                      "mailto:" +
                      PUBLIC_EMAIL +
                      "?subject=Update%20my%20contact%20details"
                    }
                  >
                    Request a contact update
                  </a>
                </article>
              </section>
            </>
          )}
        </div>
      </main>
    </div>
  );
}
