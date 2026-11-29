"use client";

/**
 * "Have plans or a written scope?" on the estimate itself: the results screen
 * and the saved link. Optional. Files go up in pieces so a large plan set
 * survives a weak signal, each with its own progress and its own retry.
 *
 * The words are careful on purpose: a person reads the files and refines the
 * estimate. Nothing here says the range changes by itself or by when.
 */

import { useCallback, useEffect, useRef, useState } from "react";

import styles from "./GuidedEstimator.module.css";

type Limits = { accept: string; maxBytes: number; partBytes: number; maxFiles: number };
type Saved = { name: string; size: number };
type Row = { key: string; name: string; size: number; state: "waiting" | "sending" | "saved" | "failed"; sent: number; error?: string; file?: File };

const FALLBACK: Limits = { accept: ".pdf,.dwg,.dxf,.doc,.docx,.xls,.xlsx,.csv,.txt,.rtf,.jpg,.jpeg,.png,.webp,.heic,.heif", maxBytes: 300 * 1024 * 1024, partBytes: 8 * 1024 * 1024, maxFiles: 20 };
const size = (bytes: number) => (bytes >= 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024 / 1024))} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`);
const newKey = () => `cust-${Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, "0")).join("")}`;
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export default function EstimateUploads({ token, onAdded }: { token: string; onAdded?: () => void }) {
  const [limits, setLimits] = useState<Limits>(FALLBACK);
  const [saved, setSaved] = useState<Saved[]>([]);
  const [rows, setRows] = useState<Row[]>([]);
  const [note, setNote] = useState("");
  const busy = useRef(false);
  const queue = useRef<Row[]>([]);

  useEffect(() => {
    let live = true;
    fetch(`/api/estimator/files?token=${encodeURIComponent(token)}`, { cache: "no-store" })
      .then((response) => (response.ok ? response.json() : null))
      .then((body) => { if (live && body) { setSaved(body.files ?? []); if (body.limits) setLimits(body.limits); } })
      .catch(() => undefined);
    return () => { live = false; };
  }, [token]);

  const patch = (key: string, change: Partial<Row>) => setRows((current) => current.map((row) => (row.key === key ? { ...row, ...change } : row)));

  const send = useCallback(async (row: Row, partBytes: number) => {
    const file = row.file!;
    const parts = Math.max(1, Math.ceil(file.size / partBytes));
    const post = async (fields: Record<string, string>, piece?: Blob) => {
      const form = new FormData();
      for (const [key, value] of Object.entries({ token, uploadKey: row.key, name: file.name, size: String(file.size), parts: String(parts), ...fields })) form.set(key, value);
      if (piece) form.set("file", piece, "piece");
      // Three tries per piece: a dropped connection should not lose a 200 MB plan set.
      for (let attempt = 0; ; attempt += 1) {
        let response: Response | null = null;
        try { response = await fetch("/api/estimator/files", { method: "POST", body: form }); } catch { /* the connection dropped: try again below */ }
        if (response?.ok) return response.json().catch(() => ({}));
        // A refusal (wrong type, too large, too many) is final; a dropped connection or a server fault is retried.
        const refused = response !== null && response.status < 500;
        if (refused || attempt >= 2) {
          const body = response ? await response.json().catch(() => ({})) : {};
          // A refusal cannot be retried into success, so it is not offered again.
          throw Object.assign(new Error(body.error || "That file could not be saved. Check your connection and try again."), { final: refused });
        }
        await wait(1500 * (attempt + 1));
      }
    };
    patch(row.key, { state: "sending", sent: 0, error: undefined });
    for (let part = 0; part < parts; part += 1) {
      const last = part === parts - 1;
      await post({ part: String(part), ...(last ? { finish: "1" } : {}) }, file.slice(part * partBytes, (part + 1) * partBytes));
      patch(row.key, { sent: Math.min(file.size, (part + 1) * partBytes) });
    }
  }, [token]);

  const drain = useCallback(async (partBytes: number) => {
    if (busy.current) return;
    busy.current = true;
    let added = 0;
    while (queue.current.length) {
      const row = queue.current.shift()!;
      try {
        await send(row, partBytes);
        patch(row.key, { state: "saved", sent: row.size, file: undefined });
        added += 1;
      } catch (error) {
        patch(row.key, { state: "failed", error: (error as Error).message, ...((error as { final?: boolean }).final ? { file: undefined } : {}) });
      }
    }
    busy.current = false;
    if (added) {
      onAdded?.();
      setNote(`${added === 1 ? "Your file is" : `Your ${added} files are`} with our team. We will read ${added === 1 ? "it" : "them"} and refine your estimate.`);
      // One note to the team for the whole batch.
      fetch("/api/estimator/files", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ token, announce: true }) }).catch(() => undefined);
    }
  }, [onAdded, send, token]);

  const choose = (list: FileList | null) => {
    if (!list?.length) return;
    setNote("");
    const room = limits.maxFiles - saved.length - rows.filter((row) => row.state !== "failed").length;
    const picked: Row[] = [];
    for (const file of Array.from(list)) {
      const key = newKey();
      if (picked.length >= room) { picked.push({ key, name: file.name, size: file.size, state: "failed", sent: 0, error: `An estimate can hold ${limits.maxFiles} files. Reply to your estimate email with anything more.` }); continue; }
      if (file.size > limits.maxBytes) { picked.push({ key, name: file.name, size: file.size, state: "failed", sent: 0, error: `Over ${size(limits.maxBytes)}. Reply to your estimate email with a share link to it.` }); continue; }
      if (!limits.accept.split(",").includes(`.${file.name.split(".").pop()?.toLowerCase() ?? ""}`)) { picked.push({ key, name: file.name, size: file.size, state: "failed", sent: 0, error: "This type cannot be added here. Send a PDF, a drawing (DWG or DXF), a document, a spreadsheet or a photo." }); continue; }
      if (file.size === 0) { picked.push({ key, name: file.name, size: 0, state: "failed", sent: 0, error: "This file is empty." }); continue; }
      const row: Row = { key, name: file.name, size: file.size, state: "waiting", sent: 0, file };
      picked.push(row); queue.current.push(row);
    }
    setRows((current) => [...current, ...picked]);
    void drain(limits.partBytes);
  };

  const retry = (row: Row) => {
    if (!row.file) return;
    patch(row.key, { state: "waiting", error: undefined, sent: 0 });
    queue.current.push(row);
    void drain(limits.partBytes);
  };

  const working = rows.some((row) => row.state === "waiting" || row.state === "sending");

  return (
    <section className={`${styles.block} ${styles.uploads}`} aria-labelledby="ge-uploads-title">
      <h3 id="ge-uploads-title" className={styles.blockTitle}>Have plans or a written scope?</h3>
      <p className={styles.para}>Add them here. Our team reads them and refines your estimate line by line. It is optional, and you can come back to this page to add more.</p>
      <label className={styles.uploadDrop}>
        <input type="file" multiple accept={limits.accept} onChange={(event) => { choose(event.target.files); event.target.value = ""; }} />
        <span className={styles.uploadIcon} aria-hidden="true">
          <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M12 16V5M7.5 9.5 12 5l4.5 4.5M5 19h14" /></svg>
        </span>
        <span>
          <b>{working ? "Uploading" : saved.length || rows.length ? "Add more files" : "Add plans, a scope or photos"}</b>
          <span>PDF, drawings, documents or photos, up to {size(limits.maxBytes)} each</span>
        </span>
      </label>

      {saved.length > 0 || rows.length > 0 ? (
        <ul className={styles.uploadList} aria-live="polite">
          {saved.map((file) => (
            <li key={`saved:${file.name}:${file.size}`}><span className={styles.uploadName}>{file.name}</span><span className={styles.uploadState}>Saved, {size(file.size)}</span></li>
          ))}
          {rows.map((row) => (
            <li key={row.key} data-state={row.state}>
              <span className={styles.uploadName}>{row.name}</span>
              {row.state === "saved" ? <span className={styles.uploadState}>Saved, {size(row.size)}</span> : null}
              {row.state === "waiting" ? <span className={styles.uploadState}>Waiting</span> : null}
              {row.state === "sending" ? (
                <span className={styles.uploadState}>
                  {Math.round((row.sent / Math.max(1, row.size)) * 100)}%
                  <span className={styles.uploadBar} role="progressbar" aria-label={`Uploading ${row.name}`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round((row.sent / Math.max(1, row.size)) * 100)}>
                    <span style={{ width: `${(row.sent / Math.max(1, row.size)) * 100}%` }} />
                  </span>
                </span>
              ) : null}
              {row.state === "failed" ? (
                <span className={styles.uploadError} role="alert">
                  {row.error}
                  {row.file ? <button type="button" className={styles.uploadRetry} onClick={() => retry(row)}>Try again</button> : null}
                </span>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
      {note ? <p className={styles.uploadNote} role="status">{note}</p> : null}
    </section>
  );
}
