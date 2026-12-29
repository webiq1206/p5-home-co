/**
 * Where the company and each job stand (owner, 3 December 2026).
 *
 * Pure functions. Nothing here reads a database or QuickBooks: the loader
 * (`dashboard.ts`) gathers the figures and these turn them into the answers
 * the owners asked for. Each result keeps its parts, so a page can show how a
 * figure was reached and link every part to the transactions behind it.
 *
 * Three ideas carry the whole module:
 *
 *   * Money a customer has paid for work not yet done is not ours yet. It is
 *     held for the job (collected less earned), however it was booked.
 *   * A line's projected cost is never below what has already been spent or
 *     committed on it, and a finished line costs what it cost.
 *   * Use the floor recorded on qualified jobs and the standard floor elsewhere.
 */

import { remainingReserve, type AcceptedCosts } from "./accepted-costs.ts";
import { roundMoney } from "./engines.ts";

const sum = (values: number[]): number => roundMoney(values.reduce((a, b) => a + b, 0));
const pct = (part: number, whole: number): number | null =>
  whole > 0 ? Math.round((part / whole) * 1000) / 10 : null;

// ---------------------------------------------------------------------------
// Liabilities, in plain words
// ---------------------------------------------------------------------------

export type LiabilityGroup =
  | "customer_deposits" | "accounts_payable" | "credit_cards" | "payroll"
  | "taxes" | "loans" | "owner" | "other";

export const LIABILITY_GROUPS: Record<LiabilityGroup, { label: string; meaning: string }> = {
  customer_deposits: {
    label: "Customers' money, paid ahead of the work",
    meaning: "Money customers have paid for work we have not done yet. It becomes ours as the work is completed.",
  },
  accounts_payable: {
    label: "Bills we owe",
    meaning: "Vendor and subcontractor bills entered in QuickBooks and not paid yet.",
  },
  credit_cards: {
    label: "Credit cards",
    meaning: "What is owed on company cards today.",
  },
  payroll: {
    label: "Payroll owed",
    meaning: "Wages, payroll taxes and withholdings recorded and not yet paid out.",
  },
  taxes: {
    label: "Taxes owed",
    meaning: "Sales, use and income tax recorded as payable.",
  },
  loans: {
    label: "Loans and lines of credit",
    meaning: "Borrowed money: vehicle and equipment loans, lines of credit, notes.",
  },
  owner: {
    label: "Owed to owners",
    meaning: "Money the company owes its owners: loans from owners and amounts due to them.",
  },
  other: {
    label: "Other money owed",
    meaning: "Liability accounts that fit none of the groups above. Open each one to see what it is.",
  },
};

export type LiabilityAccount = {
  qboId: string;
  name: string;
  accountType: string;
  subType: string | null;
  balance: number;
};

export function classifyLiability(a: Pick<LiabilityAccount, "name" | "accountType" | "subType">): LiabilityGroup {
  const type = a.accountType.toLowerCase();
  const sub = (a.subType ?? "").toLowerCase();
  const name = a.name.toLowerCase();
  if (type === "accounts payable") return "accounts_payable";
  if (type === "credit card") return "credit_cards";
  if (/deposit|unearned|deferred rev|retainer|customer prepay|billings in excess/.test(name) ||
      sub === "trustaccountsliabilities" || sub === "deferredrevenue") return "customer_deposits";
  if (/payroll|wage|401|garnish|workers.?comp|withhold/.test(name) || sub.includes("payroll")) return "payroll";
  if (/\btax\b|taxes/.test(name) || sub.includes("taxpayable") || sub.includes("taxespayable") || sub.includes("taxsuspense")) return "taxes";
  if (/owner|shareholder|member|partner|due to /.test(name) || sub.includes("shareholder")) return "owner";
  if (type === "long term liability" || /loan|line of credit|\bloc\b|note payable|\bsba\b|\bppp\b|financ/.test(name) ||
      sub === "lineofcredit" || sub === "loanpayable" || sub.includes("notespayable")) return "loans";
  return "other";
}

export type LiabilityBreakdown = {
  total: number;
  groups: { group: LiabilityGroup; label: string; meaning: string; total: number; accounts: LiabilityAccount[] }[];
  byGroup: Record<LiabilityGroup, number>;
};

