/**
 * The scope platform's workflow, server side:
 *
 *   capture -> transcribe -> extract and reconcile -> scope version
 *           -> derived questions (wizard) -> pricing -> QuickBooks
 *
 * Every change to the scope (generation, accepted regeneration, an edit, a
 * wizard answer, a restore) writes a new immutable version with its pricing,
 * so the exact state behind any estimate can always be shown again.
 */

import { query, queryOne } from "../db.ts";
import { can } from "../leads/permissions.ts";
import type { Role } from "../leads/types.ts";
import {NET_POLICY_VERSION,isNetPricingVersion,validateReviewedTerms,type ReviewedJobTerms} from "../../../lib/p5/netPricingPolicy.ts";
import {newProjectServices,validateProjectServices,projectServiceHoursEditable,type ProjectServicePlan} from "../../../lib/p5/projectServices.ts";
import {loadProjectServiceDefaults} from "../../../lib/p5/projectServicePolicy.ts";
import type { FinancePolicy } from "../../../lib/p5/pricing.ts";
import type { FinishTier } from "../../../lib/p5/priceBook.ts";
import { chooseCostCodes, extractScope, transcribe, type RematchRequest, type SourceInput } from "./ai.ts";
import { applyRematch, correctAssemblyCodes, correctSizeAsCount, needsRematch, recoverStatedQuantities, shortlist, splitCombinedLines, taskUnit } from "./matching.ts";
import { supportingSuggestions } from "./checklist.ts";
import { costBookEntry, costBookVersion } from "./costbook.ts";
import { activeRelease, runWithPricing } from "../pricing-release/runtime.ts";
import { classify, prepareForModel, readBytes } from "./files.ts";
import { applyAnswer, deriveQuestions, readiness, reconcileMeasurements, type AnswerState } from "./gaps.ts";
import { applyChanges, diffScopes, markEdited, type Proposal } from "./merge.ts";
import { carryForward, normalizeScope, sanitizeTask } from "./normalize.ts";
import { costBookAgeKey, priceScope, withReleasePricing } from "./pricing.ts";
import { propertyForPrompt } from "./property.ts";
import { pdfPageCount, readSheets, readsPageByPage, sheetNotes, sheetsSettled } from "./sheets.ts";
import {
  assetStorage,
  claimProcessing,
  currentVersion,
  getProject,
  getVersion,
  globalAcknowledgements,
  listAnswers,
  listAssets,
  loadScopeSettings,
  latestEstimate,
  logEvent,
  saveAnswer,
  saveVersion,
  setProjectState,
  updateAsset,
  updateProjectFields,
  type ProjectRow,
  type VersionRow,
} from "./store.ts";
import type { Answer, PricingResult, Question, ScopeDoc, ScopeSettings, ScopeTask } from "./types.ts";
import { canonical, emptyScope } from "./types.ts";

export type Computed = {
  doc: ScopeDoc;
  pricing: PricingResult;
  questions: Question[];
  readiness: ReturnType<typeof readiness>;
};

async function answerState(projectId: number): Promise<{ state: AnswerState; acknowledged: Set<string> }> {
  const rows = await listAnswers(projectId);
  const acknowledged = await globalAcknowledgements();
  for (const r of rows) {
    if (r.question_key === costBookAgeKey() && r.status === "answered" && (r.answer as { value?: unknown })?.value === true) acknowledged.add(r.question_key);
  }
  return { state: new Map(rows.map((r) => [r.question_key, { status: r.status }])), acknowledged };
}

/** The finance policy the estimator has saved, if any; the approved default otherwise. */
export async function savedFinance(): Promise<FinancePolicy | undefined> {
  const row = await queryOne<{ finance: FinancePolicy | null }>(
    "SELECT payload->'finance' AS finance FROM p5_estimator_policy WHERE id = 'current'",
  ).catch(() => null);
  const f = row?.finance;
  return f && typeof f.annualOverhead === "number" ? f : undefined;
}

/**
 * Match every line to the cost book: put back quantities the document printed,
 * keep whole-project rates to what they name, then offer each line that still
 * has no usable code the closest lines of the whole book and let the model
 * choose. Changes the scope in place and reports what it did.
 */
