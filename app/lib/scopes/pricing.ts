/**
 * Turn a scope into estimate lines. Deterministic: same scope, settings and
 * date give the same lines, so a saved version can always be re-derived.
 *
 * Margin policy is the owner's existing one (lib/p5/pricing.ts), not a copy.
 * A scope on the current bid version uses the published release's job-class
 * rule (the same quoteForScope path as the instant estimator): the highest of
 * the net minimum, the category gross-margin price, the visit minimum and a
 * protected price, and net does not go under the release floor. Older scopes
 * still use direct cost x (1 + contingency) / (1 - overhead - profit).
 * Cost book amounts are direct costs; a written quote is a direct cost.
 * P5 labor is billed at the hourly rate as is, never marked up.
 *
 * Duplicate charges are avoided structurally: a bundled cost book line
 * (installed, labor plus disposal, assemblies) never also gets internal
 * labor, and a labor-only cost book line is replaced, not joined, by internal
 * labor when P5's own crew does the work.
 */

import { cabinetSale } from "./cabinet-sales.ts";
import { unitsAgree } from "./matching.ts";
import {
  DEFAULT_FINANCE,
  SERVICE_MATRIX,
  companyAllocation,
  type FinancePolicy,
} from "../../../lib/p5/pricing.ts";
import {qualifiedStock,stockSchedule,directPolicy, MINIMUM_NET_MARGIN, NET_POLICY_VERSION,isNetPricingVersion, quoteForScope, checkFixedQuote, allocatePrice, creditVisitMinimum, defaultJobClass, fixedBookCharge, releasedHandymanHour, releasedProjectServiceRate, releasedJobPolicies, releasedVisitMinimum, residualRate, type JobClass, type NetQuote} from "../../../lib/p5/netPricingPolicy.ts";
import { cabinetSourceNote } from "../../../lib/p5/cabinetSource.ts";
import type { FinishTier } from "../../../lib/p5/priceBook.ts";
import { activePricing } from "../../../lib/p5/pricingContext.ts";
import { pricingReceiptRef } from "../../../lib/p5/pricingReleaseScope.ts";
import { projectServiceLines, projectServiceCode, isSuperintendentCode,projectOverheadCredit,billsInternalLaborInFull,ownerHourCost,trueNet,OWNER_COUNT,OWNER_HOURS_PER_YEAR,PROJECT_OVERHEAD_CREDIT_ID,projectServiceCostBasis,type ProjectServiceBasis } from "../../../lib/p5/projectServices.ts";
import {
  COST_BOOK_REVIEWED_AT,
  COST_BOOK_SOURCE,
  costBookVersion,
  costBookEntry,
  costBookRate,
  itemForEntry,
} from "./costbook.ts";
import type {
  EstimateLine,
  ItemKey,
  Measurement,
  PricingIssue,
  PricingResult,
  ProfitCheck,
  ScopeDoc,
  ScopeSettings,
  ScopeTask,
} from "./types.ts";
import { laborRateFor } from "./types.ts";

export const CONTINGENCY_RATE = 0.1;
/** Cost book line "Trip / material run charge". */
export const TRIP_CHARGE_CODE = "01-01-08";

export type PricingContext = {
  service: string;
  finishTier: FinishTier;
  settings: ScopeSettings;
  /** Keys of one-time acknowledgements recorded through the wizard. */
  acknowledged: Set<string>;
  /** The saved estimator finance policy; the approved default when none is saved. */
  finance?: FinancePolicy;
  now?: Date;
};

const round2 = (n: number) => Math.round(n * 100) / 100;

export function profitRate(service: string): number {
  const matrix = (SERVICE_MATRIX as Record<string, { target: number }>)[service];
  return (matrix ?? SERVICE_MATRIX.remodel).target;
}

export function priceMultiplier(service: string, now = new Date(), finance: FinancePolicy = DEFAULT_FINANCE): {
  multiplier: number;
  overhead: number;
  profit: number;
} {
  let overhead: number;
  try {
    overhead = companyAllocation(finance, now).overhead;
  } catch {
    // A saved policy the estimator itself would reject falls back to the approved default.
    overhead = companyAllocation(DEFAULT_FINANCE, now).overhead;
  }
  const profit = profitRate(service);
  return { multiplier: (1 + CONTINGENCY_RATE) / (1 - overhead - profit), overhead, profit };
}

export function costBookAgeKey(): string {
  return `price-age:${costBookVersion()}`;
}

/** Tasks that count toward pricing at all. */
export function isPriced(task: ScopeTask): boolean {
  if (task.dismissed) return false;
  if (task.bucket !== "approved" && task.bucket !== "optional") return false;
  return task.certainty === "confirmed" || task.certainty === "assumed";
}

type Qty =
  | { state: "missing"; unit: string }
  | { state: "firm" | "estimated"; value: number; unit: string; measurement?: Measurement };

/** Said where a person can act on it: once for the company, or on this job. */
export const COMPANY_COSTS_MESSAGE =
  "Company costs are not confirmed yet (interest, company taxes and where the figures come from). An administrator confirms them once for every job in P5 estimator setup, or reviews this job under Pricing, Review job pricing.";

export function taskQuantity(task: ScopeTask, doc: ScopeDoc, fallbackUnit: string): Qty {
  const q = task.quantity;
  const factor = q?.factor && q.factor > 0 ? q.factor : 1;
  if (q?.measurementId) {
    const m = doc.measurements.find((x) => x.id === q.measurementId);
    // Zero or less is not a quantity anyone measured: ask, never price a $0 or negative line.
    if (!m || m.value === null || !Number.isFinite(m.value) || m.value <= 0) {
      return { state: "missing", unit: m?.unit || q.unit || fallbackUnit };
    }
    return {
      state: m.status === "estimated" ? "estimated" : "firm",
      value: m.value * factor,
      unit: q.unit || m.unit || fallbackUnit,
      measurement: m,
    };
  }
  if (q && typeof q.value === "number" && Number.isFinite(q.value) && q.value > 0) {
    return { state: q.estimated ? "estimated" : "firm", value: q.value * factor, unit: q.unit || fallbackUnit };
  }
  return { state: "missing", unit: q?.unit || fallbackUnit };
}

function laborItem(task: ScopeTask, service: string): ItemKey {
  if (task.phase === "pre-construction") return "Design and Preconstruction Services";
  if (service === "handyman") return "Handyman Service Work";
  return "Direct Labor";
}