/** QuickBooks reports a liability as a positive balance; a card or payable in credit comes through negative and stays so. */
export function liabilityBreakdown(accounts: LiabilityAccount[]): LiabilityBreakdown {
  const byGroup = Object.fromEntries(
    (Object.keys(LIABILITY_GROUPS) as LiabilityGroup[]).map((g) => [g, 0]),
  ) as Record<LiabilityGroup, number>;
  const lists = new Map<LiabilityGroup, LiabilityAccount[]>();
  for (const a of accounts) {
    if (!a.balance) continue;
    const g = classifyLiability(a);
    byGroup[g] = roundMoney(byGroup[g] + a.balance);
    lists.set(g, [...(lists.get(g) ?? []), a]);
  }
  const groups = (Object.keys(LIABILITY_GROUPS) as LiabilityGroup[])
    .filter((g) => lists.has(g))
    .map((g) => ({
      group: g,
      ...LIABILITY_GROUPS[g],
      total: byGroup[g],
      accounts: (lists.get(g) ?? []).sort((x, y) => Math.abs(y.balance) - Math.abs(x.balance)),
    }))
    .sort((x, y) => Math.abs(y.total) - Math.abs(x.total));
  return { total: sum(Object.values(byGroup)), groups, byGroup };
}

// ---------------------------------------------------------------------------
// Which budget line a QuickBooks cost belongs to
// ---------------------------------------------------------------------------

export type MatchLine = { id: number; title?: string | null; costCode: string | null; division: string; vendorId: string | null };
export type MatchCost = {
  description: string | null;
  itemName: string | null;
  className: string | null;
  accountName: string | null;
  vendorId: string | null;
};
export type CostMatch = {
  lineId: number | null;
  division: string | null;
  how: "person" | "QuickBooks division (review)" | "cost code" | "vendor" | "division" | "none";
};

const CODE = /\b(\d{2})[-. ](\d{2})[-. ](\d{2})\b/;
const DIVISION = /\bdiv(?:ision)?\.?\s*(\d{2})\b/i;

/**
 * A person's choice wins. Otherwise: a cost code written on the line, then the
 * only budget line assigned to that vendor, then the division named by the
 * item, class or description when that division has exactly one line. Anything
 * less certain is left for a person; a cost is never guessed onto a line.
 */
export function matchCostToLine(cost: MatchCost, lines: MatchLine[], chosen?: number | null, service?: string): CostMatch {
  if (chosen && lines.some((l) => l.id === chosen)) {
    return { lineId: chosen, division: lines.find((l) => l.id === chosen)?.division ?? null, how: "person" };
  }
  const words = [cost.description, cost.itemName, cost.className, cost.accountName].filter(Boolean).join(" | ");
  const code = CODE.exec(words);
  if (service) {
    const hits=lines.filter(l=>l.costCode?.replace(/^PB-/,"")===service && !l.vendorId);
    if(hits.length!==1 || (code && code.slice(1).join("-")!==service))
      return {lineId:null, division:"01", how:"none"};
    return {lineId:hits[0].id,division:hits[0].division,how:"cost code"};
  }
  if (code) {
    const key = `${code[1]}-${code[2]}-${code[3]}`;
    const hits = lines.filter((l) => l.costCode === key);
    if (hits.length === 1) return { lineId: hits[0].id, division: hits[0].division, how: "cost code" };
    if (hits.length === 0 && lines.some((l) => l.division === code[1])) {
      const inDivision = lines.filter((l) => l.division === code[1]);
      if (inDivision.length === 1) return { lineId: inDivision[0].id, division: code[1], how: "division" };
      return { lineId: null, division: code[1], how: "division" };
    }
  }
  if (cost.vendorId) {
    const hits = lines.filter((l) => l.vendorId === cost.vendorId);
    if (hits.length === 1) return { lineId: hits[0].id, division: hits[0].division, how: "vendor" };
  }
  // A local trade number and a QuickBooks division may have different meanings.
  // Only an explicit, unique source prefix on a budget title can bridge the two.
  const source = /^Div(?:ision)?\.?\s*(\d{2})\b[^|]*\|/i;
  if (lines.some(l => source.test(l.title?.trim() ?? ""))) {
    const item = DIVISION.exec(cost.itemName ?? "")?.[1];
    if (!item) return { lineId: null, division: null, how: "none" };
    const refs = new Set(Array.from(words.matchAll(new RegExp(DIVISION, "gi")), m => m[1]));
    const hits = lines.filter(l => source.exec(l.title?.trim() ?? "")?.[1] === item);
    if (refs.size !== 1 || hits.length !== 1) return { lineId: null, division: null, how: "none" };
    return { lineId: hits[0].id, division: hits[0].division, how: "QuickBooks division (review)" };
  }
  const named = DIVISION.exec(words);
  if (named) {
    const inDivision = lines.filter((l) => l.division === named[1]);
    if (inDivision.length === 1) return { lineId: inDivision[0].id, division: named[1], how: "division" };
    return { lineId: null, division: named[1], how: "division" };
  }
  return { lineId: null, division: null, how: "none" };
}

