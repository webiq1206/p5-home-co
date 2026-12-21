"use client";

import { useActionState, useState } from "react";

import { NO_REPLY_OUTCOMES, suggestedStage } from "../lib/leads/follow-up.ts";
import { logOutcomeAction, recordSalesMilestones, type ActionResult } from "./actions.ts";
import { effectOf } from "../lib/leads/outcomes.ts";
import { DEAL_STAGES, OUTCOMES, isClosed, type DealStage, type Outcome } from "../lib/leads/types.ts";

const emptyDraft = { note: "", nextAction: "", nextActionAt: "", appointmentAt: "", closedLostReason: "" };

export function LogOutcomeForm({
  dealId,
  currentStage,
  lostReasons,
  revision,
  timeZone,
  recorded,
}: {
  dealId: number;
  currentStage: DealStage;
  lostReasons: string[];
  revision: string;
  timeZone: string;
  recorded: string[];
}) {
  const [outcome, setOutcome] = useState<Outcome>("Left Voicemail");
  const [stage, setStage] = useState<DealStage>(suggestedStage(currentStage, outcome));
  const [draft, setDraft] = useState(emptyDraft);
  const [expanded, setExpanded] = useState(false);
  const effect = effectOf(outcome);
  const closing = isClosed(stage);
  const manual = !closing && !!(draft.nextAction.trim() || draft.nextActionAt);

  // Keep the employee's draft through a failed save. Show errors even if the
  // optional fields were collapsed before submitting.
  const [state, formAction, pending] = useActionState<ActionResult | null, FormData>(
    async (previous, data) => {
      const result = await logOutcomeAction(previous, data);
      if (result.ok) {
        setDraft(emptyDraft);
        setExpanded(false);
      } else {
        setExpanded(result.errors.some(e => ["note", "nextAction", "nextActionAt"].includes(e.field)));
      }
      return result;
    },
    null,
  );
  const [milestones, submitMilestones, savingMilestones] = useActionState<ActionResult | null, FormData>(
    recordSalesMilestones, null,
  );

  function chooseOutcome(next: Outcome) {
    setOutcome(next);
    setStage(suggestedStage(currentStage, next));
    setDraft({ ...emptyDraft, note: draft.note });
  }

  function chooseStage(next: DealStage) {
    setStage(next);
    if (isClosed(next)) setDraft({ ...draft, nextAction: "", nextActionAt: "", closedLostReason: "" });
    else setDraft({ ...draft, closedLostReason: "" });
  }

  const errorFor = (field: string) =>
    state && !state.ok ? state.errors.find(e => e.field === field)?.message : undefined;

  const reminder = closing ? "Closed deals need no reminder."
    : manual ? "Custom follow-up. No message sent."
    : effect.requiresAppointment ? "Internal reminder at appointment time."
    : NO_REPLY_OUTCOMES.some(value => value === outcome) ? "No reply? Check in 1, 2, then 4 business days. Review after 7."
    : "P5 will schedule an internal reminder.";

  return (
    <>
      <form action={formAction} className="lead-form" style={{ gap: 10 }}
        onInvalidCapture={event=>{
          if(!(event.target as HTMLElement).closest("details"))setExpanded(false);
        }}>
        <input type="hidden" name="dealId" value={dealId} />
        <input type="hidden" name="revision" value={revision} />

        <div hidden={expanded} data-outcome-step="" style={{display:expanded?"none":"grid",gap:10,minWidth:0}}>
        <label className="lead-field">
          <span>What happened?</span>
          <select name="outcome" value={outcome} onChange={e => chooseOutcome(e.target.value as Outcome)}>
            {OUTCOMES.map(o => <option key={o} value={o}>{o}</option>)}
          </select>
          {errorFor("outcome") && <em className="lead-error">{errorFor("outcome")}</em>}
        </label>

        <label className="lead-field">
          <span>Stage</span>
          <select name="stage" value={stage} onChange={e => chooseStage(e.target.value as DealStage)}>
            {DEAL_STAGES.map(s => <option key={s} value={s}>{s}</option>)}
          </select>
          {errorFor("stage") && <em className="lead-error">{errorFor("stage")}</em>}
        </label>

        {effect.requiresAppointment && (
          <label className="lead-field">
            <span>Appointment ({timeZone})</span>
            <input type="datetime-local" name="appointmentAt" required value={draft.appointmentAt}
              onChange={e => setDraft({ ...draft, appointmentAt: e.target.value })} />
            {errorFor("appointmentAt") && <em role="alert" className="lead-error">{errorFor("appointmentAt")}</em>}
          </label>
        )}

        {stage === "Closed Lost" && (
          <label className="lead-field">
            <span>Why was it lost?</span>
            <select name="closedLostReason" required value={draft.closedLostReason}
              onChange={e => setDraft({ ...draft, closedLostReason: e.target.value })}>
              <option value="" disabled>Choose a reason</option>
              {lostReasons.map(r => <option key={r} value={r}>{r}</option>)}
            </select>
            {errorFor("closedLostReason") && <em role="alert" className="lead-error">{errorFor("closedLostReason")}</em>}
          </label>
        )}

        <p className="lead-note" style={{ fontSize: 14, lineHeight: 1.4, margin:0 }}>{reminder}</p>
        </div>
        <details className="app-details" style={{ marginTop: 0 }} open={expanded}
          onToggle={e => setExpanded(e.currentTarget.open)}
          onInvalidCapture={e => { e.currentTarget.open = true; }}>
          <summary>{expanded?"Back to outcome":closing ? "Notes" : "Notes & follow-up"}</summary>
          <div className="app-details-body lead-form" style={{gap:7}}>
            <label className="lead-field">
              <span>Notes <small>optional</small></span>
              <textarea name="note" rows={2} value={draft.note}
                onChange={e => setDraft({ ...draft, note: e.target.value })} />
              {errorFor("note") && <em role="alert" className="lead-error">{errorFor("note")}</em>}
            </label>
            {!closing && (
              <>
                <label className="lead-field">
                  <span>Next step <small>optional override</small></span>
                  <input type="text" name="nextAction" placeholder="Automatic" value={draft.nextAction}
                    onChange={e => setDraft({ ...draft, nextAction: e.target.value })} />
                  {errorFor("nextAction") && <em role="alert" className="lead-error">{errorFor("nextAction")}</em>}
                </label>
                <label className="lead-field">
                  <span>When? <small>{timeZone}</small></span>
                  <input type="datetime-local" name="nextActionAt" value={draft.nextActionAt}
                    onChange={e => setDraft({ ...draft, nextActionAt: e.target.value })} />
                  {errorFor("nextActionAt") && <em role="alert" className="lead-error">{errorFor("nextActionAt")}</em>}
                </label>
              </>
            )}
          </div>
        </details>

        {errorFor("auth") && <p role="alert" className="lead-error lead-error-block">{errorFor("auth")}</p>}
        {state?.ok && <p role="status" className="lead-ok">{state.message}</p>}

        {expanded?<button type="button" key="done" className="lead-action lead-action-primary"
          style={{minHeight:48}} onClick={()=>setExpanded(false)}>Done</button>:
        <button key="submit" type="submit" className="lead-action lead-action-primary" style={{minHeight:48}} disabled={pending}>
          {pending ? "Saving…" : "Save outcome"}
        </button>}
      </form>

      <form action={submitMilestones} className="lead-form" aria-label="Sales milestones"
        style={{ marginTop: 24, borderTop: "1px solid var(--line)", paddingTop: 18, gap: 8 }}>
        <input type="hidden" name="dealId" value={dealId} />
        <strong>Sales milestones</strong>
        <small>Save separately without logging a call or message.</small>
        {["Qualified", "Appointment Held"].map(milestone => (
          <label key={milestone} style={{ display: "flex", alignItems: "center", gap: 8, minHeight: 44 }}>
            <input type="checkbox" name="milestone" value={milestone}
              key={String(recorded.includes(milestone))}
              defaultChecked={recorded.includes(milestone)} disabled={recorded.includes(milestone)} />
            {milestone === "Qualified" ? "Qualified opportunity" : "Appointment held"}
          </label>
        ))}
        {recorded.length < 2 && (
          <button type="submit" className="lead-action" style={{minHeight:48}} disabled={savingMilestones}>
            {savingMilestones ? "Saving…" : "Save milestones"}
          </button>
        )}
        {milestones && (
          <p role="status" className={milestones.ok ? "lead-ok" : "lead-error"}>
            {milestones.ok ? milestones.message : milestones.errors[0]?.message}
          </p>
        )}
      </form>
    </>
  );
}