/** The short name of the work, with its room: "Kitchen: Install LVP flooring". */
function heading(task: ScopeTask): string {
  const base = task.title.trim();
  return task.area && !base.toLowerCase().includes(task.area.toLowerCase()) ? `${task.area}: ${base}` : base;
}

function description(task: ScopeTask): string {
  const base = (task.description || task.title).trim();
  return task.area && !base.toLowerCase().includes(task.area.toLowerCase()) ? `${task.area}: ${base}` : base;
}

/**
 * Scopes prices on the same release rule as the instant estimator.
 * NET_POLICY_VERSION is the flag that reads the published class table.
 * A stored historical version is brought forward when the scope is priced again.
 */
export function withReleasePricing(doc: ScopeDoc): ScopeDoc {
  if (doc.pricingVersion === NET_POLICY_VERSION) return doc;
  return { ...doc, pricingVersion: NET_POLICY_VERSION };
}

export function priceScope(doc: ScopeDoc, ctx: PricingContext): PricingResult {
  const now = ctx.now ?? new Date();
  const plan=directPolicy(doc.pricingVersion);
  const current=stockSchedule(doc.pricingVersion);
  if (plan && doc.projectServices && (!billsInternalLaborInFull(doc.projectServices) ||
      (current && (doc.projectServices.version!=="project-services-v2" || doc.projectServices.hourlyRate!==releasedProjectServiceRate()))))
    throw new Error("Use the saved release for a legacy service plan.");
  const prior=priceMultiplier(ctx.service,now,ctx.finance);
  const { multiplier, overhead, profit } = plan ? {overhead:plan.remainingOverhead,profit:prior.profit,
    multiplier:(1+CONTINGENCY_RATE)/(1-plan.remainingOverhead-prior.profit)} : prior;
  const settings = ctx.settings;
  const newPolicy = isNetPricingVersion(doc.pricingVersion);
  const inVisit = Boolean(plan && (ctx.service==="handyman" || ctx.service==="re10" || doc.handymanAllIn));
  const laborRate = newPolicy ? (ctx.service === "handyman" || plan && ctx.service==="re10" || doc.handymanAllIn ? releasedHandymanHour() : releasedProjectServiceRate()) : laborRateFor(ctx.service, settings);
  // What an hour of P5 labor costs. Pricing setup's figure when one is entered; otherwise what an owner hour
  // costs (owner, 8 December 2026: owner salary / 2 owners / 2,080 hours), so a job with our own labor is
  // never left without a cost. Older pricing versions keep the unknown cost they were saved with.
  const laborCost: number | null = settings.laborLoadedCost ?? plan?.ownerUnitCost ?? (newPolicy ? ownerHourCost((ctx.finance ?? DEFAULT_FINANCE).ownerSalaryOverheadAnnual ?? 200000) : null);
  const laborCostAssumed = settings.laborLoadedCost === null && laborCost !== null;
  const fixedLines = new Set<string>();
  const visitMinimumIds = new Set<string>();
  const lines: EstimateLine[] = [];
  const issues: PricingIssue[] = [];
  const issue = (i: PricingIssue) => {
    if (!issues.some((x) => x.key === i.key)) issues.push(i);
  };
  const percentTasks: { task: ScopeTask; rate: number; source: string; item: ItemKey }[] = [];
  const tripTaskIds = new Set<string>();

  const sell = (unitCost: number) => round2(unitCost * multiplier);

  const addToiletFixture = (task: ScopeTask, qty: Qty, optional: boolean) => {
    if ((task.costCode ?? "").replace(/^PB-/, "") !== TOILET_REPLACE_CODE || qty.state === "missing") return;
    // The handyman recipe already tells the customer they supply the fixture. A fixture task already on the scope is not added twice.
    const customerSupplies = [...doc.assumptions, ...doc.exclusions].some((line) => /fixtures?[^.]{0,60}supplied by you|products you are supplying/i.test(line));
    if (customerSupplies) return;
    const present = doc.tasks.some((item) => !item.dismissed && [FLOOR_FIXTURE, WALL_FIXTURE].includes((item.costCode ?? "").replace(/^PB-/, "")));
    if (present || lines.some((line) => line.taskId === task.id && line.id.endsWith(":fixture"))) return;
    const code = toiletFixtureCode(task, doc);
    const entry = costBookEntry(code);
    const rate = costBookRate(code, ctx.finishTier, ctx.service);
    if (!entry || !rate) return;
    const quantity = round2(qty.value);
    const supplied = task.clientSuppliedFixture === true;
    const unitCost = supplied ? 0 : rate.amount;
    const unitPrice = supplied ? 0 : sell(rate.amount);
    const name = entry.item;
    lines.push({
      id: `${task.id}:fixture`,
      taskId: task.id,
      phase: task.phase,
      division: entry.division || "22",
      item: itemForEntry(entry, ctx.service),
      title: name,
      description: supplied ? `${name}. ${SUPPLIED_FIXTURE_NOTE}` : name,
      quantity,
      unit: rate.unit,
      unitCost,
      cost: round2(unitCost * quantity),
      unitPrice,
      price: round2(unitPrice * quantity),
      basis: "cost-book",
      source: rate.source,
      bookCode: code,
      optional,
      allowance: false,
      notes: supplied ? [SUPPLIED_FIXTURE_NOTE] : [],
    });
  };

  const pushLabor = (task: ScopeTask, hours: number, basisNote: string) => {
    // Owner rule: the hourly rate is the customer's price. Overhead, reserve
    // and profit are never added to it, on any service.
    const unitPrice = laborRate;
    const unitCost = plan && (task.supervisionProvider==="owner" || isSuperintendentCode(task.costCode??"")) ? plan.ownerUnitCost : laborCost;
    lines.push({
      id: `${task.id}:labor`,
      taskId: task.id,
      phase: task.phase,
      division: task.division,
      item: laborItem(task, ctx.service),
      title: `${heading(task)}, labor`,
      description: `${description(task)} (labor)`,
      quantity: round2(hours),
      unit: "HR",
      unitCost,
      cost: unitCost === null ? null : round2(unitCost * hours),
      unitPrice,
      price: round2(unitPrice * round2(hours)),
      basis: "internal-labor",
      source: `P5 labor at $${unitPrice}/hour, billed as is with no markup; hours: ${basisNote}${laborCostAssumed ? `. Our cost: $${laborCost!.toFixed(2)} an hour, what an owner hour costs, until Pricing setup holds another figure` : ""}`,
      optional: task.bucket === "optional",
      allowance: false,
      laborHours: round2(hours),
      notes: [],
    });
  };

  /** Hours for internal labor on a task, with their basis. Null when unknown. */
  const laborHours = (task: ScopeTask, qty: Qty | null): { hours: number; basis: string; proposed: boolean } | null => {
    const code = task.costCode ?? "";
    const production = settings.productionRates[code];
    if (production && qty && qty.state !== "missing") {
      return {
        hours: qty.value * production.hoursPerUnit,
        basis: `production rate ${production.hoursPerUnit} hr per ${qty.unit}`,
        proposed: false,
      };
    }
    const lh = task.laborHours;
    if (lh && typeof lh.value === "number" && lh.value > 0) {
      return {
        hours: lh.value,
        basis: `${lh.basis === "proposed" ? "proposed" : lh.basis}${lh.note ? `, ${lh.note}` : ""}`,
        proposed: lh.basis === "proposed",
      };
    }
    return null;
  };

  const needLabor = (task: ScopeTask, qty: Qty | null, blocking: boolean) => {
    const h = laborHours(task, qty);
    if (!h) {
      issue({
        key: `hours:${task.id}`,
        taskId: task.id,
        kind: "proposed-hours",
        blocking,
        message: `Labor hours are needed for "${task.title}".`,
      });
      return;
    }
    if (h.proposed) {
      issue({
        key: `hours:${task.id}`,
        taskId: task.id,
        kind: "proposed-hours",
        blocking,
        message: `Proposed ${round2(h.hours)} labor hours for "${task.title}" need review.`,
      });
    }
    pushLabor(task, h.hours, h.basis);
  };

  // Lump-sum material lines whose work is already priced, measured, from the same bundled cost book line.
  const coveredBy = new Map<string, ScopeTask>();
  for (const task of doc.tasks) {
    if (!isPriced(task) || task.quote || task.allowance) continue;
    const entry = costBookEntry(task.costCode);
    const own = task.quantity;
    if (!entry || !entry.bundled || entry.percentage || unitsAgree(entry.uom, "EA")) continue;
    // Either a lump sum of materials, or the labor for the same work given in hours.
    const lumpSum = Boolean(own && !own.measurementId && own.value === 1 && unitsAgree(own.unit, "EA"));
    const hoursOnly = !own?.measurementId && typeof own?.value !== "number" && task.laborHours?.basis === "stated" && (task.laborHours.value ?? 0) > 0;
    if (!lumpSum && !hoursOnly) continue;
    const measured = doc.tasks.find((other) =>
      other.id !== task.id && isPriced(other) && other.bucket === task.bucket && other.costCode === task.costCode &&
      taskQuantity(other, doc, entry.uom).state !== "missing" && unitsAgree(taskQuantity(other, doc, entry.uom).unit, entry.uom));
    if (measured) coveredBy.set(task.id, measured);
  }

  const pricedIds=new Set<string>();
  for (const task of doc.tasks) {
    if (!isPriced(task)) continue;
    if (current) {
      if (!task.id.trim() || pricedIds.has(task.id)) {
        issue({key:"duplicate-task",kind:"company-cost-review",blocking:true,message:"Resolve blank or repeated task IDs before issuing a price."});
        continue;
      }
      pricedIds.add(task.id);
    }
    // Project-wide services are synthesized once after all rooms/scopes.
    const outsideSupervision=task.supervisionProvider==="outside"||
      task.supervisionProvider!=="owner"&&task.performer==="subcontractor"&&Boolean(task.quote);
    if (current && (doc.projectServices || inVisit) && (
      projectServiceCode(task.id) || task.id===PROJECT_OVERHEAD_CREDIT_ID ||
      !outsideSupervision && isSuperintendentCode(task.id) || task.ownerLaborTreatment==="included-in-overhead"
    )) continue;
    if (inVisit && (projectServiceCode(task.costCode??"") || (!outsideSupervision && isSuperintendentCode(task.costCode??""))))
      continue;
    if (doc.projectServices && (projectServiceCode(task.costCode ?? "") ||
      doc.projectServices.version!=="project-services-v1"&&task.ownerLaborTreatment==="included-in-overhead"||
      isSuperintendentCode(task.costCode ?? "")&&(doc.projectServices.version==="project-services-v1"||!outsideSupervision))) continue;
    const blocking = task.bucket === "approved";
    const optional = task.bucket === "optional";
    const entry = costBookEntry(task.costCode);
    const internal = task.performer === "internal";

    // An explicit supplier quote replaces the book's installed assembly.
    // Preserve the original classification on historical pricing releases.
    const cabinet = current && (task.quote || task.allowance)
      ? cabinetSale(ctx.service, task.division, task.title, task.performer === "supplier")
      : null;
    // 1. Allowance: a fixed, approved direct amount.
    if (task.allowance) {
      const item = cabinet ?? (entry ? itemForEntry(entry, ctx.service) : "Other Direct Cost");
      const price = sell(task.allowance.amount);
      lines.push({
        id: `${task.id}:allowance`,
        taskId: task.id,
        phase: task.phase,
        division: task.division,
        item,
        title: `${heading(task)}, allowance`,
        description: `Allowance: ${description(task)}`,
        quantity: 1,
        unit: "LS",
        unitCost: task.allowance.amount,
        cost: task.allowance.amount,
        unitPrice: price,
        price,
        basis: "allowance",
        source: task.allowance.approved ? "Allowance approved by employee" : "Allowance pending approval",
        optional,
        allowance: true,
        notes: [],
      });
      if (!task.allowance.approved) {
        issue({
          key: `allowance:${task.id}`,
          taskId: task.id,
          kind: "allowance-unapproved",
          blocking,
          message: `Allowance for "${task.title}" must be approved.`,
        });
      }
      continue;
    }

    // 2. A written quote replaces the cost book price.
    if (task.quote && task.quote.amount > 0) {
      const item: ItemKey = cabinet ?? (task.performer === "supplier" ? "Project Materials" : entry ? itemForEntry(entry, ctx.service) : "Subcontractor Work");
      const price = sell(task.quote.amount);
      lines.push({
        id: `${task.id}:quote`,
        taskId: task.id,
        phase: task.phase,
        division: task.division,
        item: item === "Direct Labor" ? "Subcontractor Work" : item,
        title: heading(task),
      description: description(task),
        quantity: 1,
        unit: "LS",
        unitCost: task.quote.amount,
        cost: task.quote.amount,
        unitPrice: price,
        price,
        basis: "written-quote",
        source: `Written quote${task.quote.vendor ? ` from ${task.quote.vendor}` : ""}`,
        optional,
        allowance: false,
        notes: [],
      });
      // A supplier quote is material only; P5's crew may still install it.
      if ((internal || task.performer === "supplier") && task.laborHours) needLabor(task, null, blocking);
      continue;
    }

    // 3. No cost book match and no quote.
    if (!entry) {
      if (internal && task.laborHours) {
        needLabor(task, null, blocking);
        if (task.materials?.length) {
          issue({
            key: `price:${task.id}`,
            taskId: task.id,
            kind: "unmatched-item",
            blocking,
            message: `Materials for "${task.title}" have no cost book match or quote.`,
          });
        }
        continue;
      }
      issue({
        key: `price:${task.id}`,
        taskId: task.id,
        kind: "unmatched-item",
        blocking,
        message: `"${task.title}" has no cost book match. Enter a quoted or known amount.`,
      });
      continue;
    }

    // 4. Percentage lines are computed after every other line.
    if (entry.percentage) {
      const rate = costBookRate(entry.code, ctx.finishTier, ctx.service);
      if (rate) percentTasks.push({ task, rate: rate.amount, source: rate.source, item: itemForEntry(entry, ctx.service) });
      continue;
    }

    // Handyman trip charge from the cost book: when a trip charge is set in
    // Pricing setup, that one is used and this task is not charged a second
    // time; otherwise it is priced here and credited below.
    // Owner, 25 November 2026: no trip fee in Ada and Canyon County on new
    // estimates. The visit minimum (about $135, one per dispatch) covers the visit.
    if (ctx.service === "handyman" && entry.code === TRIP_CHARGE_CODE) {
      if (newPolicy || (settings.handymanTripCharge ?? 0) > 0) continue;
      tripTaskIds.add(task.id);
    }

    // 5. Cost book line.
    const rate = costBookRate(entry.code, ctx.finishTier, ctx.service)!;
    let qty = taskQuantity(task, doc, rate.unit);
    const laborOnlyInternal = internal && entry.costType === "Labor Only";
    const linked = task.quantity?.measurementId;
    const measurementKey = linked && doc.measurements.some((m) => m.id === linked) ? `measure:${linked}` : null;

    // P5's crew doing labor-only work is priced by hours alone; a quantity is
    // only needed when an approved production rate turns it into hours.
    if (laborOnlyInternal && !settings.productionRates[entry.code]) {
      needLabor(task, null, blocking);
      continue;
    }
    // A quantity in a different unit than the cost book rate cannot be priced
    // (linear feet against a per-square-foot rate). A count is a count however
    // it is written: one lump sum is one each (unitsAgree in matching.ts).
    let unitMismatch = false;
    if (qty.state !== "missing" && !unitsAgree(qty.unit, rate.unit)) {
      unitMismatch = true;
      qty = { state: "missing", unit: rate.unit };
    }
    // A scope that lists labor and materials on separate lines gives the
    // materials as one lump sum ("Joint compound, tape, screws. Qty 1 LS")
    // and the labor in hours ("Drywall hang and finish labor. 130 HRS") beside
    // the measured line for the same work ("Gypsum board. 6,500 SF"). When the
    // cost book rate is labor and material together and the measured line is
    // priced from it, the materials and the labor are already in that price.
    // Charging them again would double count (found on a real scope, 29
    // November 2026: the drywall labor was billed a second time); asking for
    // a quantity would ask for something the document never had.
    if (qty.state === "missing" && coveredBy.has(task.id)) {
      const by = coveredBy.get(task.id)!;
      issue({
        key: `covered:${task.id}`,
        taskId: task.id,
        kind: "missing-quantity",
        blocking: false,
        message: `"${task.title}" is not priced separately: cost book line ${entry.code} is labor and material together and already prices "${by.title}".`,
      });
      continue;
    }
    // The document gave the work in hours and nothing this line can be measured
    // by ("Demo kitchen cabinets, 3 hours" against a per-foot rate). Hours a
    // source states are a price the company already stands behind: bill them.
    if (qty.state === "missing" && task.laborHours?.basis === "stated" && (task.laborHours.value ?? 0) > 0) {
      pushLabor(task, task.laborHours.value!, `stated in the source; cost book line ${entry.code} is priced per ${rate.unit}`);
      continue;
    }
    if (qty.state === "missing") {
      issue({
        key: measurementKey && !unitMismatch ? measurementKey : `qty:${task.id}`,
        taskId: task.id,
        kind: "missing-quantity",
        blocking,
        message: unitMismatch
          ? `"${task.title}" is priced per ${rate.unit}, but its quantity is in a different unit. Enter it in ${rate.unit}.`
          : `"${task.title}" needs a quantity (${rate.unit}).`,
      });
      continue;
    }
    if (qty.state === "estimated") {
      issue({
        key: measurementKey ?? `qty:${task.id}`,
        taskId: task.id,
        kind: "estimated-quantity",
        blocking,
        message: `The quantity for "${task.title}" is an estimate and must be confirmed.`,
      });
    }

    const notes: string[] = [];
    if (laborOnlyInternal) {
      // P5's crew does the labor this line would have bought: replace it.
      needLabor(task, qty, blocking);
      addToiletFixture(task, qty, optional);
      continue;
    }

    const fixed = newPolicy ? fixedBookCharge(entry.code) : undefined;
    const hours = fixed?.hours;
    const fixedCost = plan && isSuperintendentCode(task.costCode??"") ? plan.ownerUnitCost : laborCost;
    const unitCost = fixed ? (hours !== undefined && fixedCost !== null ? hours * fixedCost : fixed.zeroDirect ? 0 : null) : rate.amount;
    const unitPrice = fixed?.price ?? sell(rate.amount);
    if (fixed) fixedLines.add(task.id + ":main");
    if (fixed?.visitMinimum) visitMinimumIds.add(task.id + ":main");
    const quantity = round2(qty.value);
    if (entry.bundled && internal && task.laborHours?.value) {
      notes.push("Labor is included in this bundled cost book item; internal hours were not added.");
    }
    lines.push({
      id: `${task.id}:main`,
      taskId: task.id,
      phase: task.phase,
      division: task.division,
      item: itemForEntry(entry, ctx.service),
      title: heading(task),
      description: description(task),
      quantity,
      unit: rate.unit,
      unitCost,
      cost: unitCost === null ? null : round2(unitCost * quantity),
      unitPrice,
      price: round2(unitPrice * quantity),
      basis: "cost-book",
      source: rate.source + (qty.state === "estimated" ? " (quantity estimated)" : ""),
      optional,
      allowance: Boolean(entry.allowance),
      notes,
    });
    addToiletFixture(task, qty, optional);
    if (entry.allowance && !task.allowance) {
      issue({
        key: `allowance:${task.id}`,
        taskId: task.id,
        kind: "allowance-unapproved",
        blocking,
        message: `"${task.title}" is priced as a cost book ${entry.allowance.toLowerCase()} and must be approved.`,
      });
    }
    // Material only: P5's crew installs it, so internal labor is added once.
    if (internal && entry.costType === "Material Only") needLabor(task, qty, blocking);
  }

  // Percentage lines: a share of construction direct cost in the base scope.
  const directBase = lines
    .filter((l) => !l.optional && l.phase === "construction")
    .reduce((s, l) => s + (l.cost ?? l.price / multiplier), 0);
  for (const p of percentTasks) {
    const cost = round2(directBase * p.rate);
    const price = round2(cost * multiplier);
    lines.push({
      id: `${p.task.id}:pct`,
      taskId: p.task.id,
      phase: p.task.phase,
      division: p.task.division,
      item: p.item,
      title: heading(p.task),
      description: description(p.task),
      quantity: 1,
      unit: "LS",
      unitCost: cost,
      cost,
      unitPrice: price,
      price,
      basis: "percentage",
      source: `${p.source}: ${round2(p.rate * 100)}% of construction direct cost`,
      optional: p.task.bucket === "optional",
      allowance: false,
      notes: [],
    });
  }

  // Handyman trip charge. Owner rule: the trip charge is shown, then removed
  // from the total when the client moves forward with the work. The estimate
  // is the price of moving forward, so every trip charge on it carries an
  // equal credit and the two net to zero.
  // Owner, 25 November 2026: new estimates carry no trip fee in Ada and Canyon
  // County, so this applies only to estimates priced under the earlier policy.
  if (!newPolicy && ctx.service === "handyman" && lines.some((l) => !l.optional)) {
    const configured = settings.handymanTripCharge ?? 0;
    const tripLine = (id: string, text: string, amount: number, source: string): EstimateLine => ({
      id,
      taskId: "trip-charge",
      phase: "construction",
      division: "01",
      item: "Handyman Service Work",
      description: text,
      quantity: 1,
      unit: "EA",
      unitCost: 0,
      cost: 0,
      unitPrice: amount,
      price: amount,
      basis: "trip-charge",
      source,
      optional: false,
      allowance: false,
      notes: [],
    });
    if (configured > 0) {
      lines.push(tripLine("trip-charge:charge", "Trip charge", configured, "Handyman trip charge from Pricing setup, billed as is"));
    }
    const charged = round2(
      lines.filter((l) => !l.optional && (l.id === "trip-charge:charge" || tripTaskIds.has(l.taskId))).reduce((s, l) => s + l.price, 0),
    );
    if (charged > 0) {
      lines.push(
        tripLine(
          "trip-charge:credit",
          "Trip charge credit, applied because you are moving forward with this work",
          -charged,
          "Owner rule: the trip charge is removed from the total when the client moves forward",
        ),
      );
    }
  }

  let serviceBasis:ProjectServiceBasis|undefined;
  // Pricing Policy: Boise Handyman labor is all-in. "No separate P5 coordination recovery on these jobs."
  const allInHandyman = newPolicy && (ctx.service === "handyman" || plan && ctx.service==="re10" || doc.handymanAllIn === true);
  if (plan && !doc.projectServices && !allInHandyman)
    issue({key:"owner-hours",kind:"company-cost-review",blocking:true,message:"Confirm owner hours before issuing a price."});
  if (doc.projectServices && !allInHandyman && lines.some(l => !l.optional && l.basis !== "trip-charge")) {
    const ordinary = lines.filter(l => !l.optional && l.basis !== "trip-charge");
    const byTask=new Map<string,typeof ordinary>();
    for(const line of ordinary)byTask.set(line.taskId,[...(byTask.get(line.taskId)??[]),line]);
    const oldServicePolicy=doc.projectServices.version==="project-services-v1";
    serviceBasis=oldServicePolicy?{outsideDirectCost:ordinary.reduce((n,l)=>n+(l.cost??l.price/multiplier),0)}:projectServiceCostBasis([...byTask].map(([id,taskLines])=>{
      const task=doc.tasks.find(t=>t.id===id);
      const entry=costBookEntry(task?.costCode);
      return {cost:taskLines.reduce((n,l)=>n+(l.cost??l.price/multiplier),0),tax:task?.quote?.tax,
        excluded:Boolean(task?.ownerLaborTreatment||task?.supervisionProvider==="owner"||
          task?.allowance&&isSuperintendentCode(task.costCode??"")||
          entry?.percentage&&/\b(overhead|profit|tax(?:es)?)\b/i.test(entry.item)),
        milestone:task?.milestone??(taskLines.every(l=>l.phase===taskLines[0].phase)?
          (taskLines[0].phase==="pre-construction"?"planning":"delivery"):undefined)};
    }));
    const count = new Set(ordinary.map(l => l.taskId)).size;
    const services=projectServiceLines(doc.projectServices,serviceBasis.outsideDirectCost,count,serviceBasis.milestoneOutsideCosts);
    const credit=billsInternalLaborInFull(doc.projectServices)?0:projectOverheadCredit(services.reduce((n,s)=>n+s.price,0),ordinary.reduce((n,l)=>n+l.price,0),overhead,
      (ctx.finance??DEFAULT_FINANCE).annualOverhead,oldServicePolicy?(ctx.finance??DEFAULT_FINANCE).annualOverhead:(ctx.finance??DEFAULT_FINANCE).ownerSalaryOverheadAnnual??200000);
    // Our own hours carry what they cost us (owner, 8 December 2026). Historical plans with a credit keep $0.
    const ownerSalary=(ctx.finance??DEFAULT_FINANCE).ownerSalaryOverheadAnnual??200000;
    const hourCost=plan?.ownerUnitCost??(billsInternalLaborInFull(doc.projectServices)?ownerHourCost(ownerSalary):0);
    const costWords=plan?" The release includes direct owner hours once. Only remaining company expenses belong in overhead.":hourCost>0?` Our cost: owner salary $${(ownerSalary/OWNER_COUNT).toLocaleString("en-US")} a year / ${OWNER_HOURS_PER_YEAR.toLocaleString("en-US")} hours = $${hourCost.toFixed(2)} an hour. Overhead on this job leaves owner salaries out, so they are counted once.`:
      " Salary cost remains in the existing overhead budget, not a second direct cost.";
    for (const service of services) {
      lines.push({
        id: service.code, taskId: service.code,...(!oldServicePolicy?{sku:service.code}:{}),phase: "construction", division: "01",
        item: "Direct Labor", title: service.description, description: service.description,
        quantity: service.quantity, unit: "HR", unitCost: hourCost, cost: round2(service.quantity*hourCost),
        unitPrice: service.unitPrice, price: service.price, basis: "project-service",
        source: service.source + costWords,
        optional: false, allowance: true, laborHours: service.quantity, notes: [service.source],
      });
    }
    if(credit>0) lines.push({
      id:PROJECT_OVERHEAD_CREDIT_ID,taskId:PROJECT_OVERHEAD_CREDIT_ID,phase:"construction",division:"01",
      item:"Direct Labor",title:"Existing overhead recovery credit",description:"Project coordination allowance adjustment",
      quantity:1,unit:"LS",unitCost:0,cost:0,unitPrice:-credit,price:-credit,basis:"project-service-credit",
      source:oldServicePolicy?"One project-wide credit, up to existing overhead recovery, avoids funding the same project-service labor twice.":
        "One project-wide credit against documented owner-salary recovery only; non-salary overhead remains funded. Duplicate owner allowances are replaced, not credited a second time; distinct outside supervision remains chargeable.",
      optional:false,allowance:false,laborHours:0,notes:[],
    });
  }

  // Cost book age.
  const ageDays = (now.getTime() - Date.parse(COST_BOOK_REVIEWED_AT)) / 86_400_000;
  if (ageDays > settings.priceMaxAgeDays && lines.some((l) => l.basis === "cost-book") && !ctx.acknowledged.has(costBookAgeKey())) {
    issue({
      key: costBookAgeKey(),
      kind: "outdated-price",
      blocking: true,
      message: `The cost book was last imported ${COST_BOOK_REVIEWED_AT}, more than ${settings.priceMaxAgeDays} days ago.`,
    });
  }

  const base = lines.filter((l) => !l.optional);
  const fixedLine = (line: EstimateLine) => fixedLines.has(line.id) || ["internal-labor", "trip-charge", "project-service", "project-service-credit"].includes(line.basis);
  if (visitMinimumIds.size) {
    const amounts = base.map(line => fixedLine(line) ? line.price : undefined);
    const indexes = base.flatMap((line, index) => visitMinimumIds.has(line.id) ? [index] : []);
    creditVisitMinimum(amounts, indexes);
    for (const index of indexes) {
      const line = base[index];
      line.price = amounts[index] ?? 0;
      line.unitPrice = line.price / line.quantity;
    }
  }
  const baseCostKnown = base.every((l) => l.cost !== null);
  let basePrice = round2(base.reduce((s, l) => s + l.price, 0));
  const baseCost = baseCostKnown ? round2(base.reduce((s, l) => s + (l.cost ?? 0), 0)) : null;
  // Historical releases excluded role labor from pricing. A direct release includes each role once.
  const ownerLines = base.filter((l) => l.basis === "project-service" && (l.cost ?? 0) > 0);
  const ownerLaborCost = round2(ownerLines.reduce((s, l) => s + (l.cost ?? 0), 0));
  const pricedCost = plan ? baseCost : baseCost === null ? null : round2(baseCost - ownerLaborCost);

  // What stops cost and margin from being known, in plain counts.
  // Every line whose cost is null counts, including P5 labor. A $0 project
  // service does not: that salary sits in overhead on purpose.
  const unknown = base.filter((l) => l.cost === null);
  const costGaps = {
    laborHours: round2(unknown.filter((l) => l.basis === "internal-labor").reduce((s, l) => s + (l.laborHours ?? l.quantity), 0)),
    lines: unknown.length,
  };

  // Where the money goes: direct cost, overhead, the reserve, and what is left.
  let economics: NetQuote | undefined;
  const stockRequest=current && doc.reviewedJobTerms?.jobClass==="builder-cabinets";
  const scopeText = [doc.summary, ...doc.siteConditions, ...doc.goals,...(stockRequest?doc.inclusions??[]:[])].join(" ");
  const uniqueStockTasks = new Set(doc.tasks.map(task=>task.id)).size===doc.tasks.length;
  const stockLines=doc.projectServices && ctx.service==="cabinet-product" && uniqueStockTasks && !allInHandyman
    ? base.filter(l=>l.basis!=="project-service").map(line=>{
        const task=doc.tasks.find(t=>t.id===line.taskId);
        return {code:task?.costCode,text:[task?.title,task?.description,task?.notes].join(" "),cost:line.cost??0,
          written:Boolean(line.basis==="written-quote" && task?.quote && task.quote.amount>0 && !task.allowance &&
            !task.dismissed && task.performer!=="internal" && !task.laborHours)};
      }) : [];
  const stock=qualifiedStock(ctx.service,doc.reviewedJobTerms,stockLines,scopeText,doc.pricingVersion);
  const reserveRate=stock ? 0 : CONTINGENCY_RATE;
  const reserve = round2(base.filter(line => !fixedLine(line)).reduce((sum, line) => sum + (line.cost ?? 0) * reserveRate, 0));
  if (newPolicy && basePrice > 0 && pricedCost !== null) {
    const flexible = base.filter(line => !fixedLine(line));
    const fixedTotal = round2(base.filter(fixedLine).reduce((sum, line) => sum + line.price, 0));
    const minimum = ctx.service === "handyman" || (doc.pricingVersion === NET_POLICY_VERSION && ctx.service === "re10") ? releasedVisitMinimum() : 0;
    const residual = residualRate(ctx.finance ?? DEFAULT_FINANCE, overhead);
    if (!residual.confirmed && !doc.reviewedJobTerms) {
      issue({key:"net-cost-review", kind:"company-cost-review", blocking:true, message:COMPANY_COSTS_MESSAGE});
    }
    const ordinary = quoteForScope(ctx.service, scopeText, [], pricedCost + reserve, residual.rate, fixedTotal, plan?0:basePrice, doc.reviewedJobTerms, undefined, doc.pricingVersion, stockLines);
    if (stockSchedule(doc.pricingVersion) && doc.reviewedJobTerms?.jobClass==="builder-cabinets" && ordinary.jobClass==="retail-cabinets") {
      issue({key:"stock-review", kind:"company-cost-review", blocking:true, message:"Retail pricing applies. Check stock-only scope, written dealer quote, hours, payment and eligibility."});
    }
    if (ordinary.jobClass === "protected" && !doc.reviewedJobTerms?.approvedSameScopePrice) {
      issue({key:"protected-price-review", kind:"company-cost-review", blocking:true, message:"Record the owner-approved price for this scope before issuing a firm proposal."});
    }
    const subtotal = flexible.length ? ordinary.price : basePrice;
    const visitBalance = Math.max(0,minimum - subtotal);
    if (visitBalance) {
      const line:EstimateLine={id:"gmin:charge",taskId:"gmin",phase:"construction",division:"01",item:"Handyman Service Work",
        description:"Balance to the minimum service charge",quantity:1,unit:"EA",unitCost:0,cost:0,unitPrice:visitBalance,price:visitBalance,
        basis:"cost-book",source:"One minimum charge for the visit",optional:false,allowance:false,notes:[]};
      base.push(line);lines.push(line);basePrice=round2(basePrice+visitBalance);
    }
    economics = visitBalance ? quoteForScope(ctx.service,scopeText,[],pricedCost+reserve,residual.rate,minimum,plan?0:basePrice,doc.reviewedJobTerms,undefined,doc.pricingVersion,stockLines) : ordinary;
    if (flexible.some(line => line.price > 0)) {
      const amounts = allocatePrice(economics.price - fixedTotal - visitBalance, flexible.map(line => line.price));
      flexible.forEach((line, index) => {
        line.price = amounts[index];
        line.unitPrice = line.price / line.quantity;
      });
      basePrice = economics.price;
    } else {
      const fixed=checkFixedQuote(economics,basePrice);
      if(!fixed.meets || basePrice<minimum || basePrice<(doc.reviewedJobTerms?.approvedSameScopePrice??0))
        issue({key:"fixed-net-floor", kind:"missing-price", blocking:true, message:"The agreed service price cannot cover the required margins and visit minimum. Review costs and scope before quoting."});
      economics=fixed.quote;
    }
  }
  if (newPolicy && baseCost === null) {
    const missing = base.filter((l) => l.cost === null);
    const names = missing.map((l) => l.title || l.description);
    issue({
      key: "unknown-direct-cost",
      kind: "missing-price",
      blocking: true,
      lineIds: missing.map((l) => l.id),
      message: names.length
        ? `Enter the actual loaded labor or supplier cost before quoting a fixed-rate service. Still missing on: ${names.join("; ")}.`
        : "Enter the actual loaded labor or supplier cost before quoting a fixed-rate service.",
    });
  }
  const classPolicy = newPolicy ? classPolicyFor(doc, ctx, economics, overhead) : undefined;
  let profitCheck: ProfitCheck | null = null;
  let pricedBasis: { grossMargin: number; netMargin: number } | null = null;
  if (baseCost !== null && pricedCost !== null && basePrice > 0) {
    const serviceRecovery = base.filter(l => l.basis === "project-service"||l.basis==="project-service-credit").reduce((n, l) => n + l.price, 0);
    // Check the same direct costs and residual allocation used to set the selling price.
    const pricedOverhead = economics ? round2(basePrice * economics.otherCostRate + economics.otherCostDollars) : round2((basePrice - serviceRecovery) * overhead + serviceRecovery);
    pricedBasis = {
      grossMargin: Math.round(((basePrice - pricedCost - (plan?reserve:0)) / basePrice) * 10000) / 10000,
      netMargin: Math.round(((basePrice - pricedCost - pricedOverhead - reserve) / basePrice) * 10000) / 10000,
    };
    // What the job really leaves (owner, 8 December 2026): our hours at their cost, and overhead without
    // the owner salaries those hours already carry. With no costed hours this is the priced figure.
    const finance = ctx.finance ?? DEFAULT_FINANCE;
    const real = ownerLaborCost > 0
      ? trueNet({ price: basePrice, outsideCost: plan ? pricedCost-ownerLaborCost : pricedCost, reserve, ownerLabor: ownerLaborCost,
          companyRate: economics ? economics.otherCostRate : overhead, companyDollars: economics?.otherCostDollars ?? 0,
          overheadRate: plan?0:overhead, annualOverhead: finance.annualOverhead, ownerSalaryOverheadAnnual: finance.ownerSalaryOverheadAnnual ?? 200000 })
      : null;
    const grossProfit = plan ? round2(basePrice-baseCost-reserve) : real ? real.grossProfit : round2(basePrice - baseCost);
    const overheadShare = real ? real.overhead : pricedOverhead;
    // Only marked-up lines carry the reserve; P5 labor and the trip charge are billed as is.
    const target = economics?.netTarget ?? profit;
    const netProfit = real ? real.netProfit : round2(grossProfit - overheadShare - (plan?0:reserve));
    const netMargin = Math.round((netProfit / basePrice) * 10000) / 10000;
    const notes: string[] = [];
    // The target is what the company keeps after every cost, all owner pay included, so the job is judged on that.
    const judged = real ? real.marginAfterAllOwnerPay : netMargin;
    const status: ProfitCheck["status"] =
      judged + 1e-9 >= target * 2 ? "high" : judged + 1e-9 >= target ? "on-target" : judged >= target / 2 ? "thin" : "below";
    if (laborCost !== null && laborCost >= laborRate) {
      notes.push(`P5 labor costs $${laborCost}/hour and is billed at $${laborRate}/hour, so every labor hour loses money.`);
    }
    const underwater = base.filter((l) => l.cost !== null && l.price < (l.cost ?? 0) && l.basis !== "trip-charge");
    if (underwater.length) notes.push(`${underwater.length} line${underwater.length === 1 ? " is" : "s are"} priced below cost: ${underwater.slice(0, 3).map((l) => l.description).join("; ")}.`);
    if (status === "below" || status === "thin") {
      // The price that would return the target profit with the same costs.
      const needed = economics?.price ?? round2((pricedCost + reserve) / (1 - overhead - profit));
      if (needed > basePrice) notes.push(`To reach the ${Math.round(target * 100)}% profit target with these costs the base estimate would need to be about $${needed.toLocaleString("en-US", { maximumFractionDigits: 0 })}.`);
    }
    // Internal only (owner, 5 December 2026): cabinetry not yet on a ProCraft quote.
    const cabinetNote = cabinetSourceNote(base.map((l) => ({ code: doc.tasks.find((t) => t.id === l.taskId)?.costCode ?? null, text: l.description })));
    if (cabinetNote) notes.push(cabinetNote);
    if (status === "high") notes.push("Profit is more than double the target. Check the price against what the market will bear before sending.");
    if (real && plan) {
      notes.unshift(`Direct owner labor is included once at $${plan.ownerUnitCost.toFixed(2)} per hour. Service charges are part of the total. Remaining overhead is included once.`);
    } else if (real) {
      const hours = round2(ownerLines.reduce((n, l) => n + l.quantity, 0));
      notes.unshift(`Our own hours: ${hours} at $${(ownerLines[0].unitCost ?? 0).toFixed(2)} an hour cost $${ownerLaborCost.toLocaleString("en-US", { minimumFractionDigits: 2 })} and are billed at $${round2(serviceRecovery).toLocaleString("en-US", { minimumFractionDigits: 2 })}. Overhead here leaves owner salaries out, because these hours already carry them. The price was set the same way as before and has not changed.`);
      notes.splice(1, 0, `The two owner salaries are paid whether or not the hours are billed. These hours carry $${ownerLaborCost.toLocaleString("en-US", { minimumFractionDigits: 2 })} of them; the rest of this job's share is $${real.ownerPayNotOnJob.toLocaleString("en-US", { minimumFractionDigits: 2 })}. After all owner pay this job leaves $${real.netAfterAllOwnerPay.toLocaleString("en-US", { minimumFractionDigits: 2 })} (${(real.marginAfterAllOwnerPay * 100).toFixed(1)}% of the price).`);
    }
    profitCheck = { grossProfit, overhead: overheadShare, reserve, netProfit, netMargin, targetNetMargin: target, status, notes,
      ...(real ? { overheadRate: Math.round(real.overheadRate * 10000) / 10000, ownerLabor: { hours: round2(ownerLines.reduce((n, l) => n + l.quantity, 0)), cost: ownerLaborCost, billed: round2(serviceRecovery),
        notOnJob: real.ownerPayNotOnJob, netAfterAllOwnerPay: real.netAfterAllOwnerPay, marginAfterAllOwnerPay: real.marginAfterAllOwnerPay } } : {}) };
  }

  return {
    ...(economics?{netPricing:economics}:{}),
    ...(serviceBasis?{projectServiceBasis:serviceBasis}:{}),
    lines,
    issues,
    totals: {
      costGaps,
      profit: profitCheck,
      ...(pricedBasis ? { pricedBasis } : {}),
      baseCost,
      basePrice,
      optionalPrice: round2(lines.filter((l) => l.optional).reduce((s, l) => s + l.price, 0)),
      margin: baseCost !== null && basePrice > 0 ? Math.round(((basePrice - baseCost - (plan?reserve:0)) / basePrice) * 10000) / 10000 : null,
      laborHours: round2(base.reduce((s, l) => s + (l.laborHours ?? 0), 0)),
    },
    policy: {
      overheadRate: classPolicy?.overheadRate ?? overhead,
      profitRate: classPolicy?.profitRate ?? profit,
      contingencyRate: reserveRate,
      ...(classPolicy ? {
        jobClass: classPolicy.jobClass,
        jobClassLabel: classPolicy.jobClassLabel,
        grossTarget: classPolicy.grossTarget,
        minimumNet: classPolicy.minimumNet,
        policyApplied: classPolicy.policyApplied,
        ...(plan ? {directOwnerCosts:true} : {}),
        ...(stockSchedule(doc.pricingVersion)?{stockSupplyReview:true}:{}),
      } : {}),
      laborRate,
      finishTier: ctx.finishTier,
      service: ctx.service,
      costBookSource: COST_BOOK_SOURCE,
      costBookVersion: costBookVersion(),
      pricingRelease: pricingReceiptRef(),
    },
  };
}