// ---------------------------------------------------------------------------
// One budget line
// ---------------------------------------------------------------------------

export type LineProgress = "upcoming" | "in_progress" | "complete";
export type LineFlag = "complete" | "in progress" | "upcoming" | "over budget" | "at risk" | "under budget";

export type LineInput = {
  price: number;
  originalCost: number | null;
  revisedCost: number | null;
  /** A person's forecast for the line. Null means "work it out". */
  projectedCost: number | null;
  paid: number;
  unpaid: number;
  committed: number;
  progress: LineProgress;
};

export type LineResult = {
  price: number;
  /** Null when the scope had no internal cost for the line. */
  originalCost: number | null;
  budget: number | null;
  actual: number;
  paid: number;
  unpaid: number;
  committed: number;
  projected: number;
  remaining: number;
  /** Budget less projected. Positive is under budget. Null with no budget. */
  variance: number | null;
  variancePct: number | null;
  projectedProfit: number;
  projectedMarginPct: number | null;
  /** Price less actual cost, only once the line is complete. */
  actualProfit: number | null;
  actualMarginPct: number | null;
  flags: LineFlag[];
};

export function lineFinancials(line: LineInput): LineResult {
  const actual = roundMoney(line.paid + line.unpaid);
  const budget = line.revisedCost ?? line.originalCost;
  const floor = roundMoney(actual + line.committed);
  let projected: number;
  if (line.progress === "complete") projected = floor;
  else if (line.projectedCost !== null) projected = Math.max(roundMoney(line.projectedCost), floor);
  else projected = Math.max(budget ?? 0, floor);
  projected = roundMoney(projected);
  const variance = budget === null ? null : roundMoney(budget - projected);
  const projectedProfit = roundMoney(line.price - projected);
  const done = line.progress === "complete";

  const flags: LineFlag[] = [done ? "complete" : line.progress === "in_progress" ? "in progress" : "upcoming"];
  if (variance !== null && variance < 0) flags.push("over budget");
  else if (!done && budget !== null && budget > 0 && floor >= budget * 0.9) flags.push("at risk");
  else if (done && variance !== null && variance > 0) flags.push("under budget");

  return {
    price: roundMoney(line.price),
    originalCost: line.originalCost,
    budget,
    actual,
    paid: roundMoney(line.paid),
    unpaid: roundMoney(line.unpaid),
    committed: roundMoney(line.committed),
    projected,
    remaining: roundMoney(Math.max(0, projected - actual)),
    variance,
    variancePct: variance === null || !budget ? null : Math.round((variance / budget) * 1000) / 10,
    projectedProfit,
    projectedMarginPct: pct(projectedProfit, line.price),
    actualProfit: done ? roundMoney(line.price - actual) : null,
    actualMarginPct: done ? pct(line.price - actual, line.price) : null,
    flags,
  };
}

// ---------------------------------------------------------------------------
// One project
// ---------------------------------------------------------------------------

