/**
 * Guided estimator: shared vocabulary.
 *
 * Pure types and tiny helpers only. The browser imports this file, so nothing
 * here may import the cost book, pricing policy or any server module.
 *
 * The estimator has no pricing of its own. A customer's selections are
 * compiled into the same scope document the internal scope platform uses
 * (app/lib/scopes), and that platform's engine prices it from the owner's
 * cost book. See compile.ts and price.ts.
 */

export type BrandId = "p5" | "remodeling" | "construction" | "handyman" | "cabinet" | "adu";

export type Tier = "builder" | "mid" | "high" | "luxury";

/**
 * What kind of number the customer is looking at.
 *  quote        fixed price for the listed work, standard conditions
 *  preliminary  itemized from typical dimensions, confirmed at a site visit
 *  budgetary    priced from a whole-project rate, for planning only
 */
export type EstimateClass = "quote" | "preliminary" | "budgetary";

export type Option = {
  id: string;
  label: string;
  hint?: string;
  /** Path under /estimator/img, without extension. */
  image?: string;
};

/** Conditions are data, never functions, so a flow can be stored and edited centrally. */
export type Cond = { q: string; in: string[] } | { q: string; notIn: string[] };

type QuestionBase = { id: string; prompt: string; help?: string; showIf?: Cond[] };

export type ChoiceQuestion = QuestionBase & { kind: "choice"; options: Option[]; default: string };

export type NumberQuestion = QuestionBase & {
  kind: "number";
  unit: string;
  min: number;
  max: number;
  step: number;
  default: number;
  /** Quick picks shown as chips above the stepper. */
  presets?: number[];
  /** Prefill from the property record when it is available. */
  prefill?: "homeSqft";
};

export type TaskOption = { id: string; label: string; hint?: string; group: string; max: number };

/** A menu of small jobs, each with a count. */
export type TasksQuestion = QuestionBase & { kind: "tasks"; options: TaskOption[] };

export type Question = ChoiceQuestion | NumberQuestion | TasksQuestion;

export type AnswerValue = string | number | Record<string, number>;
export type Answers = Record<string, AnswerValue>;

export type ProjectFlow = {
  id: string;
  /** Trade id from TRADES in flows.ts: the first question the customer answers. */
  group: string;
  title: string;
  blurb: string;
  image: string;
  /** Key into the owner's service matrix (lib/p5/pricing.ts). */
  service: string;
  estimateClass: EstimateClass;
  /** Whether the finish-level step applies. */
  usesFinish: boolean;
  questions: Question[];
};

/**
 * Property facts, each kept apart by where it came from. A public record is
 * never treated as a measurement, and nothing here is ever inferred: a field
 * the source did not publish stays empty.
 */
export type PropertyFacts = {
  /** Who supplied the record, in plain words. */
  source: string;
  county?: string | null;
  parcel?: string | null;
  jurisdiction?: string | null;
  permittingAuthority?: string | null;
  zoning?: string | null;
  subdivision?: string | null;
  lotAcres?: number | null;
  /** Building facts. County parcel layers do not publish these; a property-data service may. */
  buildingSource?: string | null;
  livingSqft?: number | null;
  yearBuilt?: number | null;
  stories?: number | null;
  garageSpaces?: number | null;
  bedrooms?: number | null;
  bathrooms?: number | null;
  hasBasement?: boolean | null;
  /** Set when the customer tapped "That is right" or corrected a value. */
  confirmed?: boolean;
};

export type Contact = {
  firstName: string;
  lastName: string;
  email: string;
  phone: string;
  marketingConsent: boolean;
};

export type Submission = {
  brand: BrandId;
  project: string;
  tier: Tier;
  answers: Answers;
  address: string | null;
  property: PropertyFacts | null;
  contact: Contact;
  /** Browser-generated id, so a retry or double tap is one estimate. */
  clientKey: string;
  attribution: Record<string, string>;
  /** Milliseconds from the first selection to submit, for the 60-second target. */
  elapsedMs: number | null;
};

// ---------------------------------------------------------------------------
// What the customer is allowed to see. Built on the server from the priced
// estimate; it has no field that can carry a cost, a margin or a cost code.
//
// Scope and one total (owner decision, 16 November 2026). The customer sees
// the full scope of work organized by division and ONE price range for the
// whole project. No line, unit or division carries a price: the estimate is a
// complete scope of work, not a menu of separately priced tasks. The team's
// itemized pricing lives in the internal report, the team email, the scope
// platform and QuickBooks.
// ---------------------------------------------------------------------------