export async function improveMatches(
  doc: ScopeDoc,
  choose: typeof chooseCostCodes = chooseCostCodes,
): Promise<{ recovered: number; corrected: number; offered: number; rematched: number; split: number; sized: number }> {
  const { recovered } = recoverStatedQuantities(doc);
  const { corrected } = correctAssemblyCodes(doc);
  const split = splitCombinedLines(doc).split.length;
  const offered = new Map<string, string[]>();
  const requests: RematchRequest[] = [];
  for (const task of doc.tasks) {
    if (!needsRematch(task, doc)) continue;
    const unit = taskUnit(task, doc);
    const candidates = shortlist(task, unit);
    if (!candidates.length) continue;
    offered.set(task.id, candidates.map((c) => c.code));
    const value = task.quantity?.measurementId ? doc.measurements.find((m) => m.id === task.quantity?.measurementId)?.value : task.quantity?.value;
    requests.push({
      taskId: task.id, title: task.title, description: task.description,
      quantity: unit && typeof value === "number" ? `${value} ${unit}` : null,
      currentCode: task.costCode ?? null,
      candidates: candidates.map((c) => `${c.code} | ${c.item} | ${c.uom} | ${c.costType} | ${c.section}`),
    });
  }
  let rematched = 0;
  // Batches keep one answer small enough to be read back whole.
  for (let i = 0; i < requests.length; i += 25) {
    rematched += applyRematch(doc, offered, await choose(requests.slice(i, i + 25))).changed.length;
  }
  // A new code may itself be a whole-project rate picked for a part of the house.
  const again = correctAssemblyCodes(doc).corrected.length;
  // Last, on the final codes: a length or area written into a line sold each is not a count.
  const sized = correctSizeAsCount(doc).corrected.length;
  return { recovered, corrected: corrected.length + again, offered: requests.length, rematched, split, sized };
}

export async function compute(project: ProjectRow, doc: ScopeDoc, settings?: ScopeSettings): Promise<Computed> {
  const s = settings ?? (await loadScopeSettings());
  const { state, acknowledged } = await answerState(project.id);
  const finance = await savedFinance();
  // One approved pricing release for the whole calculation.
  const release = await activeRelease();
  return runWithPricing(release, () => {
    const priced = withReleasePricing(doc);
    const pricing = priceScope(priced, {
      finance,
      service: project.service,
      finishTier: (project.finish_tier as FinishTier) || "mid",
      settings: s,
      acknowledged,
    });
    // A "Not yet" on the price-age question is a real answer but must keep asking.
    const age = state.get(costBookAgeKey());
    if (age && !acknowledged.has(costBookAgeKey())) state.delete(costBookAgeKey());
    const questions = deriveQuestions(doc, pricing, state);
    return { doc: priced, pricing, questions, readiness: readiness(priced, pricing, questions) };
  });
}

/** Normalize, add checklist suggestions, price and store a new version. */
/**
 * A scope saved before 8 December 2026 can still hold a size read as a count ("a new 5-foot island" as 5 each).
 * Every save and every reprice corrects it, on a copy, by the same rule a fresh read uses: a quantity a person
 * set is never touched.
 */
export function withoutSizesAsCounts(doc: ScopeDoc): ScopeDoc {
  const copy = { ...doc, tasks: doc.tasks.map((task) => ({ ...task })) };
  return correctSizeAsCount(copy).corrected.length ? copy : doc;
}

export async function commitDoc(
  project: ProjectRow,
  input: ScopeDoc,
  source: string,
  note: string | null,
  userId: number | null,
  opts: { clearProposal?: boolean; pricingReview?: boolean; reprice?: boolean; keep?: Pick<VersionRow, "doc" | "pricing"> | null } = {},
): Promise<{ version: VersionRow; computed: Computed }> {
  let doc = reconcileMeasurements(input);
  if (!opts.pricingReview && doc.reviewedJobTerms?.ownerConcession) {
    const {ownerConcession: _priorApproval, ...terms} = doc.reviewedJobTerms;
    doc = {...doc, reviewedJobTerms: terms};
  }
  if (!project.current_version_id) doc = {...doc, projectServices: doc.projectServices ?? newProjectServices(await loadProjectServiceDefaults())};
  // Owner rule (Jared, 29 December 2026): pricing changes must never alter an
  // existing project. A scope that already has a saved price keeps that price
  // and the pricing version it was saved with, unless staff explicitly choose
  // to reprice it. Only a scope with no saved price yet is priced as new work.
  const prior = await currentVersion(project);
  if (opts.reprice) await assertExplicitRepriceAllowed(userId);
  const kept = opts.reprice ? null : opts.keep !== undefined ? opts.keep : prior;
  if (!opts.reprice && kept && !kept.pricing) {
    throw new Error("This saved scope has no saved price. An administrator or owner must reprice it explicitly.");
  }
  const keepSaved = Boolean(kept?.pricing);
  if (!keepSaved) doc = withReleasePricing(doc);
  else if (kept!.doc?.pricingVersion) doc = { ...doc, pricingVersion: kept!.doc.pricingVersion };
  else { const { pricingVersion: _migrated, ...rest } = doc; doc = rest; }
  doc = withoutSizesAsCounts(doc);
  doc = { ...doc, tasks: [...doc.tasks, ...supportingSuggestions(doc, project.service)] };
  const computed = await compute(project, doc);
  const version = await saveVersion({
    projectId: project.id,
    doc,
    pricing: keepSaved ? kept!.pricing! : computed.pricing,
    source,
    note,
    status: computed.readiness.status,
    userId,
    clearProposal: opts.clearProposal,
  });
  if (opts.reprice) {
    await logEvent(project.id, "explicit-reprice", {
      who: userId,
      at: new Date().toISOString(),
      oldRelease: prior?.pricing?.policy?.pricingRelease ?? null,
      newRelease: computed.pricing.policy?.pricingRelease ?? null,
      oldAmount: prior?.pricing?.totals?.basePrice ?? null,
      newAmount: computed.pricing.totals.basePrice,
    }, userId);
  }
  await prefillProject(project, doc);
  return { version, computed };
}

