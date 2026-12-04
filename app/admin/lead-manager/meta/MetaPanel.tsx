"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition, type FormEvent } from "react";
import { BRANDS } from "../../../lib/leads/types.ts";
import {
  assignMetaMapping,
  refreshMetaPages,
  selfTestMetaHandshake,
  subscribeAllMetaPages,
  reprocessMetaReceipt,
  type MetaActionResult,
} from "./actions.ts";
import type { MetaPage } from "../../../lib/integrations/meta-admin.ts";
import type { metaAdminSnapshot } from "../../../lib/integrations/meta-admin.ts";

export type MetaSnapshot = Awaited<ReturnType<typeof metaAdminSnapshot>>;

const SECRET_LABELS: Record<string, string> = {
  META_LEADGEN_VERIFY_TOKEN: "Webhook verification token",
  META_APP_SECRET: "Meta app secret",
  META_PAGE_ACCESS_TOKEN: "System-user access token",
  META_PAGE_TOKENS: "Per-Page overrides (optional)",
  HUBSPOT_TOKEN: "HubSpot private-app token",
  SMTP_USER: "SMTP username",
  SMTP_PASSWORD: "SMTP password",
};

function Pill({ good, children }: { good: boolean; children: React.ReactNode }) {
  return <span className={`app-badge ${good ? "app-badge-good" : "app-badge-bad"}`}>{children}</span>;
}