export type CustomerItem = { text: string; quantity: number; unit: string; allowance: boolean };

export type CustomerDivision = {
  /** Two-digit division number from the cost book, which follows CSI MasterFormat numbering. */
  code: string;
  name: string;
  items: CustomerItem[];
};

/**
 * "Understanding your estimate". Every entry is produced from the priced
 * scope (see narrative.ts), never written freehand, so it cannot describe
 * work the estimate does not contain.
 */
export type EstimateGuide = {
  /**
   * Short notes shown under the range: what the price assumes about design,
   * engineering and permits, and how handyman labor is billed. Absent on
   * estimates saved before 21 November 2026.
   */
  rangeNotes?: string[];
  overview: string[];
  included: { division: string; items: string[] }[];
  outcome: string[];
  assumptions: string[];
  excluded: string[];
  undetermined: string[];
  verification: string[];
  costDrivers: string[];
  disclaimer: string[];
};

export type CustomerEstimate = {
  token: string;
  /** Short reference the customer and the team can both quote. */
  estimateNumber: string;
  brandName: string;
  projectName: string;
  address: string | null;
  summary: string[];
  estimateClass: EstimateClass;
  classLabel: string;
  classStatement: string;
  /** The only price the customer sees: one range for the whole project. Null while the estimate is with the team for review. */
  range: { low: number; high: number } | null;
  /** The scope of work by division. No prices. */
  divisions: CustomerDivision[];
  /** Set when the project is priced as a whole rather than line by line. Absent on older estimates. */
  divisionNote?: string | null;
  guide: EstimateGuide;
  /** Kept at the top level for the team report. Same lists as in the guide. */
  assumptions: string[];
  exclusions: string[];
  nextSteps: string[];
  officialCopy: "sending" | "after-review";
  createdAt: string;
};

/** Said under the divisions when a project is priced as a whole. It names no amount for any part of the work. */
export const WHOLE_PROJECT_NOTE =
  "This project is priced as a whole. The work below is organized by construction division so you can see what the price covers. The divisions are not priced separately.";

/** A typed size stays as entered when it is inside the limits. Only a value past either limit moves, and it moves to that limit. */
export function clampNumber(n: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, n));
}

/** "1 item" or "2 items". */
export function countWords(n: number, singular: string, plural: string): string {
  return `${n} ${n === 1 ? singular : plural}`;
}

/** How a counted list of small jobs reads: one item and one kind stay singular. */
export function jobCountPhrase(items: number, kinds: number): string {
  return `${countWords(items, "item", "items")} across ${countWords(kinds, "kind of job", "kinds of job")}`;
}

function pluralWord(word: string): boolean {
  return /s$/i.test(word) && !/ss$/i.test(word);
}

/**
 * "a kitchen remodel", "an accessory dwelling unit". A title that is already
 * plural ("Repairs and small jobs", "Kitchen cabinets") takes no article.
 */
export function withArticle(title: string): string {
  const text = title.charAt(0).toLowerCase() + title.slice(1);
  const words = text.split(/\s+/).filter(Boolean);
  if (pluralWord(words[0] ?? "") || pluralWord(words[words.length - 1] ?? "")) return text;
  return `${/^[aeiou]/i.test(text) ? "an" : "a"} ${text}`;
}

/** Older saved sentences still name the internal book or use a stiff plural. The page reads the current words. */
function plainCustomerText(sentence: string): string {
  if (/division amounts|priced as a whole from our cost book/i.test(sentence)) return WHOLE_PROJECT_NOTE;
  return sentence
    .replace(/ from our cost book/gi, "")
    .replace(/ and [^.]{0,160}?construction cost book/gi, "")
    .replace(/\b(\d+) items across (\d+) kinds of job\b/g, (_, items: string, kinds: string) => jobCountPhrase(Number(items), Number(kinds)))
    .replace(/\bcovers an? (repairs and small jobs|kitchen cabinets|built-ins and storage)\b/gi, "covers $1");
}

/**
 * The customer view as it may leave the server, for new and saved estimates
 * alike. Saved estimates from before 16 November 2026 carry a price on every
 * division; this rebuilds the view from named fields so those prices never
 * reach a page, a link or an email again. The stored row is not changed.
 */
/**
 * How one line of work reads to a customer. Our own project hours are part of
 * the work, not a quantity the customer buys, so they show as words alone; the
 * balance that brings a small visit up to the minimum is named plainly.
 */