/** Reuse captured client details: fill empty project fields, never overwrite typed ones. */
async function prefillProject(p: ProjectRow, doc: ScopeDoc): Promise<void> {
  const c = doc.client ?? {};
  const fields: Record<string, string> = {};
  const fill = (col: keyof ProjectRow, v: string | null | undefined) => {
    if (v && !p[col]) fields[col] = v;
  };
  fill("client_first_name", c.firstName?.value);
  fill("client_last_name", c.lastName?.value);
  fill("client_email", c.email?.value);
  fill("client_phone", c.phone?.value);
  fill("project_address", c.projectAddress?.value);
  fill("billing_address", c.billingAddress?.value);
  if (Object.keys(fields).length) await updateProjectFields(p.id, fields);
}

export async function currentDoc(project: ProjectRow): Promise<{ version: VersionRow | null; doc: ScopeDoc }> {
  const version = await currentVersion(project);
  return { version, doc: version?.doc ?? {...emptyScope(),projectServices:newProjectServices()} };
}

// ---------------------------------------------------------------------------
// Processing new material
// ---------------------------------------------------------------------------

const TEXT_BUDGET = 400_000;
const MAX_IMAGES = 30;
/** Further batches of photographs are started only this early in a request, so the answer always arrives. */
const PHOTO_BATCH_WINDOW_MS = 120_000;

/** Split a list into batches of at most `size`. */
export function batches<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

/**
 * What the model builds on, and which files it need not open again. While a
 * proposal waits for review its files are not yet "in the scope", so an update
 * made meanwhile continues from the proposal instead of reading the same
 * files a second time and never reaching the rest.
 */
export function continueFrom(current: ScopeDoc | null, pending: Proposal | null): { base: ScopeDoc | null; alreadyRead: Set<number> } {
  if (!current || !pending?.generated || !pending.sourceIds?.length) return { base: current, alreadyRead: new Set() };
  return { base: pending.generated, alreadyRead: new Set(pending.sourceIds) };
}

/** How long one request spends reading pages before handing back so the next request can continue. */
const SHEET_BUDGET_MS = 200_000;

/**
 * Sound to transcribe: a recording, a spoken note, or an audio or video file
 * someone uploaded as a document (a long voice memo, a walkthrough video).
 */
export function isAudioSource(a: { kind: string; file_name?: string | null; mime_type?: string | null }): boolean {
  if (a.kind === "recording") return true;
  return ["note", "document"].includes(a.kind) && classify(a.file_name ?? "", a.mime_type ?? "") === "audio";
}