export type ProjectInput = {
  receipt?: AcceptedCosts; closed?: boolean;
  contract: number;
  approvedChangePrice: number;
  pendingChangePrice: number;
  /** Budget of record when the project has no budget lines. */
  fallbackOriginalBudget: number;
  fallbackCurrentBudget: number;
  /** Verified current job total. Historical P5 lines still own cost assignments and the original baseline. */
  quickBooksCost?: {budget:number; projected:number|null} | null;
  lines: LineResult[];
  /** Costs on the project in QuickBooks that no budget line claims. */
  unassigned: { paid: number; unpaid: number; committed: number };
  /** A person's estimate of cost still to come, used only when there are no budget lines. */
  estimateToComplete: number | null;
  invoiced: number;
  collected: number;
  /** Company costs as a fraction of the price (overhead, interest, tax allocation), as priced. */
  otherCostRate: number;
  otherCostAmount: number;
  ownerCredit?: number;
  /** The office plan supersedes all percentage allowances. Null means no reviewed plan. */
  officeAdjustment?: number | null;
  targetGrossPct: number | null;
  targetNetPct: number | null;
};

export type ProjectResult = {
  originalContract: number;
  approvedChanges: number;
  pendingChanges: number;
  revisedContract: number;
  invoiced: number;
  collected: number;
  outstanding: number;
  remainingToBill: number;
  remainingToCollect: number;
  originalBudget: number;
  revisedBudget: number;
  actualCost: number;
  paidCost: number;
  unpaidCost: number;
  committed: number;
  remainingCost: number;
  estimateAtCompletion: number;
  budgetRemaining: number;
  budgetVariance: number;
  budgetVariancePct: number | null;
  /** 0 to 1, cost based. */
  percentComplete: number;
  /** 0 to 1: invoiced over the revised contract. */
  percentBilled: number;
  earned: number;
  overbilled: number;
  underbilled: number;
  /** Collected ahead of earned work. Held for the job, not ours yet. */
  customerMoneyHeld: number;
  /** Collected less what has been paid out on the job. */
  jobCash: number;
  projectedGrossProfit: number;
  remainingReserve?: number;
  projectedGrossPct: number | null;
  /** Earned so far less cost so far. */
  grossToDate: number;
  grossToDatePct: number | null;
  companyCost: number;
  projectedNetProfit: number;
  projectedNetPct: number | null;
  targetGrossPct: number | null;
  targetNetPct: number | null;
  hasBudgetLines: boolean;
};

