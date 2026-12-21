"use client";

/**
 * The form an employee actually uses after contacting a lead.
 *
 * Fields appear only when the chosen outcome needs them, so the common case --
 * "I left a voicemail, I'll try again Tuesday" -- is two choices and a date,
 * not a wall of inputs. The stage and next action pre-fill from the outcome,
 * because the right answer is usually the obvious one and typing on a phone is
 * the slowest part of the job.
 */

import { useActionState, useState } from "react";

import { suggestedStage } from "../lib/leads/follow-up.ts";
import { logOutcomeAction, recordSalesMilestones, type ActionResult } from "./actions.ts";
import { effectOf } from "../lib/leads/outcomes.ts";
import { DEAL_STAGES, OUTCOMES, isClosed, type DealStage, type Outcome } from "../lib/leads/types.ts";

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
  const [state, formAction, pending] = useActionState<ActionResult | null, FormData>(
    logOutcomeAction,
    null,
  );

  const [milestones, submitMilestones, savingMilestones] = useActionState<ActionResult | null, FormData>(
    recordSalesMilestones, null,
  );
  const [outcome, setOutcome] = useState<Outcome>("Left Voicemail");
  const effect = effectOf(outcome);

  // The employee can override the suggestion, but it starts where the outcome
  // implies, so the common path is one tap.
  const [stage, setStage] = useState<DealStage>(suggestedStage(currentStage, outcome));
  const closing = isClosed(stage);

  function chooseOutcome(next: Outcome) {
    setOutcome(next);
    setStage(suggestedStage(currentStage, next));
  }

  const errorFor = (field: string) =>
    state && !state.ok ? state.errors.find((e) => e.field === field)?.message : undefined;

  return (
    <>
    <form action={formAction} className="lead-form">
      <input type="hidden" name="dealId" value={dealId} />
      <input type="hidden" name="revision" value={revision} />

      <label className="lead-field">
        <span>What happened?</span>
        <select name="outcome" value={outcome} onChange={(e) => chooseOutcome(e.target.value as Outcome)}>
          {OUTCOMES.map((o) => (
            <option key={o} value={o}>{o}</option>
          ))}
        </select>
        {errorFor("outcome") && <em className="lead-error">{errorFor("outcome")}</em>}
      </label>

      <label className="lead-field">
        <span>Notes <small>optional</small></span>
        <textarea name="note" rows={2} placeholder="Anything worth remembering" />
      </label>

      <label className="lead-field">
        <span>Stage</span>
        <select name="stage" value={stage} onChange={(e) => setStage(e.target.value as DealStage)}>
          {DEAL_STAGES.map((s) => (
            <option key={s} value={s}>{s}</option>
          ))}
        </select>
        {errorFor("stage") && <em className="lead-error">{errorFor("stage")}</em>}
      </label>

      {effect.requiresAppointment && (
        <label className="lead-field">
          <span>Appointment ({timeZone})</span>
          <input type="datetime-local" name="appointmentAt" required />
          {errorFor("appointmentAt") && <em className="lead-error">{errorFor("appointmentAt")}</em>}
        </label>
      )}

      {stage === "Closed Lost" && (
        <label className="lead-field">
          <span>Why was it lost?</span>
          <select name="closedLostReason" defaultValue="">
            <option value="" disabled>Choose a reason</option>
            {lostReasons.map((r) => (
              <option key={r} value={r}>{r}</option>
            ))}
          </select>
          {errorFor("closedLostReason") && <em className="lead-error">{errorFor("closedLostReason")}</em>}
        </label>
      )}

      {!closing && (
        <>
          <p className="lead-note">
            Leave these fields blank to schedule the next step automatically. Existing commitments take priority.
            After no reply, check again in 1, 2, then 4 business days. Further attempts prompt a review in 7 business days.
            This schedules an internal reminder only.
          </p>
          <label className="lead-field">
            <span>What happens next? <small>optional override</small></span>
            <input
              type="text"
              name="nextAction"
              key={outcome}
              placeholder="Automatic next action"
            />
            {errorFor("nextAction") && <em className="lead-error">{errorFor("nextAction")}</em>}
          </label>

          <label className="lead-field">
            <span>When? <small>{timeZone} · optional override</small></span>
            <input type="datetime-local" name="nextActionAt" key={outcome} />
            {errorFor("nextActionAt") && <em className="lead-error">{errorFor("nextActionAt")}</em>}
          </label>
        </>
      )}

      {closing && (
        <p className="lead-note">
          Closing this deal, so no next action is needed.
        </p>
      )}

      {errorFor("auth") && <p className="lead-error lead-error-block">{errorFor("auth")}</p>}
      {state?.ok && <p className="lead-ok">{state.message}</p>}

      <button type="submit" className="lead-action lead-action-primary" disabled={pending}>
        {pending ? "Saving…" : "Save outcome"}
      </button>
    </form>
    <form action={submitMilestones} className="lead-form">
      <input type="hidden" name="dealId" value={dealId} />
      <strong>Sales milestones</strong>
      <small>Check only what happened. Saving a milestone records no call or message.</small>
      {["Qualified", "Appointment Held"].map(milestone => (
        <label key={milestone}>
          <input type="checkbox" name="milestone" value={milestone}
            defaultChecked={recorded.includes(milestone)} disabled={recorded.includes(milestone)} />
          {" "}{milestone === "Qualified" ? "Qualified opportunity" : "Appointment held"}
        </label>
      ))}
      {recorded.length < 2 && (
        <button type="submit" className="lead-action" disabled={savingMilestones}>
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