export async function processProject(projectId: number, userId: number): Promise<{ ok: boolean; message: string; partial?: boolean }> {
  const started = Date.now();
  if (!(await claimProcessing(projectId, "Transcribing recordings"))) {
    return { ok: false, message: "This project is already being processed. It will update when that finishes." };
  }
  try {
    const project = (await getProject(projectId))!;
    const assets = await listAssets(projectId);
    const failures: string[] = [];

    // 1. Transcribe audio that has not been transcribed yet, three parts at a time.
    const pendingAudio = assets.filter((a) => {
      return isAudioSource(a) && !(a.state === "ready" && a.transcript);
    });
    const transcribeOne = async (a: (typeof assets)[number]) => {
      await updateAsset(a.id, { state: "transcribing", error: null });
      try {
        const store = await assetStorage(projectId, a.id);
        const data = await readBytes(store!);
        const t = await transcribe(data, a.file_name ?? "recording.webm", a.mime_type ?? "audio/webm", a.duration_seconds === null ? null : Number(a.duration_seconds));
        await updateAsset(a.id, { state: "ready", transcript: t, duration_seconds: t.duration ?? a.duration_seconds });
      } catch (error) {
        const message = (error as Error).message;
        await updateAsset(a.id, { state: "failed", error: message });
        failures.push(`${a.label || a.file_name}: ${message}`);
      }
    };
    for (let i = 0; i < pendingAudio.length; i += 3) await Promise.all(pendingAudio.slice(i, i + 3).map(transcribeOne));

    // 2. Gather every usable source. Files the model has already read are not
    //    sent again (the current scope carries what they said); all text is.
    await setProjectState(projectId, { processing_state: "running", processing_note: "Building the scope" });
    const { version: current, doc: currentScope } = await currentDoc(project);
    const { base: modelBase, alreadyRead } = continueFrom(current ? currentScope : null, project.pending_proposal);
    const sources: SourceInput[] = [];
    const laterPhotos: SourceInput[] = [];
    const unfinished: string[] = [];
    let stalled = 0;
    let budget = TEXT_BUDGET;
    let images = 0;
    for (const a of await listAssets(projectId)) {
      const base = { assetId: a.id, kind: a.kind, label: a.label || a.file_name || a.kind, createdAt: new Date(a.created_at).toISOString() };
      if (a.transcript && a.state === "ready") {
        const size = a.transcript.text.length;
        if (size > budget && a.used_in_version) continue;
        budget -= size;
        sources.push({ ...base, transcript: { ...a.transcript, duration: a.duration_seconds, offset: a.offset_seconds } });
        continue;
      }
      if (a.kind === "text" && a.body_text) {
        sources.push({ ...base, bodyText: a.body_text });
        continue;
      }
      // A recording that has no transcript yet is not a document to open.
      if (isAudioSource(a)) continue;
      if (["document", "photo", "quote"].includes(a.kind) && !a.used_in_version && !alreadyRead.has(a.id)) {
        const store = await assetStorage(projectId, a.id);
        try {
          const data = await readBytes(store!);
          // A long PDF (a plan set, a specification, a long scope of work) is read page by page.
          if (classify(a.file_name ?? "", a.mime_type ?? "") === "pdf") {
            const pages = await pdfPageCount(data).catch(() => 0);
            if (pages && readsPageByPage(pages, data.length)) {
              const name = a.label || a.file_name || "document";
              const progress = await readSheets({
                assetId: a.id,
                fileName: name,
                data,
                deadline: started + SHEET_BUDGET_MS,
                onProgress: (p) => setProjectState(projectId, { processing_state: "running", processing_note: `Reading page ${Math.min(p.read + 1, p.total)} of ${p.total} of ${name}` }),
              });
              if (!progress.complete && sheetsSettled(progress)) {
                const reason = `${name}: page ${progress.unreadable!.join(", ")} could not be read after two tries and is not in the scope. The other ${progress.read} pages were read.`;
                failures.push(reason);
                await updateAsset(a.id, { error: reason });
              } else if (!progress.complete) {
                const reason = progress.failed && Date.now() <= started + SHEET_BUDGET_MS
                  ? `${name}: ${progress.failed} of ${progress.total} pages could not be read yet.`
                  : `${name}: ${progress.read} of ${progress.total} pages read so far.`;
                unfinished.push(reason);
                await updateAsset(a.id, { error: reason });
                if (progress.failed) stalled += progress.failed;
                continue;
              }
              sources.push({ ...base, prepared: { kind: "text", text: `SHEET NOTES for ${name} (${progress.total} pages, read page by page)\n\n${await sheetNotes(a.id)}` }, bodyText: a.body_text });
              continue;
            }
          }
          const prepared = await prepareForModel(a.file_name ?? "file", a.mime_type ?? "", data);
          if (prepared.kind === "image" && ++images > MAX_IMAGES) {
            // Read after the first batch, thirty at a time, building on what the earlier ones gave.
            laterPhotos.push({ ...base, prepared, bodyText: a.body_text });
            continue;
          }
          if (prepared.kind === "none") {
            // Never counted as read: it stays out of the scope and says so on the file.
            failures.push(prepared.reason);
            await updateAsset(a.id, { state: "failed", error: prepared.reason });
            if (!a.body_text) continue;
          } else if (a.state === "failed") {
            await updateAsset(a.id, { state: "ready", error: null });
          }
          sources.push({ ...base, prepared, bodyText: a.body_text });
        } catch (error) {
          const message = (error as Error).message || "The file could not be read.";
          failures.push(`${a.label || a.file_name}: ${message}`);
          await updateAsset(a.id, { state: "failed", error: message });
        }
      }
    }
    // A long document is still being read: stop here and continue on the next
    // call, so the scope is only built from documents read in full.
    if (unfinished.length) {
      const stuck = stalled > 0 && Date.now() <= started + SHEET_BUDGET_MS;
      return { ok: true, partial: !stuck, message: `${unfinished.join(" ")}${stuck ? " Tap Update scope to try those pages again." : " Still reading."}` };
    }
    if (!sources.length && alreadyRead.size) {
      return { ok: true, message: "Everything added so far is already in the proposed changes waiting for review." };
    }
    if (!sources.length) {
      return { ok: false, message: failures.length ? `Nothing could be read. ${failures.join(" ")}` : "Add a recording, note or file first." };
    }

    const settings = await loadScopeSettings();
    const customerRecords = await query<{ display_name: string; raw: Record<string, unknown> }>(
      `SELECT display_name, raw FROM qbo_customer
        WHERE active AND ($1 <> '' AND display_name ILIKE '%' || $1 || '%' OR $2 <> '' AND raw->'BillAddr'->>'Line1' ILIKE $2 || '%')
        LIMIT 5`,
      [project.client_last_name ?? "", (project.project_address ?? "").split(",")[0].trim()],
    ).catch(() => []);

    const extractInput = {
      project: {
        title: project.title,
        service: project.service,
        finishTier: project.finish_tier,
        client: {
          firstName: project.client_first_name,
          lastName: project.client_last_name,
          email: project.client_email,
          phone: project.client_phone,
          projectAddress: project.project_address,
          billingAddress: project.billing_address,
        },
      },
      current: modelBase,
      sources,
      customerRecords: customerRecords.map((c) => `${c.display_name} ${JSON.stringify({ email: (c.raw as { PrimaryEmailAddr?: { Address?: string } }).PrimaryEmailAddr?.Address, address: (c.raw as { BillAddr?: unknown }).BillAddr })}`),
      productionRateCodes: Object.keys(settings.productionRates),
      property: propertyForPrompt(project.property),
    };
    let raw: unknown;
    try {
      raw = await extractScope(extractInput);
    } catch (error) {
      // A PDF the model cannot open (too many pages, scanned at huge size) must
      // not sink the whole scope: retry once with PDFs as extracted text only.
      if (!sources.some((x) => x.prepared?.kind === "pdf")) throw error;
      raw = await extractScope({
        ...extractInput,
        sources: sources.map((x) => (x.prepared?.kind === "pdf" ? { ...x, prepared: { kind: "text" as const, text: x.prepared.text || "(no readable text in this PDF)" } } : x)),
      });
      failures.push(`PDFs were read as text only (${(error as Error).message.slice(0, 120)})`);
    }
    const normalize = (x: unknown) => normalizeScope(x, { assetIds: assets.map((a) => a.id), validCostCode: (c) => Boolean(costBookEntry(c)) });
    let generated = carryForward(modelBase, normalize(raw));
    const readIds = sources.map((x) => x.assetId);
    // The rest of the photographs, thirty at a time, each batch adding to the scope so far.
    const photoBatches = batches(laterPhotos, MAX_IMAGES);
    let unreadPhotos = 0;
    for (let i = 0; i < photoBatches.length; i++) {
      const batch = photoBatches[i];
      if (Date.now() > started + PHOTO_BATCH_WINDOW_MS) {
        const waiting = photoBatches.slice(i).flat();
        unreadPhotos = waiting.length;
        const reason = `${waiting.length} photo${waiting.length === 1 ? "" : "s"} not read yet: the read stopped before this file. Update the scope to continue.`;
        for (const photo of waiting) await updateAsset(photo.assetId, { error: reason });
        break;
      }
      await setProjectState(projectId, { processing_state: "running", processing_note: `Reading photos ${MAX_IMAGES * (i + 1) + 1} to ${MAX_IMAGES * (i + 1) + batch.length}` });
      try {
        generated = carryForward(generated, normalize(await extractScope({ ...extractInput, current: generated, sources: batch })));
        readIds.push(...batch.map((x) => x.assetId));
      } catch (error) {
        const waiting = photoBatches.slice(i).flat();
        unreadPhotos = waiting.length;
        const reason = `${unreadPhotos} photo${unreadPhotos === 1 ? "" : "s"} were not read yet (${(error as Error).message.slice(0, 120)}).`;
        failures.push(reason);
        for (const photo of waiting) await updateAsset(photo.assetId, { error: reason });
        break;
      }
    }
    // Continuing from a waiting proposal: what a person set on the saved scope since then still wins.
    if (current && alreadyRead.size) generated = carryForward(currentScope, generated);
    // Every line is matched to the cost book and its stated quantity kept (matching.ts).
    const matching = await improveMatches(generated).catch((error) => {
      failures.push(`The second cost book matching pass did not run (${(error as Error).message.slice(0, 120)})`);
      return null;
    });

    let message: string;
    const sourceIds = [...new Set([...alreadyRead, ...readIds])];
    const markUsed = async (versionId: number) => {
      for (const id of sourceIds) await updateAsset(id, { used_in_version: versionId });
    };
    if (!current) {
      const { version, computed } = await commitDoc(project, generated, "generated", "First scope from the project material", userId);
      await markUsed(version.id);
      const need = computed.questions.filter((q) => q.blocking).length;
      message = need ? `Scope ready for review. ${need} detail(s) still needed.` : "Scope ready for review. Nothing else is needed.";
    } else {
      const changes = diffScopes(currentScope, generated);
      const applicable = changes.filter((c) => !c.informational).length;
      if (!changes.length) {
        await setProjectState(projectId, { pending_proposal: null });
        await markUsed(current.id);
        message = "The new material did not change the scope.";
      } else {
        // Files stay "not yet in the scope" until the proposal is accepted or dismissed.
        const proposal: Proposal = { changes, generated, createdAt: new Date().toISOString(), sourceIds };
        await setProjectState(projectId, { pending_proposal: proposal });
        message = applicable ? `${applicable} proposed change(s) to review.` : "No changes to apply. Some differences were noted for review.";
      }
    }
    await logEvent(projectId, "processed", { sources: sources.length, laterPhotos: laterPhotos.length, unreadPhotos, failures, matching }, userId);
    if (unreadPhotos && !failures.some((f) => f.includes("photos were not read yet"))) {
      message = `${message} ${unreadPhotos} more photos are waiting: tap Update scope to read them. Nothing read so far is lost.`;
    }
    return { ok: true, message: failures.length ? `${message} Could not read: ${failures.join(" ")}` : message };
  } catch (error) {
    await logEvent(projectId, "process-failed", { error: (error as Error).message }, userId).catch(() => undefined);
    return { ok: false, message: (error as Error).message };
  } finally {
    await setProjectState(projectId, { processing_state: "idle", processing_note: null });
  }
}