const JOB_CLASS_LABEL: Record<JobClass, string> = {
  "builder-cabinets": "Builder cabinets",
  "retail-cabinets": "Retail cabinets",
  "installed-cabinets": "Installed cabinets",
  "same-layout-kitchen": "Same-layout kitchen",
  "standard-remodel": "Bathroom or light remodel",
  "complex-remodel": "Structural kitchen or whole-home remodel",
  "short-service": "Short service",
  "simple-addition": "Simple addition",
  "verified-conversion": "Verified conversion",
  "protected": "Protected price",
};

function releaseMinimumNet(): number {
  return activePricing()?.snapshot.rules.minimumNetMargin ?? MINIMUM_NET_MARGIN;
}

/** The class row the release would apply, even when a missing cost has not set the price yet. */
function classPolicyFor(doc: ScopeDoc, ctx: PricingContext, economics: NetQuote | undefined, overhead: number) {
  const scopeText = [doc.summary, ...doc.siteConditions, ...doc.goals].join(" ");
  const jobClass = (economics?.jobClass ?? doc.reviewedJobTerms?.jobClass ?? defaultJobClass(ctx.service, scopeText)) as JobClass;
  const rule = releasedJobPolicies()[jobClass];
  const residual = residualRate(ctx.finance ?? DEFAULT_FINANCE, overhead);
  return {
    jobClass,
    jobClassLabel: JOB_CLASS_LABEL[jobClass],
    overheadRate: economics?.otherCostRate ?? residual.rate,
    profitRate: economics?.netTarget ?? rule[2],
    grossTarget: economics?.grossTarget ?? rule[0],
    minimumNet: stockSchedule(doc.pricingVersion) && economics?.jobClass==="builder-cabinets" ? rule[2] : releaseMinimumNet(),
    policyApplied: Boolean(economics),
  };
}

const TOILET_REPLACE_CODE = "22-42-01";
const FLOOR_FIXTURE = "22-41-01";
const WALL_FIXTURE = "22-41-02";
const SUPPLIED_FIXTURE_NOTE = "Owner/client-supplied fixture.";
const WALL_HUNG = /wall[-\s]?hung|wall[-\s]?mounted toilet|in-wall carrier/i;

/** The fixture that belongs beside a toilet replacement. Wall-hung only when the scope says so. */
export function toiletFixtureCode(task: ScopeTask, doc: ScopeDoc): string {
  const local = [task.title, task.description, task.notes, ...(task.evidence ?? []).map((item) => item.quote)].filter(Boolean).join(" ");
  if (WALL_HUNG.test(local)) return WALL_FIXTURE;
  const scope = [doc.summary, ...doc.goals, ...doc.siteConditions, ...doc.assumptions, ...doc.inclusions, ...doc.tasks.flatMap((item) => [item.title, item.description, item.notes])].filter(Boolean).join(" ");
  return WALL_HUNG.test(scope) ? WALL_FIXTURE : FLOOR_FIXTURE;
}