export function customerItem(i: { text: string; quantity: number; unit: string; allowance: boolean }): { text: string; quantity: number; unit: string; allowance: boolean } {
  const text = String(i.text);
  if (/^Project (management|administration|accounting)$/i.test(text)) return { text, quantity: 1, unit: "LS", allowance: false };
  if (/^(Balance to the minimum service charge|One-hour minimum, balance)$/i.test(text)) return { text: "Visit minimum", quantity: 1, unit: "LS", allowance: false };
  return { text, quantity: Number(i.quantity), unit: String(i.unit), allowance: Boolean(i.allowance) };
}

export function publicEstimate(view: CustomerEstimate): CustomerEstimate {
  const divisions = Array.isArray(view.divisions)
    ? view.divisions.map((d) => ({
        code: String(d.code),
        name: String(d.name),
        items: (Array.isArray(d.items) ? d.items : []).map((i) => customerItem(i)),
      }))
    : [];
  // The note on older estimates described "division amounts", which are no longer shown.
  const divisionNote = view.divisionNote ? WHOLE_PROJECT_NOTE : null;
  const guide = view.guide
    ? {
        ...view.guide,
        rangeNotes: Array.isArray(view.guide.rangeNotes) ? view.guide.rangeNotes.map(String) : [],
        overview: view.guide.overview.map((s) => plainCustomerText(String(s))),
      }
    : view.guide;
  const range = view.range ? { low: Number(view.range.low), high: Number(view.range.high) } : null;
  const klass = CLASS_LABELS[view.estimateClass];
  const summary = Array.isArray(view.summary) ? view.summary.map((s) => plainCustomerText(String(s))) : view.summary;
  return {
    ...view,
    range,
    divisions,
    divisionNote,
    guide,
    summary,
    classLabel: klass?.label ?? view.classLabel,
    classStatement: klass?.statement ?? view.classStatement,
  };
}

export function conditionHolds(cond: Cond, answers: Answers): boolean {
  const value = String(answers[cond.q] ?? "");
  return "in" in cond ? cond.in.includes(value) : !cond.notIn.includes(value);
}

export function isVisible(question: Question, answers: Answers): boolean {
  return (question.showIf ?? []).every((c) => conditionHolds(c, answers));
}

/** Answers with defaults filled in for every visible question, and hidden ones dropped. */
export function resolveAnswers(flow: ProjectFlow, given: Answers): Answers {
  const out: Answers = {};
  for (const q of flow.questions) {
    if (!isVisible(q, out)) continue;
    const value = given[q.id];
    if (q.kind === "choice") {
      out[q.id] = typeof value === "string" && q.options.some((o) => o.id === value) ? value : q.default;
    } else if (q.kind === "number") {
      const n = typeof value === "number" && Number.isFinite(value) ? value : q.default;
      out[q.id] = clampNumber(n, q.min, q.max);
    } else {
      const counts: Record<string, number> = {};
      if (value && typeof value === "object") {
        for (const o of q.options) {
          const n = Math.floor(Number((value as Record<string, number>)[o.id] ?? 0));
          if (Number.isFinite(n) && n > 0) counts[o.id] = Math.min(o.max, n);
        }
      }
      out[q.id] = counts;
    }
  }
  return out;
}

export const TIER_LABELS: Record<Tier, { label: string; hint: string }> = {
  builder: { label: "Essential", hint: "Clean, durable, value-focused selections" },
  mid: { label: "Signature", hint: "The most popular level of finish" },
  high: { label: "Premium", hint: "Upgraded materials and details throughout" },
  luxury: { label: "Luxury", hint: "Top-of-line materials and custom work" },
};

const SITE_VISIT_NOTE = "We confirm measurements, conditions and selections at a site visit before giving you a final price.";

/** One label on every result. The words under it follow the same shape: a preliminary range, then what we confirm before a final price. */
export const INSTANT_PRELIMINARY_LABEL = "Instant preliminary estimate";

export const CLASS_LABELS: Record<EstimateClass, { label: string; statement: string }> = {
  quote: {
    label: INSTANT_PRELIMINARY_LABEL,
    statement:
      "A preliminary range for the work listed, assuming standard conditions and access. We confirm the details before giving you a final price.",
  },
  preliminary: {
    label: INSTANT_PRELIMINARY_LABEL,
    statement: `A preliminary range built from typical dimensions for the project you described. ${SITE_VISIT_NOTE}`,
  },
  budgetary: {
    label: INSTANT_PRELIMINARY_LABEL,
    statement: `A preliminary range built from the project you described. ${SITE_VISIT_NOTE}`,
  },
};