// ---------------------------------------------------------------------------
// Employee actions
// ---------------------------------------------------------------------------

export async function acceptProposal(projectId: number, acceptedIds: string[], userId: number, opts: { reprice?: boolean } = {}): Promise<VersionRow> {
  const project = (await getProject(projectId))!;
  if (!project.pending_proposal) throw new Error("There are no proposed changes.");
  const { doc } = await currentDoc(project);
  const next = applyChanges(doc, project.pending_proposal, acceptedIds);
  const { version } = await commitDoc(project, next, "regenerated", `Accepted ${acceptedIds.length} proposed change(s)`, userId, { clearProposal: true, reprice: opts.reprice === true });
  for (const id of project.pending_proposal.sourceIds ?? []) await updateAsset(id, { used_in_version: version.id });
  await logEvent(projectId, "proposal-accepted", { accepted: acceptedIds.length, of: project.pending_proposal.changes.length }, userId);
  return version;
}

export async function rejectProposal(projectId: number, userId: number): Promise<void> {
  const project = (await getProject(projectId))!;
  if (project.pending_proposal && project.current_version_id) {
    for (const id of project.pending_proposal.sourceIds ?? []) await updateAsset(id, { used_in_version: project.current_version_id });
  }
  await setProjectState(projectId, { pending_proposal: null });
  await logEvent(projectId, "proposal-rejected", null, userId);
}