export function projectFinancials(input: ProjectInput): ProjectResult {
  const revisedContract = roundMoney(input.contract + input.approvedChangePrice);
  const hasLines = input.lines.length > 0;
  const linePaid = sum(input.lines.map((l) => l.paid));
  const lineUnpaid = sum(input.lines.map((l) => l.unpaid));
  const paidCost = roundMoney(linePaid + input.unassigned.paid);
  const unpaidCost = roundMoney(lineUnpaid + input.unassigned.unpaid);
  const actualCost = roundMoney(paidCost + unpaidCost);
  const committed = roundMoney(sum(input.lines.map((l) => l.committed)) + input.unassigned.committed);

  const originalBudget = hasLines
    ? sum(input.lines.map((l) => l.originalCost ?? 0))
    : roundMoney(input.fallbackOriginalBudget);
  const revisedBudget = input.quickBooksCost?.budget ?? (hasLines
    ? sum(input.lines.map((l) => l.budget ?? 0))
    : roundMoney(input.fallbackCurrentBudget || input.fallbackOriginalBudget));

  const unassignedTotal = roundMoney(input.unassigned.paid + input.unassigned.unpaid + input.unassigned.committed);
  let estimateAtCompletion: number;
  if (input.quickBooksCost?.projected!=null) {
    const incurred = roundMoney(actualCost + committed);
    const projection = !hasLines && input.estimateToComplete !== null
      ? roundMoney(incurred + input.estimateToComplete) : input.quickBooksCost.projected;
    estimateAtCompletion = Math.max(incurred, projection);
  } else if (hasLines) {
    estimateAtCompletion = roundMoney(sum(input.lines.map((l) => l.projected)) + unassignedTotal);
  } else {
    const toCome = input.estimateToComplete ?? Math.max(0, revisedBudget - actualCost - committed);
    estimateAtCompletion = roundMoney(actualCost + committed + toCome);
  }
  const remainingCost = roundMoney(Math.max(0, estimateAtCompletion - actualCost));

  let percentComplete = 0;
  if (estimateAtCompletion > 0) percentComplete = Math.min(1, actualCost / estimateAtCompletion);
  const earned = roundMoney(revisedContract * percentComplete);
  const difference = roundMoney(input.invoiced - earned);

  const allowance = input.receipt ? remainingReserve(input.receipt, estimateAtCompletion, !!input.closed) : 0;
  const projectedGrossProfit = roundMoney(revisedContract - estimateAtCompletion - allowance);
  const hourly = input.officeAdjustment !== undefined;
  const validAllocation = hourly
    ? input.officeAdjustment != null && Number.isFinite(input.officeAdjustment) && input.officeAdjustment >= 0
    : input.otherCostRate > 0 && input.otherCostRate < 1;
  const companyCost = roundMoney(input.otherCostAmount + (hourly
    ? validAllocation ? input.officeAdjustment! : 0
    : roundMoney(revisedContract * input.otherCostRate) - (input.ownerCredit ?? 0)));
  const projectedNetProfit = roundMoney(projectedGrossProfit - companyCost);
  const grossToDate = roundMoney(earned - actualCost);
  const budgetVariance = roundMoney(revisedBudget - estimateAtCompletion);

  return {
    originalContract: roundMoney(input.contract),
    approvedChanges: roundMoney(input.approvedChangePrice),
    pendingChanges: roundMoney(input.pendingChangePrice),
    revisedContract,
    invoiced: roundMoney(input.invoiced),
    collected: roundMoney(input.collected),
    outstanding: roundMoney(input.invoiced - input.collected),
    remainingToBill: roundMoney(Math.max(0, revisedContract - input.invoiced)),
    remainingToCollect: roundMoney(Math.max(0, revisedContract - input.collected)),
    originalBudget,
    revisedBudget,
    actualCost,
    paidCost,
    unpaidCost,
    committed,
    remainingCost,
    estimateAtCompletion,
    budgetRemaining: roundMoney(revisedBudget - actualCost),
    budgetVariance,
    budgetVariancePct: revisedBudget > 0 ? Math.round((budgetVariance / revisedBudget) * 1000) / 10 : null,
    percentComplete: Math.round(percentComplete * 1000) / 1000,
    percentBilled: revisedContract > 0 ? Math.round(Math.min(1, input.invoiced / revisedContract) * 1000) / 1000 : 0,
    earned,
    overbilled: difference > 0 ? difference : 0,
    underbilled: difference < 0 ? roundMoney(-difference) : 0,
    customerMoneyHeld: roundMoney(Math.max(0, input.collected - earned)),
    jobCash: roundMoney(input.collected - paidCost),
    projectedGrossProfit,
    ...(input.receipt ? { remainingReserve: allowance } : {}),
    projectedGrossPct: input.receipt && revisedContract > 0 ? roundMoney(projectedGrossProfit * 100 / revisedContract) : pct(projectedGrossProfit, revisedContract),
    grossToDate,
    grossToDatePct: pct(grossToDate, earned),
    companyCost,
    projectedNetProfit,
    projectedNetPct: validAllocation && revisedBudget > 0 &&
      input.lines.every(l => l.budget !== null) && revisedContract > 0
      ? hourly || input.receipt ? roundMoney(projectedNetProfit * 100 / revisedContract) : pct(projectedNetProfit, revisedContract) : null,
    targetGrossPct: input.targetGrossPct,
    targetNetPct: input.targetNetPct,
    hasBudgetLines: hasLines,
  };
}

// ---------------------------------------------------------------------------
// Margin against the targets the job was priced to, and the 15% floor
// ---------------------------------------------------------------------------

export const NET_FLOOR_PCT = 15;
/** Within this many points above the floor counts as approaching it. */
export const NET_FLOOR_NEAR_POINTS = 3;

export type Health = "good" | "watch" | "bad";
export type MarginWarning = { level: "watch" | "bad"; text: string };

