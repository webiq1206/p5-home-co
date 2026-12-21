"use client";

import { useActionState } from "react";
import { REPORT_CHANNELS } from "../../../lib/leads/growthAttribution.ts";
import { saveReportedSource, type SourceResult } from "./source-action.ts";

export default function EditReportedSource({ id, revision, channel, code, prompt }: {
  id: string; revision: string; channel: string; code: string; prompt: string;
}) {
  const [state, action, busy] = useActionState<SourceResult | null, FormData>(saveReportedSource, null);
  return (
    <form action={action} className="lead-form">
      <input type="hidden" name="dealId" value={id} />
      <input type="hidden" name="revision" value={revision} />
      <label className="lead-field">
        <span>Where did you first hear about P5?</span>
        <select name="channel" required defaultValue={channel}>
          <option disabled value="">Choose the customer’s answer</option>
          {REPORT_CHANNELS.map(name => <option key={name}>{name}</option>)}
        </select>
      </label>
      <label className="lead-field">
        <span>Placement code <small>optional</small></span>
        <input name="code" maxLength={40} autoComplete="off" placeholder="YS-001, M01 or F02" defaultValue={code} />
      </label>
      <label className="lead-field">
        <span>What prompted the call? <small>optional</small></span>
        <input name="prompt" maxLength={120} autoComplete="off" placeholder="Partner, event or neighborhood" defaultValue={prompt} />
      </label>
      <p className="lead-note">Recorded separately from website tracking. Leave contact details out.</p>
      {state && <p role="status" className={state.ok ? "lead-ok" : "lead-error"}>{state.message}</p>}
      <button type="submit" className="lead-action lead-action-primary" disabled={busy}>
        {busy ? "Saving…" : "Save source"}
      </button>
    </form>
  );
}