export type EditOp =
  | { op: "pricing-terms"; terms: ReviewedJobTerms }
  | { op: "project-services"; plan: ProjectServicePlan }
  | { op: "task"; task: ScopeTask }
  | { op: "fixture-supplied"; taskId: string; supplied: boolean }
  | { op: "remove-task"; id: string }
  | { op: "restore-task"; id: string }
  | { op: "measurement"; id: string; value: number | null; unit?: string; label?: string }
  | { op: "list"; field: "goals" | "priorities" | "areas" | "siteConditions" | "access" | "schedule" | "inclusions" | "exclusions" | "assumptions" | "openQuestions"; values: string[] }
  | { op: "summary"; value: string }
  | { op: "restore-version"; versionId: number };

export async function editScope(projectId: number, ops: EditOp[], userId: number, opts: { reprice?: boolean } = {}): Promise<VersionRow> {
  const project = (await getProject(projectId))!;
  let { doc } = await currentDoc(project);
  let restored: VersionRow | null = null;
  let note = "Edited by hand";
  for (const o of ops) {
    switch (o.op) {
      case "pricing-terms": {
        if(!isNetPricingVersion(doc.pricingVersion)) throw new Error("Pricing terms apply to new-policy estimates only.");
        if(await latestEstimate(projectId)) throw new Error("Prepare revised terms on an unissued estimate.");
        doc={...doc,pricingVersion:NET_POLICY_VERSION,reviewedJobTerms:validateReviewedTerms(o.terms)};
        break;
      }
      case "project-services": {
        const estimate=await latestEstimate(projectId);
        const raw=estimate?.qbo_snapshot;
        const gate=estimate?{
          unsent:estimate.txn_status==="Pending"&&estimate.email_status==="NotSet"&&raw?.TxnStatus==="Pending"&&raw?.EmailStatus==="NotSet",
          signed:Boolean(estimate.accepted_by||estimate.accepted_date||raw?.AcceptedBy||raw?.AcceptedDate),
          invoiced:Boolean(estimate.linked_invoice||(Array.isArray(raw?.LinkedTxn)&&raw.LinkedTxn.some(t=>t?.TxnType==="Invoice"))),
        }:null;
        if (!projectServiceHoursEditable(doc.projectServices,gate)) throw new Error("Legacy, sent, signed or invoiced estimates are preserved. Only a new-policy draft or a verified unsent, unsigned estimate allows a draft hour revision.");
        if(o.plan?.version!==doc.projectServices!.version)throw new Error("Editing hours cannot change the project's pricing-policy version.");
        if(o.plan.defaults!==undefined&&canonical(o.plan.defaults)!==canonical(doc.projectServices!.defaults))
          throw new Error("Project default snapshots are frozen. Edit milestone hours instead.");
        doc = {...doc, projectServices:validateProjectServices({...doc.projectServices!,hours:o.plan.hours})};
        note="Revised draft project-service milestone hours; existing QuickBooks estimate unchanged";
        break;
      }
      case "fixture-supplied": {
        const before = doc.tasks.find((t) => t.id === o.taskId);
        if (!before) throw new Error("That line is not on this scope.");
        const task = markEdited(before, { ...before, clientSuppliedFixture: o.supplied === true });
        doc = { ...doc, tasks: doc.tasks.map((t) => (t.id === task.id ? task : t)) };
        note = o.supplied ? "Marked the toilet fixture as owner or client supplied" : "Included the toilet fixture in the price";
        break;
      }
      case "task": {
        const before = doc.tasks.find((t) => t.id === o.task.id);
        const clean = sanitizeTask(o.task, before, (c) => Boolean(costBookEntry(c)), new Set(doc.measurements.map((m) => m.id)));
        const task = markEdited(before, clean);
        doc = { ...doc, tasks: before ? doc.tasks.map((t) => (t.id === task.id ? task : t)) : [...doc.tasks, { ...task, origin: "manual" }] };
        break;
      }
      case "remove-task":
        doc = { ...doc, tasks: doc.tasks.map((t) => (t.id === o.id ? { ...t, dismissed: true, edited: [...new Set([...(t.edited ?? []), "dismissed"])] } : t)) };
        break;
      case "restore-task":
        doc = { ...doc, tasks: doc.tasks.map((t) => (t.id === o.id ? { ...t, dismissed: false, certainty: t.certainty === "suggested" ? "confirmed" : t.certainty } : t)) };
        break;
      case "measurement":
        doc = {
          ...doc,
          measurements: doc.measurements.map((m) =>
            m.id === o.id ? { ...m, value: o.value, unit: o.unit ?? m.unit, label: o.label ?? m.label, status: o.value === null ? "missing" : "confirmed" } : m,
          ),
        };
        break;
      case "list":
        doc = { ...doc, [o.field]: o.values.map((v) => v.trim()).filter(Boolean) };
        break;
      case "summary":
        doc = { ...doc, summary: o.value };
        break;
      case "restore-version": {
        const v = await getVersion(projectId, o.versionId);
        if (!v) throw new Error("That version was not found.");
        doc = v.doc;
        restored = v;
        note = `Restored version ${v.version_no}`;
        break;
      }
    }
  }
  // A restored version brings back its own saved price and release.
  const { version } = await commitDoc(project, doc, ops.some((o) => o.op === "restore-version") ? "restored" : "edited", note, userId, {pricingReview:ops.length === 1 && ops[0].op === "pricing-terms", reprice: opts.reprice === true, ...(restored ? { keep: restored } : {})});
  return version;
}