function dateTime(value: string | null) {
  if (!value) return "None";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : new Intl.DateTimeFormat("en-US", {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(date);
}

type Tab = "setup" | "routing" | "pages" | "receipts";
const TABS: [Tab, string][] = [["setup", "Setup"], ["routing", "Routing"], ["pages", "Pages"], ["receipts", "Receipts"]];
type Sheet = { title: string; body: string; yes: string; run: () => void };

/**
 * Meta lead intake as an app screen: four tabs, one job each (owner, 4
 * December 2026). Every action of the long page it replaces is still here and
 * calls the same server action; a change that reaches Meta or HubSpot asks
 * first in a bottom sheet.
 */
export default function MetaPanel({ snapshot }: { snapshot: MetaSnapshot | null }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [pages, setPages] = useState<MetaPage[] | null>(null);
  const [notice, setNotice] = useState<{ ok: boolean; message: string } | null>(null);
  const [lastAction, setLastAction] = useState("");
  const [tab, setTab] = useState<Tab>("setup");
  const [sheet, setSheet] = useState<Sheet | null>(null);

  function runAction(label: string, action: () => Promise<MetaActionResult>) {
    setLastAction(label);
    setNotice(null);
    startTransition(async () => {
      try {
        const result = await action();
        if (result.pages) setPages(result.pages);
        const partialDiscovery = label === "Refresh Pages" && result.pages?.some((page) => page.error);
        setNotice({
          ok: result.ok && !partialDiscovery,
          message: partialDiscovery
            ? "Page discovery completed with individual Page errors. Review each Page before treating intake as ready."
            : result.message,
        });
      } catch {
        setNotice({ ok: false, message: `${label} could not complete. Check administrator access and integration configuration.` });
      }
    });
  }

  function saveMapping(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setLastAction("Save mapping");
    setNotice(null);
    startTransition(async () => {
      try {
        const result = await assignMetaMapping(form);
        setNotice({ ok: result.ok, message: result.message });
        if (result.ok) router.refresh();
      } catch {
        setNotice({ ok: false, message: "Mapping was not saved. Check administrator access and database availability." });
      }
    });
  }

  const mappings = snapshot?.mappings;
  const receipts = snapshot?.receipts ?? [];
  const readiness = snapshot?.readiness;
  const mappingRows = [
    ...Object.entries(mappings?.pages ?? {}).map(([id, brand]) => ({ kind: "pages" as const, id, brand, formName: "", service: "" })),
    ...Object.entries(mappings?.forms ?? {}).map(([id, form]) => ({ kind: "forms" as const, id, brand: form.brand, formName: form.formName, service: form.service })),
  ];
  const ready = Boolean(readiness?.appId && Object.entries(readiness.secrets).filter(([key]) => key !== "META_PAGE_TOKENS").every(([, present]) => present));
  const rejected = receipts.filter((receipt) => receipt.state === "rejected").length;

  return (
    <div className="app-stack app-screen" data-keep>
      <div className="app-tabs" role="tablist" aria-label="Meta intake">
        {TABS.map(([id, label]) => (
          <button key={id} type="button" role="tab" id={`meta-tab-${id}`} aria-selected={tab === id} aria-controls="meta-tab-panel" className="app-tab" onClick={() => setTab(id)}>
            {label}{id === "receipts" && rejected > 0 ? <span className="app-tab-count">{rejected}</span> : null}
          </button>
        ))}
      </div>
      {notice && <p className={`app-banner ${notice.ok ? "app-banner-good" : "app-banner-bad"}`} role="status">{notice.message}</p>}
      {pending && <p className="app-muted" aria-live="polite">Working: {lastAction}</p>}

      <div className="app-stack" role="tabpanel" id="meta-tab-panel" aria-labelledby={`meta-tab-${tab}`}>
        {tab === "setup" && (
          <section className="app-card" aria-labelledby="meta-ready-heading">
            <div className="app-row"><h2 id="meta-ready-heading">Is intake set up?</h2><Pill good={ready}>{ready ? "Keys present" : "Setup needed"}</Pill></div>
            {!snapshot || !readiness ? (
              <p className="app-banner app-banner-bad" role="status">Meta intake status is unavailable. The settings or receipt store could not be read. Check that the database is available.</p>
            ) : (
              <>
                <p className="app-hero">{ready ? "Yes" : "Not yet"}</p>
                <p className="app-muted">{ready ? "Every required key is present. Their values are never shown and have not been tested against Meta." : "A required key is missing, so live leads from Meta are blocked."}</p>
                <ul className="app-list">
                  {Object.entries(readiness.secrets).map(([key, present]) => (
                    <li key={key}><div className="app-row"><span>{SECRET_LABELS[key] ?? key}</span>{key === "META_PAGE_TOKENS" && !present ? <span className="app-badge app-badge-wait">Not used</span> : <Pill good={present}>{present ? "Present" : "Missing"}</Pill>}</div></li>
                  ))}
                  <li><div className="app-row"><span>Meta app ID</span><b>{readiness.appId ?? "Not set"}</b></div></li>
                  <li><div className="app-row"><span>Email settings (no message sent)</span><Pill good={readiness.smtpEnabled}>{readiness.smtpEnabled ? "Configured" : "Not configured"}</Pill></div></li>
                </ul>
                <details className="app-details"><summary>How this is checked</summary><div className="app-details-body">
                  <p>Page discovery runs only when you choose Refresh Pages on the Pages tab; this screen does not contact Meta by itself.</p>
                  <p>The startup and nightly intake jobs run in production only. A missing key blocks intake.</p>
                  <p>The email status reflects settings only, not a delivery test.</p>
                </div></details>
              </>
            )}
          </section>
        )}

        {tab === "routing" && (
          <section className="app-card" aria-labelledby="mapping-heading">
            <h2 id="mapping-heading">Which brand gets each lead</h2>
            <p className="app-muted">Tap a Page or form to change its brand. New leads use it from then on.</p>
            {mappingRows.length === 0 && <p className="app-muted">No routing could be loaded.</p>}
            {mappingRows.map((row) => (
              <details className="app-details app-open-row" key={`${row.kind}-${row.id}`}>
                <summary><span><b>{row.kind === "pages" ? "Page" : row.formName || "Lead form"}</b><small>{row.brand} · {row.id}</small></span></summary>
                <form className="app-details-body" onSubmit={saveMapping}>
                  <input type="hidden" name="kind" value={row.kind} />
                  <input type="hidden" name="id" value={row.id} />
                  <label className="app-label">Brand
                    <select className="app-input" name="brand" defaultValue={row.brand} disabled={pending}>
                      {BRANDS.map((brand) => <option key={brand} value={brand}>{brand}</option>)}
                    </select>
                  </label>
                  {row.kind === "forms" && (
                    <>
                      <label className="app-label">Form name<input className="app-input" name="formName" defaultValue={row.formName} maxLength={300} disabled={pending} /></label>
                      <label className="app-label">Service<input className="app-input" name="service" defaultValue={row.service} maxLength={100} disabled={pending} /></label>
                    </>
                  )}
                  <div className="app-btns"><button className="app-btn app-btn-primary" type="submit" disabled={pending}>{pending && lastAction === "Save mapping" ? "Saving" : "Save routing"}</button></div>
                </form>
              </details>
            ))}
            <details className="app-details">
              <summary>Add a Page or form</summary>
              <form className="app-details-body" onSubmit={saveMapping}>
                <label className="app-label">Type
                  <select className="app-input" name="kind" defaultValue="pages" disabled={pending}><option value="pages">Page</option><option value="forms">Lead form</option></select>
                </label>
                <label className="app-label">Meta ID<input className="app-input" name="id" inputMode="numeric" pattern="[0-9]{1,40}" required disabled={pending} /></label>
                <label className="app-label">Brand
                  <select className="app-input" name="brand" defaultValue={BRANDS[0]} disabled={pending}>{BRANDS.map((brand) => <option key={brand} value={brand}>{brand}</option>)}</select>
                </label>
                <label className="app-label">Form name (forms only)<input className="app-input" name="formName" maxLength={300} disabled={pending} /></label>
                <label className="app-label">Service (forms only)<input className="app-input" name="service" maxLength={100} disabled={pending} /></label>
                <div className="app-btns"><button className="app-btn app-btn-primary" type="submit" disabled={pending}>Add routing</button></div>
              </form>
            </details>
          </section>
        )}

        {tab === "pages" && (
          <>
            <section className="app-card" aria-labelledby="pages-heading">
              <h2 id="pages-heading">Meta Pages and lead forms</h2>
              <p className="app-muted">Look up the Pages this account can reach, then check each one is sending its leads here.</p>
              <div className="app-btns">
                <button className="app-btn app-btn-primary" type="button" disabled={pending} onClick={() => runAction("Refresh Pages", refreshMetaPages)}>{pending && lastAction === "Refresh Pages" ? "Refreshing" : "Refresh Pages"}</button>
                <button className="app-btn app-btn-quiet" type="button" disabled={pending}
                  onClick={() => setSheet({ title: "Subscribe every Page?", body: "Every discovered Page will be subscribed to lead updates. This changes the Page subscriptions in Meta.", yes: "Subscribe all Pages", run: () => runAction("Subscribe all pages", subscribeAllMetaPages) })}>
                  {pending && lastAction === "Subscribe all pages" ? "Checking subscriptions" : "Subscribe all Pages"}
                </button>
                <button className="app-btn app-btn-quiet" type="button" disabled={pending} onClick={() => runAction("Run self-test", selfTestMetaHandshake)}>{pending && lastAction === "Run self-test" ? "Testing" : "Run self-test"}</button>
              </div>
              <details className="app-details"><summary>What these do</summary><div className="app-details-body">
                <p>Subscribing changes Meta. Read the result for each Page; a partial result is never reported as success.</p>
                <p>The self-test checks this site answers Meta&rsquo;s webhook challenge and nothing else.</p>
              </div></details>
            </section>
            {pages === null ? <p className="app-card app-muted">Nothing looked up yet. Tap Refresh Pages.</p>
              : pages.length === 0 ? <p className="app-card app-muted">Meta returned no Pages. Check Page access and the keys on the Setup tab.</p>
              : pages.map((page) => (
                <section className="app-card" key={page.id}>
                  <div className="app-row"><h2>{page.name}</h2><Pill good={page.subscribed === true}>{page.subscribed === null ? "Unknown" : page.subscribed ? "Sending leads" : "Not subscribed"}</Pill></div>
                  <p className="app-muted">Page {page.id} · App {page.appId} {page.appPresent === null ? "unknown" : page.appPresent ? "present" : "not listed"} · Brand {mappings?.pages[page.id] ?? "not assigned"}</p>
                  {page.error && <p className="app-banner app-banner-bad">{page.error}</p>}
                  {page.forms.length === 0 ? <p className="app-muted">No forms returned for this Page.</p> : page.forms.map((form) => (
                    <details className="app-details app-open-row" key={form.id}>
                      <summary><span><b>{form.name}</b><small>{form.brand} · {form.status} · set by {form.resolvedBy}</small></span></summary>
                      <div className="app-details-body">
                        <form onSubmit={saveMapping}>
                          <input type="hidden" name="kind" value="forms" />
                          <input type="hidden" name="id" value={form.id} />
                          <input type="hidden" name="formName" value={form.name} />
                          <label className="app-label">Brand
                            <select className="app-input" name="brand" defaultValue={form.brand} disabled={pending}>{BRANDS.map((brand) => <option key={brand} value={brand}>{brand}</option>)}</select>
                          </label>
                          <label className="app-label">Service<input className="app-input" name="service" defaultValue={mappings?.forms[form.id]?.service ?? ""} maxLength={100} disabled={pending} /></label>
                          <div className="app-btns"><button className="app-btn app-btn-primary" type="submit" disabled={pending}>Save this form</button></div>
                        </form>
                        <p className="app-muted">Form {form.id}</p>
                        <details className="app-details"><summary>Questions ({form.questions.length})</summary>
                          {form.questions.length ? (
                            <ul className="app-list">{form.questions.map((question, index) => (
                              <li key={`${question.key ?? question.label ?? "question"}-${index}`}><b>{question.label ?? question.key ?? "Unnamed question"}</b><small>{[question.key, question.type].filter(Boolean).join(" · ") || "No field details"}</small></li>
                            ))}</ul>
                          ) : <div className="app-details-body"><p>No questions returned.</p></div>}
                        </details>
                      </div>
                    </details>
                  ))}
                </section>
              ))}
          </>
        )}

        {tab === "receipts" && (
          <section className="app-card" aria-labelledby="receipts-heading">
            <div className="app-row"><h2 id="receipts-heading">Leads Meta sent</h2><span className="app-muted">Last {receipts.length}</span></div>
            {!snapshot ? <p className="app-muted">Receipts are unavailable.</p> : receipts.length === 0 ? <p className="app-muted">None yet. A lead Meta sends appears here.</p> : (
              receipts.map((receipt) => (
                <details className="app-details app-open-row" key={`${receipt.leadgen_id}-${receipt.received_at}`}>
                  <summary><span><b>{dateTime(receipt.received_at)}</b><small>{receipt.sync_status ?? "No sync yet"} · {receipt.leadgen_id}</small></span><Pill good={receipt.state !== "rejected"}>{receipt.state}</Pill></summary>
                  <div className="app-details-body">
                    {receipt.last_error && <p className="app-banner app-banner-bad">{receipt.last_error}</p>}
                    <dl className="app-facts">
                      {([["Page", receipt.page_id], ["Form", receipt.form_id], ["HubSpot contact", receipt.hubspot_contact_id], ["HubSpot deal", receipt.hubspot_deal_id], ["Tries", String(receipt.attempts)],
                        ["Held until", dateTime(receipt.lease_until)], ["Next try", dateTime(receipt.retry_at)], ["Updated", dateTime(receipt.updated_at)]] as const).map(([label, value]) => (
                        <div key={label}><dt>{label}</dt><dd>{value ?? "None"}</dd></div>
                      ))}
                    </dl>
                    {receipt.state === "rejected" && (
                      <div className="app-btns"><button className="app-btn app-btn-quiet" type="button" disabled={pending}
                        onClick={() => setSheet({ title: "Try this lead again?", body: "It may create a HubSpot contact, deal and note, and send the new lead email to the team.", yes: "Try again", run: () => runAction("Reprocess", async () => {
                          const result = await reprocessMetaReceipt(receipt.leadgen_id);
                          router.refresh();
                          return result;
                        }) })}>Try this lead again</button></div>
                    )}
                  </div>
                </details>
              ))
            )}
          </section>
        )}
      </div>

      {sheet && (
        <div className="app-sheet-back" onClick={(event) => { if (event.target === event.currentTarget) setSheet(null); }}>
          <div className="app-sheet" role="dialog" aria-modal="true" aria-labelledby="meta-sheet-title">
            <h2 id="meta-sheet-title">{sheet.title}</h2>
            <p>{sheet.body}</p>
            <div className="app-btns">
              <button type="button" className="app-btn app-btn-primary" onClick={() => { const run = sheet.run; setSheet(null); run(); }}>{sheet.yes}</button>
              <button type="button" className="app-btn app-btn-quiet" onClick={() => setSheet(null)}>Cancel</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