export function marginWarnings(
  p: Pick<ProjectResult, "projectedNetPct" | "projectedGrossPct" | "targetNetPct" | "targetGrossPct" | "projectedGrossProfit" | "budgetVariance" | "revisedBudget"> & Partial<Pick<ProjectResult, "revisedContract" | "projectedNetProfit" | "remainingReserve">>,
  floorPct = NET_FLOOR_PCT,
): MarginWarning[] {
  const out: MarginWarning[] = [];
  const one = (n: number): string => `${n.toFixed(p.remainingReserve !== undefined ? 2 : 1)}%`;
  if (p.projectedGrossProfit < 0) {
    out.push({ level: "bad", text: "This job is set to lose money: it will cost more than the customer is paying." });
  }
  if (p.projectedNetPct !== null) {
    // An accepted job can fall short by a cent even when the displayed percent rounds up.
    const short = p.remainingReserve !== undefined && p.revisedContract && p.projectedNetProfit !== undefined
      ? roundMoney(roundMoney(p.revisedContract * floorPct / 100) - p.projectedNetProfit) : 0;
    if (p.projectedNetPct < floorPct || short > 0) {
      out.push({ level: "bad", text: short > 0 && p.projectedNetPct >= floorPct
        ? `Projected profit is ${short.toFixed(2)} below the ${floorPct}% floor.`
        : `Profit is tracking at ${one(p.projectedNetPct)}, under the ${floorPct}% floor.` });
    } else if (p.projectedNetPct < floorPct + NET_FLOOR_NEAR_POINTS && (floorPct >= NET_FLOOR_PCT || p.projectedNetPct < (p.targetNetPct ?? floorPct))) {
      out.push({ level: "watch", text: `Profit is tracking at ${one(p.projectedNetPct)}, within ${NET_FLOOR_NEAR_POINTS} points of the ${floorPct}% floor.` });
    }
    if (p.targetNetPct !== null && p.projectedNetPct < p.targetNetPct && p.projectedNetPct >= floorPct) {
      out.push({ level: "watch", text: `Profit is tracking at ${one(p.projectedNetPct)}, below the internal target of ${one(p.targetNetPct)}.` });
    }
  }
  if (p.projectedGrossPct !== null && p.targetGrossPct !== null && p.projectedGrossPct < p.targetGrossPct) {
    out.push({ level: "watch", text: `Profit before overhead is ${one(p.projectedGrossPct)}, below the ${one(p.targetGrossPct)} target.` });
  }
  if (p.revisedBudget > 0 && p.budgetVariance < 0) {
    out.push({ level: "watch", text: "The job is heading over the budget." });
  }
  return out;
}

export function healthOf(warnings: MarginWarning[]): Health {
  if (warnings.some((w) => w.level === "bad")) return "bad";
  return warnings.length ? "watch" : "good";
}

// ---------------------------------------------------------------------------
// Is there enough money on the job to reach the next customer payment?
// ---------------------------------------------------------------------------

export type CoverageInput = {
  jobCash: number;
  unpaidBills: number;
  remainingCost: number;
  remainingToBill: number;
  next: { amount: number; expectedOn: string | null } | null;
  /** Expenses a person entered as needed to reach the next payment. */
  entered: number | null;
  /** Remaining cost of budget lines scheduled to start on or before the next payment. Null with no dated lines. */
  scheduled: number | null;
};

export type Coverage = {
  /** Cash the job needs before the next payment: bills already owed plus the work to get there. */
  need: number;
  billsOwed: number;
  workToReach: number;
  basis: "entered" | "schedule" | "share of remaining work" | "all remaining work";
  jobCash: number;
  /** Job cash less the need. Negative is a shortfall the company must carry. */
  surplus: number;
  short: boolean;
  next: CoverageInput["next"];
};

