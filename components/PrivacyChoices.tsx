"use client";

import Link from "next/link";
import { useEffect, useId, useRef, useState } from "react";
import {
  OPTIONAL_TRACKING_EVENT,
  hasGlobalPrivacyControl,
  readStoredOptionalTrackingChoice,
  setOptionalTrackingConsent,
} from "../app/lib/optionalTrackingConsent";
import styles from "./PrivacyChoices.module.css";

export default function PrivacyChoices({ embedded = false }: { embedded?: boolean }) {
  const titleId = useId();
  const descriptionId = useId();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const returnFocusRef = useRef<HTMLElement | null>(null);
  const [ready, setReady] = useState(false);
  const [decision, setDecision] = useState<boolean | null>(null);
  const [gpc, setGpc] = useState(false);
  const [selected, setSelected] = useState(false);
  const [dialogOpen, setDialogOpen] = useState(false);

  useEffect(() => {
    const sync = () => {
      setDecision(readStoredOptionalTrackingChoice());
      setGpc(hasGlobalPrivacyControl());
    };
    sync();
    setReady(true);
    window.addEventListener(OPTIONAL_TRACKING_EVENT, sync);
    window.addEventListener("storage", sync);
    return () => {
      window.removeEventListener(OPTIONAL_TRACKING_EVENT, sync);
      window.removeEventListener("storage", sync);
    };
  }, []);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (dialogOpen && !dialog.open) {
      returnFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      dialog.showModal();
      dialog.querySelector<HTMLElement>("input, button")?.focus();
    } else if (!dialogOpen && dialog.open) {
      dialog.close();
      if (returnFocusRef.current?.isConnected) returnFocusRef.current.focus();
    }
  }, [dialogOpen]);

  function decide(allowed: boolean) {
    setDecision(setOptionalTrackingConsent(allowed));
    setGpc(hasGlobalPrivacyControl());
    setDialogOpen(false);
  }

  function openSettings() {
    setSelected(decision === true && !gpc);
    setDialogOpen(true);
  }

  if (!ready) return null;
  const showPrompt = decision === null;

  return (
    <div className={embedded ? styles.embedded : styles.root} data-testid="privacy-choices">
      {showPrompt ? (
        <section className={styles.panel} aria-labelledby={titleId} aria-describedby={descriptionId}>
          <div className={styles.copy}>
            <h2 id={titleId}>Your privacy choices</h2>
            <p id={descriptionId}>
              Optional analytics and advertising measurement use Google, Meta and HubSpot browser tags.
              Your estimate, calls, forms and CRM follow-up work if you decline.
            </p>
            {gpc ? <p className={styles.signal} role="status">Global Privacy Control is active. Optional tracking is off.</p> : null}
            <Link href="/legal/privacy#cookies-and-analytics">How tracking works</Link>
          </div>
          <div className={styles.actions}>
            <button type="button" className={styles.secondary} onClick={() => decide(false)}>Reject optional</button>
            <button type="button" className={styles.secondary} onClick={openSettings}>Choose settings</button>
            <button type="button" className={styles.primary} onClick={() => decide(true)} disabled={gpc}>
              Allow optional tracking
            </button>
          </div>
        </section>
      ) : (
        <button type="button" className={styles.control} onClick={openSettings}>
          Privacy choices
          {gpc ? <span className={styles.controlStatus}>GPC active</span> : null}
        </button>
      )}

      <dialog
        ref={dialogRef}
        className={styles.dialog}
        aria-labelledby={`${titleId}-dialog`}
        aria-describedby={`${descriptionId}-dialog`}
        onCancel={(event) => { event.preventDefault(); setDialogOpen(false); }}
        onClose={() => setDialogOpen(false)}
        data-testid="privacy-settings-dialog"
      >
        <form
          onSubmit={(event) => {
            event.preventDefault();
            decide(selected);
          }}
        >
          <h2 id={`${titleId}-dialog`}>Privacy settings</h2>
          <p id={`${descriptionId}-dialog`}>
            Quotes, estimates, phone calls and CRM follow-up remain available when optional tracking is off.
          </p>
          <label className={styles.choice}>
            <input
              type="checkbox"
              checked={selected && !gpc}
              disabled={gpc}
              onChange={(event) => setSelected(event.target.checked)}
            />
            <span>
              Allow optional analytics and advertising measurement with Google Analytics, Google Ads,
              Meta Pixel and HubSpot browser tracking.
            </span>
          </label>
          {gpc ? <p className={styles.signal} role="status">Global Privacy Control is active, so optional tracking stays off.</p> : null}
          <p className={styles.details}>
            We send no name, email, phone, address, message or project details to ad analytics. You can change this choice at any time.
          </p>
          <div className={styles.actions}>
            <button type="button" className={styles.secondary} onClick={() => decide(false)}>Reject optional</button>
            <button type="button" className={styles.secondary} onClick={() => setDialogOpen(false)}>Cancel</button>
            <button type="submit" className={styles.primary} disabled={gpc}>Save choice</button>
          </div>
        </form>
      </dialog>
    </div>
  );
}