export async function answerQuestion(input: {
  projectId: number;
  key: string;
  answer: Answer | null;
  defer: boolean;
  assetId: number | null;
  userId: number;
  prompt?: string;
}): Promise<void> {
  const project = (await getProject(input.projectId))!;
  if (input.defer) {
    await saveAnswer(input.projectId, input.key, "deferred", null, null, input.userId);
    return;
  }
  if (!input.answer) throw new Error("Enter an answer, or save it for later.");
  await saveAnswer(input.projectId, input.key, "answered", input.answer, input.assetId, input.userId);
  if (input.key.startsWith("price-age:")) {
    // A one-time acknowledgement, not a scope change. "Not yet" keeps it open.
    // Confirming that prices are current records the answer only. It does not
    // reprice the saved scope; staff reprice explicitly when they choose to.
    return;
  }
  const { doc } = await currentDoc(project);
  // One answer can settle the same quantity on several tasks.
  const also = (await compute(project, doc)).questions.find((q) => q.key === input.key)?.also ?? [];
  let next = applyAnswer(doc, input.key, input.answer);
  for (const key of also) next = applyAnswer(next, key, input.answer);
  await commitDoc(project, next, "answer", input.prompt ? `Answered: ${input.prompt}` : `Answered ${input.key}`, input.userId);
}

/**
 * Owner rule (Jared, 24 November 2026): prices on current jobs are locked in.
 * A saved version priced on an earlier cost book keeps those prices; cost book
 * updates price new work only. Returns the locked pricing, or null when the
 * version was priced on the current book (or has no pricing yet).
 */
export async function lockedPricing(version: Pick<VersionRow, "pricing"> | null | undefined): Promise<PricingResult | null> {
  const pricing = version?.pricing;
  if (!pricing) return null;
  // A version is current only when both the catalog and the approved release
  // (rates and bid rules together) are the ones in force now. Versions saved
  // before releases were recorded are compared on the catalog alone.
  const release = await activeRelease();
  const sameBook = pricing.policy?.costBookVersion === runWithPricing(release, costBookVersion);
  const saved = pricing.policy?.pricingRelease;
  // A version saved before releases were recorded carries no release digest,
  // so it cannot be shown to match the release in force. Treat it as locked.
  if (!saved?.digest) return pricing;
  return sameBook && saved.digest === release.digest ? null : pricing;
}

const OWNER_EMAILS = () => [
  "hello@p5homeco.com",
  process.env.P5_OWNER_NICK_EMAIL?.trim().toLowerCase() ?? "",
  process.env.P5_OWNER_JARED_EMAIL?.trim().toLowerCase() ?? "",
].filter(Boolean);