export function paymentCoverage(input: CoverageInput): Coverage {
  let workToReach: number;
  let basis: Coverage["basis"];
  if (!input.next) {
    workToReach = input.remainingCost;
    basis = "all remaining work";
  } else if (input.entered !== null) {
    workToReach = input.entered;
    basis = "entered";
  } else if (input.scheduled !== null) {
    workToReach = input.scheduled;
    basis = "schedule";
  } else {
    const share = input.remainingToBill > 0 ? Math.min(1, input.next.amount / input.remainingToBill) : 1;
    workToReach = input.remainingCost * share;
    basis = "share of remaining work";
  }
  workToReach = roundMoney(Math.max(0, Math.min(workToReach, input.remainingCost)));
  const need = roundMoney(input.unpaidBills + workToReach);
  const surplus = roundMoney(input.jobCash - need);
  return {
    need,
    billsOwed: roundMoney(input.unpaidBills),
    workToReach,
    basis,
    jobCash: roundMoney(input.jobCash),
    surplus,
    short: surplus < 0,
    next: input.next,
  };
}

// ---------------------------------------------------------------------------
// The company
// ---------------------------------------------------------------------------

export type CompanyInput = {
  cash: { operating: number; taxReserve: number; operatingReserve: number; undeposited: number };
  liabilities: Record<LiabilityGroup, number>;
  /** Open vendor bills, from the bills themselves. */
  openBills: number;
  openInvoices: number;
  /** Per active project. */
  projects: { customerMoneyHeld: number; coverageSurplus: number; remainingCost: number; unpaidCost: number; remainingToCollect: number }[];
  taxReserveRequired: number;
  minimumOperatingReserve: number;
  otherProtectedReserves: number;
  /** Average monthly overhead from the profit and loss report. */
  monthlyOverhead: number;
  /** Owner pay per month that is NOT already inside monthlyOverhead. */
  monthlyOwnerPayOutsideOverhead: number;
  monthlyOwnerPay: number;
};

export type CompanyPosition = {
  totalCash: number;
  /** The larger of what the jobs say is unearned and what the books carry as deposits. */
  heldForCustomers: number;
  heldBasis: "projects" | "books";
  heldFromProjects: number;
  heldOnBooks: number;
  billsOwed: number;
  cardsOwed: number;
  payrollAndTaxesOwed: number;
  taxSetAside: number;
  reserves: number;
  /** Cash, less everything above. What is free to run the business. */
  availableToOperate: number;
  /** Cost still to come on active jobs, and what customers still owe toward it. */
  projectCostToCome: number;
  projectCollectionsToCome: number;
  /** Sum of every job that cannot reach its next payment on its own cash. */
  jobShortfalls: number;
  monthlyBurn: number;
  /** Months the available cash covers overhead and owner pay. Null with no overhead figure. */
  runwayMonths: number | null;
  canPayOwners: boolean;
  canCoverJobShortfalls: boolean;
};

export function companyPosition(input: CompanyInput): CompanyPosition {
  const c = input.cash;
  const totalCash = roundMoney(c.operating + c.taxReserve + c.operatingReserve + c.undeposited);
  const heldFromProjects = sum(input.projects.map((p) => p.customerMoneyHeld));
  const heldOnBooks = roundMoney(Math.max(0, input.liabilities.customer_deposits));
  const heldForCustomers = Math.max(heldFromProjects, heldOnBooks);
  const billsOwed = roundMoney(Math.max(input.openBills, input.liabilities.accounts_payable, 0));
  const cardsOwed = roundMoney(Math.max(0, input.liabilities.credit_cards));
  const payrollAndTaxesOwed = roundMoney(Math.max(0, input.liabilities.payroll) + Math.max(0, input.liabilities.taxes));
  const taxSetAside = roundMoney(Math.max(0, input.taxReserveRequired));
  const reserves = roundMoney(input.minimumOperatingReserve + input.otherProtectedReserves);
  const availableToOperate = roundMoney(
    totalCash - heldForCustomers - billsOwed - cardsOwed - payrollAndTaxesOwed - taxSetAside - reserves,
  );
  const jobShortfalls = sum(input.projects.map((p) => Math.max(0, -p.coverageSurplus)));
  const monthlyBurn = roundMoney(input.monthlyOverhead + input.monthlyOwnerPayOutsideOverhead);
  return {
    totalCash,
    heldForCustomers,
    heldBasis: heldFromProjects >= heldOnBooks ? "projects" : "books",
    heldFromProjects,
    heldOnBooks,
    billsOwed,
    cardsOwed,
    payrollAndTaxesOwed,
    taxSetAside,
    reserves,
    availableToOperate,
    projectCostToCome: sum(input.projects.map((p) => p.remainingCost + p.unpaidCost)),
    projectCollectionsToCome: sum(input.projects.map((p) => p.remainingToCollect)),
    jobShortfalls,
    monthlyBurn,
    runwayMonths: monthlyBurn > 0 ? Math.round((Math.max(0, availableToOperate) / monthlyBurn) * 10) / 10 : null,
    canPayOwners: availableToOperate >= input.monthlyOwnerPay && availableToOperate > 0,
    // Money held for customers is exactly what pays for their jobs, so a job
    // short of its next payment draws on that first, then on what is free.
    canCoverJobShortfalls: jobShortfalls <= Math.max(0, availableToOperate) + heldForCustomers,
  };
}

