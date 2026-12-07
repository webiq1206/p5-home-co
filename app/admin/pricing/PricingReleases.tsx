"use client";
/**
 * Pricing, as one flow on a phone (owner, 29 November 2026): choose the cost
 * book, read what would change, tap Publish, confirm. No version name, reason
 * or verification box has to be filled in: the server names the version for
 * the day and writes the audit note from the preview. Restoring an earlier version is one
 * tap and a confirmation. A banner always says, in words, what is live.
 * The confirm sheet shows the version name, the reason and what was checked
 * already filled in, and each can be edited (owner, 29 November 2026).
 */
import { useCallback, useEffect, useRef, useState } from "react";

type Listing = {
  active: { version: string; digest: string; generation: number; activatedAt: string; action: string; reason: string } | null;
  releases: { version: string; digest: string; stagedAt: string; sourceRevision: string; approved: boolean; lines: number }[];
  history: { generation: number; version: string; action: string; previousVersion: string | null; reason: string; verificationReference: string; activatedAt: string; by: string | null }[];
  pricing: { version: string; digest: string; source: string };
  liveWorkbook: boolean;
  health: Health | null;
};
type SiteHealth = {
  id: string; brand: string; url: string; estimators: string[]; status: "green" | "yellow" | "red"; reasons: string[];
  version: string | null; digest: string | null; source: string | null; probeCases: number | null;
  build: { sha: string | null; builtAt: string | null }; differences: { id: string; code: string; expected: number | null; actual: number | null }[]; checkedAt: string;
};
type Health = { status: "green" | "yellow" | "red"; kind: string; checkedAt: string; expected: { version: string; digest: string }; sites: SiteHealth[] };
const HEALTH_BADGE = { green: ["app-badge-good", "Matches"], yellow: ["app-badge-wait", "Check"], red: ["app-badge-bad", "Problem"] } as const;
const money = (n: number | null) => n === null ? "no price" : `$${n.toLocaleString("en-US")}`;
type RateChange = { code: string; item: string; unit: string; before: number[]; after: number[]; premiumBefore: number; premiumAfter: number };
type Preview = {
  ok: boolean; revision: string; digest?: string; unchanged?: boolean; issues?: string[]; error?: string;
  suggested?: { version: string; versionFixed: boolean; reason: string; verification: string };
  diff?: { lines: number; rateChangeCount: number; rateChanges: RateChange[]; ruleChanges: { rule: string; before: string; after: string }[]; wordingChangeCount?: number; wordingChanges?: { code: string; before: string; after: string }[] };
};
type Sheet = { kind: "release" } | { kind: "publish" | "rollback"; version: string; digest: string };

const TIERS = ["Essential", "Signature", "Premium", "Luxury"];
const when = (iso: string) => new Date(iso).toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short" });
const amount = (n: number, unit: string) => unit.startsWith("%") ? `${Math.round(n * 10000) / 100}%` : `$${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? "" : "s"}`;

function rateRows(change: RateChange) {
  const rows = TIERS.flatMap((tier, i) => change.before[i] === change.after[i] ? [] : [{ label: tier, before: amount(change.before[i], change.unit), after: amount(change.after[i], change.unit) }]);
  if (change.premiumBefore !== change.premiumAfter) rows.push({ label: "Remodel adjustment", before: `${Math.round(change.premiumBefore * 100)}%`, after: `${Math.round(change.premiumAfter * 100)}%` });
  return rows;
}