/** Explicit reprice is limited to an administrator or a configured owner. */
export async function assertExplicitRepriceAllowed(userId: number | null): Promise<void> {
  if (!userId) throw new Error("Only an administrator or owner can reprice a saved scope.");
  const user = await queryOne<{ role: Role; email: string; scopes_only: boolean }>(
    `SELECT role, email, COALESCE((to_jsonb(app_user)->>'scopes_only')::boolean, false) AS scopes_only FROM app_user WHERE id = $1`,
    [userId],
  );
  if (!user || user.scopes_only) throw new Error("Only an administrator or owner can reprice a saved scope.");
  if (can(user.role, "manage_settings") || OWNER_EMAILS().includes(user.email.trim().toLowerCase())) return;
  throw new Error("Only an administrator or owner can reprice a saved scope.");
}

/** Pricing inputs of a scope. A later cost book is not one of them. */
export function scopePriceInputs(doc: ScopeDoc): string {
  return canonical({
    pricingVersion: doc.pricingVersion ?? null,
    handymanAllIn: doc.handymanAllIn ?? false,
    reviewedJobTerms: doc.reviewedJobTerms ?? null,
    projectServices: doc.projectServices ?? null,
    measurements: doc.measurements.map((m) => ({ id: m.id, value: m.value, unit: m.unit, status: m.status })),
    tasks: doc.tasks.map((task) => ({
      id: task.id,
      costCode: task.costCode ?? null,
      quantity: task.quantity ?? null,
      bucket: task.bucket,
      certainty: task.certainty,
      performer: task.performer,
      laborHours: task.laborHours ?? null,
      allowance: task.allowance ?? null,
      quote: task.quote ?? null,
      dismissed: task.dismissed ?? false,
      clientSuppliedFixture: task.clientSuppliedFixture ?? null,
      supervisionProvider: task.supervisionProvider ?? null,
      phase: task.phase,
    })),
  });
}

/**
 * The scope a saved price was computed from. Later versions that kept that
 * same price are skipped, so an edit is compared with the priced scope.
 */
export async function docThatSavedPrice(projectId: number, saved: PricingResult): Promise<ScopeDoc | null> {
  const rows = await query<{ doc: ScopeDoc; pricing: PricingResult | null }>(
    `SELECT doc, pricing FROM scope_version WHERE project_id = $1 ORDER BY version_no ASC`,
    [projectId],
  );
  let priced: ScopeDoc | null = null;
  const key = canonical(saved);
  for (const row of rows) {
    if (row.pricing && canonical(row.pricing) === key) {
      if (!priced) priced = row.doc;
    } else {
      priced = null;
    }
  }
  return priced;
}

/**
 * True only when the scope, answers, service or tier changed after the price
 * was saved. A newer pricing release alone does not set this.
 */
export function savedScopeNeedsReprice(
  saved: PricingResult,
  current: ScopeDoc,
  priced: ScopeDoc | null,
  project: { service: string; finish_tier: string | null },
): boolean {
  const tier = project.finish_tier || "mid";
  if ((saved.policy?.finishTier || "mid") !== tier) return true;
  if (saved.policy?.service && saved.policy.service !== project.service) return true;
  if (!priced) return true;
  return scopePriceInputs(priced) !== scopePriceInputs(current);
}

export const SAVED_PRICE_REPRICE_MESSAGE =
  "The scope changed after this price was saved. An administrator or owner must reprice it explicitly before a new price can be sent.";

/**
 * Re-price after a settings change, a tier or service change. No-op when nothing moved.
 * With respectLock (automatic re-pricing, such as a Pricing setup save), a
 * version priced on an earlier cost book keeps its locked prices.
 */
export async function reprice(projectId: number, userId: number, note: string, opts: { respectLock?: boolean; explicit?: boolean } = {}): Promise<void> {
  const project = (await getProject(projectId))!;
  const { version, doc } = await currentDoc(project);
  if (!version) return;
  // The lock holds by default. Only an explicit staff reprice moves a saved price.
  if (!opts.explicit && version.pricing) return;
  if (!opts.explicit && !version.pricing) {
    throw new Error("This saved scope has no saved price. An administrator or owner must reprice it explicitly.");
  }
  await assertExplicitRepriceAllowed(userId);
  // A site estimate's version holds the customer prices a website gave
  // (leads/site-estimate.ts). There is no scope behind it to price again, so a
  // pricing change must not replace it with an empty one. Once a person builds
  // a scope in the project, that version is theirs and is priced as usual.
  if (version.source === "site-estimate" && !doc.tasks?.length) return;
  const computed = await compute(project, withoutSizesAsCounts(doc));
  if (canonical(computed.pricing) === canonical(version.pricing)) {
    if (computed.readiness.status !== project.scope_status) await setProjectState(projectId, { scope_status: computed.readiness.status });
    // An explicit reprice is audited even when the amount does not move.
    await logEvent(project.id, "explicit-reprice", {
      who: userId,
      at: new Date().toISOString(),
      oldRelease: version.pricing?.policy?.pricingRelease ?? null,
      newRelease: computed.pricing.policy?.pricingRelease ?? null,
      oldAmount: version.pricing?.totals?.basePrice ?? null,
      newAmount: computed.pricing.totals.basePrice,
    }, userId);
    return;
  }
  await commitDoc(project, doc, "repriced", note, userId, { reprice: true });
}