// ---------------------------------------------------------------------------
// Profit and loss, summarised
// ---------------------------------------------------------------------------

export type PnlSummaryInput = {
  /** Oldest first; the last entry is the current, partial month. */
  periods: { label: string }[];
  income: number[];
  cogs: number[];
  expenses: number[];
  netIncome: number[];
  /** Expense accounts that are owner pay, summed per period. */
  ownerPay: number[];
  payroll: number[];
};

export type PnlSummary = {
  months: { label: string; income: number; cogs: number; grossProfit: number; overhead: number; netIncome: number }[];
  /** Totals over the full months only (the partial month is left out of averages). */
  trailing: { months: number; income: number; cogs: number; grossProfit: number; overhead: number; netIncome: number; grossPct: number | null; netPct: number | null };
  thisMonth: { label: string; income: number; grossProfit: number; overhead: number; netIncome: number } | null;
  monthlyOverhead: number;
  monthlyOwnerPayInOverhead: number;
  monthlyPayroll: number;
  /** Overhead as a share of revenue over the trailing months: the rate a job must carry. */
  overheadRate: number | null;
};

export function summarisePnl(input: PnlSummaryInput): PnlSummary {
  const n = input.periods.length;
  const at = (list: number[], i: number): number => list[i] ?? 0;
  const months = input.periods.map((p, i) => ({
    label: p.label,
    income: roundMoney(at(input.income, i)),
    cogs: roundMoney(at(input.cogs, i)),
    grossProfit: roundMoney(at(input.income, i) - at(input.cogs, i)),
    overhead: roundMoney(at(input.expenses, i)),
    netIncome: roundMoney(at(input.netIncome, i)),
  }));
  const full = n > 1 ? months.slice(0, -1) : months;
  // Months before the company had any activity would drag an average to nothing.
  const first = full.findIndex((m) => m.income !== 0 || m.overhead !== 0 || m.cogs !== 0);
  const active = first < 0 ? [] : full.slice(first);
  const count = active.length;
  const total = (pick: (m: (typeof months)[number]) => number): number => sum(active.map(pick));
  const income = total((m) => m.income);
  const cogs = total((m) => m.cogs);
  const overhead = total((m) => m.overhead);
  const netIncome = total((m) => m.netIncome);
  const offset = first < 0 ? 0 : first;
  const avg = (list: number[]): number =>
    count ? roundMoney(sum(active.map((_, i) => at(list, offset + i))) / count) : 0;
  return {
    months,
    trailing: {
      months: count,
      income,
      cogs,
      grossProfit: roundMoney(income - cogs),
      overhead,
      netIncome,
      grossPct: pct(income - cogs, income),
      netPct: pct(netIncome, income),
    },
    thisMonth: n > 1 ? { ...months[n - 1] } : null,
    monthlyOverhead: count ? roundMoney(overhead / count) : 0,
    monthlyOwnerPayInOverhead: avg(input.ownerPay),
    monthlyPayroll: avg(input.payroll),
    overheadRate: income > 0 ? Math.round((overhead / income) * 10000) / 10000 : null,
  };
}

/** Expense accounts that are what the owners take, by name. */
export const OWNER_PAY_ACCOUNT = /officer|owner|guaranteed payment|member (pay|comp|draw)|shareholder (pay|comp|salary)/i;
export const PAYROLL_ACCOUNT = /payroll|wages|salar|employee (pay|benefit)|workers.?comp/i;