export default function PricingReleases() {
  const [listing, setListing] = useState<Listing | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [done, setDone] = useState("");
  const [sheet, setSheet] = useState<Sheet | null>(null);
  const [fields, setFields] = useState({ version: "", reason: "", check: "" });
  const top = useRef<HTMLDivElement>(null);

  const load = useCallback(async () => {
    const response = await fetch("/api/admin/pricing-release", { cache: "no-store" });
    const body = await response.json();
    if (!response.ok) throw new Error(body.error || "Pricing could not be loaded.");
    setListing(body);
  }, []);
  useEffect(() => {
    let live = true;
    fetch("/api/admin/pricing-release", { cache: "no-store" })
      .then(async response => ({ ok: response.ok, body: await response.json() }))
      .then(({ ok, body }) => { if (!live) return; if (ok) setListing(body); else setError(body.error || "Pricing could not be loaded."); })
      .catch(problem => { if (live) setError(problem.message); });
    return () => { live = false; };
  }, []);
  useEffect(() => {
    if (!sheet) return;
    const close = (event: KeyboardEvent) => { if (event.key === "Escape") setSheet(null); };
    window.addEventListener("keydown", close);
    return () => window.removeEventListener("keydown", close);
  }, [sheet]);

  async function send(fields: Record<string, string>, workbook: File | null) {
    let init: RequestInit;
    if (workbook) {
      const form = new FormData();
      for (const [key, value] of Object.entries(fields)) form.set(key, value);
      form.set("workbook", workbook);
      init = { method: "POST", body: form };
    } else {
      init = { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(fields) };
    }
    const response = await fetch("/api/admin/pricing-release", init);
    return { status: response.status, body: await response.json().catch(() => ({ error: "The server did not answer. Try again." })) };
  }

  async function run(label: string, work: () => Promise<void>) {
    setBusy(label); setError(""); setDone("");
    try { await work(); } catch (problem) { setError((problem as Error).message); top.current?.scrollIntoView({ block: "start" }); } finally { setBusy(""); }
  }

  const readWorkbook = (workbook: File | null) => run("preview", async () => {
    setPreview(null);
    const { body } = await send({ action: "preview" }, workbook);
    if (body.error && !body.issues) throw new Error(body.error);
    setPreview(body);
  });

  const chooseFile = (chosen: File | null) => {
    setFile(chosen); setPreview(null);
    if (chosen) void readWorkbook(chosen);
  };

  // The sheet opens already filled in; every field can be changed, none has to be.
  const open = (next: Sheet) => {
    setFields(next.kind === "release"
      ? { version: preview?.suggested?.version ?? "", reason: preview?.suggested?.reason ?? "", check: preview?.suggested?.verification ?? "" }
      : { version: next.version, reason: next.kind === "publish" ? "Published from the P5 Cost Book." : "Earlier approved release restored by an administrator.", check: "Confirmed on the pricing screen." });
    setSheet(next);
  };

  const confirm = () => {
    const current = sheet;
    if (!current || !listing) return;
    const generation = String(listing.active?.generation ?? 0);
    return run(current.kind, async () => {
      const { status, body } = current.kind === "release"
        ? await send({ action: "release", expectedDigest: preview?.digest || "", expectedGeneration: generation, version: fields.version, reason: fields.reason, verificationReference: fields.check }, file)
        : await send({ action: current.kind, version: current.version, expectedDigest: current.digest, expectedGeneration: generation, reason: fields.reason, verificationReference: fields.check }, null);
      setSheet(null);
      if (status !== 200) {
        if (body.digest || body.issues) setPreview(body);
        await load().catch(() => undefined);
        throw new Error(body.error || "Nothing was published. Try again.");
      }
      setDone(`${body.version} is live. All five sites price new estimates from it.`);
      setPreview(null); setFile(null);
      await load();
      top.current?.scrollIntoView({ block: "start" });
    });
  };

  if (!listing) return <p role="status" className="app-card">{error || "Loading pricing."}</p>;

  const active = listing.active;
  const behind = Boolean(active && listing.pricing.digest !== active.digest);
  const waiting = listing.releases.filter(release => !release.approved);
  const earlier = listing.releases.filter(release => release.approved && release.version !== active?.version);
  const diff = preview?.ok ? preview.diff : undefined;
  const wording = diff?.wordingChangeCount ?? 0;
  const working = busy === "release" || busy === "publish" || busy === "rollback";

  return (
    <div className="app-stack" ref={top}>
      {done && <p role="status" className="app-banner app-banner-good">{done}</p>}
      {error && <p role="alert" className="app-banner app-banner-bad">{error}</p>}

      <section className="app-card" aria-labelledby="pr-live">
        <div className="app-row">
          <h2 id="pr-live">Live pricing</h2>
          <span className={`app-badge ${behind ? "app-badge-bad" : "app-badge-good"}`}>{behind ? "Needs attention" : "Live"}</span>
        </div>
        <p className="app-big">{active ? active.version : listing.pricing.version}</p>
        {active
          ? <p className="app-muted">{active.action === "rollback" ? "Restored" : "Published"} {when(active.activatedAt)}. {active.reason}</p>
          : <p className="app-muted">Nothing has been published from the cost book yet. Every site is pricing from the rates built into the website.</p>}
        {behind && <p className="app-banner app-banner-bad">This server is still pricing from {listing.pricing.version}. The published version could not be verified here, so no price moved.</p>}
      </section>


      <section className="app-card" aria-labelledby="pr-sites" data-keep>
        <div className="app-row">
          <h2 id="pr-sites">All five sites</h2>
          {listing.health && <span className={`app-badge ${HEALTH_BADGE[listing.health.status][0]}`}>{listing.health.status === "green" ? "All match" : HEALTH_BADGE[listing.health.status][1]}</span>}
        </div>
        <p className="app-muted">
          {listing.health
            ? `Checked ${when(listing.health.checkedAt)} against ${listing.health.expected.version}. Each site reports the pricing it uses and prices the same test jobs. A site matches only when both agree with this one.`
            : "Not checked yet. A check asks each site which pricing it uses and has it price the same test jobs."}
        </p>
        {listing.health && (
          <ul className="app-list">
            {listing.health.sites.map(site => (
              <li key={site.id}>
                <details className="app-details">
                  <summary>
                    <span className={`app-badge ${HEALTH_BADGE[site.status][0]}`}>{HEALTH_BADGE[site.status][1]}</span>{" "}
                    <strong>{site.brand}</strong>
                  </summary>
                  <p>{site.reasons.join(" ")}</p>
                  <p className="app-muted">
                    Pricing in use: {site.version ?? "not reported"}{site.digest ? `, fingerprint ${site.digest.slice(0, 12)}` : ""}{site.source ? ` (${site.source})` : ""}.
                    {site.probeCases ? ` ${site.probeCases} test calculations.` : ""}
                    {site.build.builtAt ? ` Website built ${when(site.build.builtAt)}${site.build.sha ? `, ${site.build.sha.slice(0, 7)}` : ""}.` : ""}
                  </p>
                  <p className="app-muted">Covers: {site.estimators.join("; ")}.</p>
                  {site.differences.length > 0 && (
                    <ul>
                      {site.differences.slice(0, 12).map(d => <li key={d.id}>{d.id} ({d.code}): this site {money(d.expected)}, that site {money(d.actual)}</li>)}
                    </ul>
                  )}
                </details>
              </li>
            ))}
          </ul>
        )}
        <button type="button" className="app-btn app-btn-secondary" disabled={Boolean(busy)}
          onClick={() => run("health", async () => { const { body } = await send({ action: "health" }, null); if (body.error) throw new Error(body.error); await load(); setDone("Checked all five sites."); })}>
          {busy === "health" ? "Checking the sites" : "Check all five sites now"}
        </button>
      </section>

      {waiting.map(release => (
        <section className="app-card" key={release.version} aria-label={`${release.version}, saved and not live`}>
          <div className="app-row">
            <h3>{release.version}</h3>
            <span className="app-badge app-badge-wait">Saved, not live</span>
          </div>
          <p className="app-muted">Saved {when(release.stagedAt)}. {release.lines.toLocaleString("en-US")} lines.</p>
          <div className="app-btns">
            <button type="button" className="app-btn app-btn-primary" disabled={Boolean(busy)} onClick={() => open({ kind: "publish", version: release.version, digest: release.digest })}>Publish this pricing</button>
          </div>
        </section>
      ))}

      <section className="app-card" aria-labelledby="pr-update">
        <h2 id="pr-update">Update pricing</h2>
        <p>
          {listing.liveWorkbook
            ? "The P5 Cost Book is connected. Check it as it is now, or choose a downloaded copy."
            : "Choose the P5 Cost Book file. It is checked straight away and nothing changes until you publish."}
        </p>
        <label className="app-drop">
          <input type="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" onChange={event => { chooseFile(event.target.files?.[0] ?? null); event.target.value = ""; }} />
          <span className="app-drop-icon" aria-hidden="true">
            <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M12 16V5M7.5 9.5 12 5l4.5 4.5M5 19h14" /></svg>
          </span>
          <span>
            <b>{file ? file.name : "Choose the cost book"}</b>
            <span>{busy === "preview" ? "Checking the file" : file ? "Tap to choose a different file" : "Excel file (.xlsx)"}</span>
          </span>
        </label>
        {listing.liveWorkbook && !file && (
          <div className="app-btns">
            <button type="button" className="app-btn app-btn-quiet" disabled={Boolean(busy)} onClick={() => readWorkbook(null)}>
              {busy === "preview" ? <><span className="app-spin" aria-hidden="true" />Checking the cost book</> : "Check the connected cost book"}
            </button>
          </div>
        )}
        {busy === "preview" && <p role="status" className="app-muted">Reading every line. This takes a few seconds.</p>}

        {preview && !preview.ok && (
          <div role="alert">
            <p className="app-banner app-banner-bad">This file cannot be published yet. Live pricing is unchanged.</p>
            <ul className="app-list">{(preview.issues ?? []).map(issue => <li key={issue}>{issue}</li>)}</ul>
            <div className="app-btns">
              <button type="button" className="app-btn app-btn-quiet" onClick={() => { setPreview(null); setFile(null); }}>Discard this check</button>
            </div>
          </div>
        )}

        {diff && preview?.unchanged && (
          <div>
            <p role="status" className="app-banner app-banner-good">This file matches live pricing exactly. There is nothing to publish.</p>
            <div className="app-counts" role="status" aria-label="0 price changes, 0 rule changes, 0 name changes">
              <div className="app-count"><b>0</b><span>Price changes</span></div>
              <div className="app-count"><b>0</b><span>Rule changes</span></div>
              <div className="app-count"><b>0</b><span>Name changes</span></div>
            </div>
            <div className="app-btns">
              <button type="button" className="app-btn app-btn-quiet" onClick={() => { setPreview(null); setFile(null); }}>Discard this check</button>
            </div>
          </div>
        )}

        {diff && !preview?.unchanged && (
          <div>
            <div className="app-counts" role="status" aria-label={`${plural(diff.rateChangeCount, "price change")}, ${plural(diff.ruleChanges.length, "rule change")}, ${plural(wording, "name change")}`}>
              <div className="app-count"><b>{diff.rateChangeCount}</b><span>Price changes</span></div>
              <div className="app-count"><b>{diff.ruleChanges.length}</b><span>Rule changes</span></div>
              <div className="app-count"><b>{wording}</b><span>Name changes</span></div>
            </div>
            <p className="app-muted">{diff.lines.toLocaleString("en-US")} lines checked, no problems found.{diff.rateChangeCount === 0 && diff.ruleChanges.length === 0 ? " Publishing this moves no price." : ""}</p>

            {diff.ruleChanges.length > 0 && (
              <details className="app-details" open>
                <summary>{plural(diff.ruleChanges.length, "rule change")}</summary>
                <ul className="app-list">{diff.ruleChanges.map(change => (
                  <li key={change.rule}><b>{change.rule}</b><span className="app-change"><s>{change.before}</s><span>now {change.after}</span></span></li>
                ))}</ul>
              </details>
            )}
            {diff.rateChanges.length > 0 && (
              <details className="app-details" open={diff.rateChanges.length <= 12}>
                <summary>{plural(diff.rateChangeCount, "price change")}</summary>
                <ul className="app-list">
                  {diff.rateChanges.map(change => (
                    <li key={change.code}>
                      <b>{change.item}</b><small>{change.code}, per {change.unit}</small>
                      {rateRows(change).map(row => <span className="app-change" key={row.label}><span>{row.label}:</span><s>{row.before}</s><span>now {row.after}</span></span>)}
                    </li>
                  ))}
                  {diff.rateChangeCount > diff.rateChanges.length && <li>Showing the first {diff.rateChanges.length} of {diff.rateChangeCount}.</li>}
                </ul>
              </details>
            )}
            {wording > 0 && (
              <details className="app-details">
                <summary>{plural(wording, "name change")} (no price moves)</summary>
                <ul className="app-list">{(diff.wordingChanges ?? []).map(change => <li key={change.code}><b>{change.code}</b><small>Was: {change.before}</small>Now: {change.after}</li>)}</ul>
              </details>
            )}
            <div className="app-btns">
              <button type="button" className="app-btn app-btn-primary" disabled={Boolean(busy)} onClick={() => open({ kind: "release" })}>Publish this pricing</button>
              <button type="button" className="app-btn app-btn-quiet" disabled={Boolean(busy)} onClick={() => { setPreview(null); setFile(null); }}>Discard this check</button>
            </div>
          </div>
        )}
      </section>

      {earlier.length > 0 && (
        <section className="app-card" aria-labelledby="pr-earlier">
          <h2 id="pr-earlier">Earlier versions</h2>
          <ul className="app-list">{earlier.map(release => (
            <li key={release.version}>
              <div className="app-row">
                <span><b>{release.version}</b><small>Saved {when(release.stagedAt)}</small></span>
                <button type="button" className="app-btn app-btn-quiet" style={{ width: "auto", minWidth: 0 }} disabled={Boolean(busy)} onClick={() => open({ kind: "rollback", version: release.version, digest: release.digest })}>Restore</button>
              </div>
            </li>
          ))}</ul>
        </section>
      )}

      <section className="app-card" aria-labelledby="pr-history">
        <h2 id="pr-history">History</h2>
        {listing.history.length === 0 ? <p className="app-muted">Nothing has been published yet.</p> : (
          <ul className="app-list">{listing.history.map(row => (
            <li key={row.generation}>
              <b>{row.action === "rollback" ? "Restored" : "Published"} {row.version}</b>
              <small>{when(row.activatedAt)}{row.by ? `, ${row.by}` : ""}. Replaced {row.previousVersion ?? "the rates built into the website"}.</small>
              {row.reason}
              <small>{row.verificationReference}</small>
            </li>
          ))}</ul>
        )}
      </section>

      {sheet && (
        <div className="app-sheet-back" onClick={event => { if (event.target === event.currentTarget && !working) setSheet(null); }}>
          <div className="app-sheet" role="dialog" aria-modal="true" aria-labelledby="pr-sheet-title">
            <h2 id="pr-sheet-title">{sheet.kind === "rollback" ? `Restore ${sheet.version}?` : "Publish this pricing?"}</h2>
            <p>
              {sheet.kind === "rollback"
                ? "New estimates on all five sites will be priced from this earlier version again."
                : "New estimates on all five sites will be priced from it within about a minute."}
              {" "}Estimates already saved keep the prices they were given.
            </p>
            {sheet.kind === "release" && diff && (
              <p className="app-muted">{plural(diff.rateChangeCount, "price change")}, {plural(diff.ruleChanges.length, "rule change")}, {plural(wording, "name change")}.</p>
            )}
            <p className="app-muted">These are filled in for you. Change any of them if you want.</p>
            <label className="app-label">Version name
              <input className="app-input" value={fields.version} maxLength={80} autoCapitalize="characters" autoCorrect="off" spellCheck={false}
                readOnly={sheet.kind !== "release" || Boolean(preview?.suggested?.versionFixed)}
                onChange={event => setFields({ ...fields, version: event.target.value.toUpperCase().replace(/[^A-Z0-9._-]/g, "-") })} />
            </label>
            <label className="app-label">Reason
              <textarea className="app-input" rows={2} value={fields.reason} maxLength={1000} onChange={event => setFields({ ...fields, reason: event.target.value })} />
            </label>
            <label className="app-label">What was checked
              <textarea className="app-input" rows={2} value={fields.check} maxLength={500} onChange={event => setFields({ ...fields, check: event.target.value })} />
            </label>
            <div className="app-btns">
              <button type="button" className="app-btn app-btn-primary" disabled={working} onClick={confirm}>
                {working ? <><span className="app-spin" aria-hidden="true" />Working</> : sheet.kind === "rollback" ? "Restore now" : "Publish now"}
              </button>
              <button type="button" className="app-btn app-btn-quiet" disabled={working} onClick={() => setSheet(null)}>Cancel</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
