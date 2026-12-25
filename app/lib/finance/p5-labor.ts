import { roundMoney } from "./engines.ts";

export type Split = { amount: number; covered: number };
export type Labor = Split & {
  saved: Split | null; internal: boolean; review: boolean; invalid: boolean;
  open: number; salaryOpen: number; needsSplit?: boolean;
};
export const serviceCode = (code?: string | null) => /^(?:PB-)?01-31-0[3-5]$/i.test(code?.trim() ?? "");

// The cost column is the cost to P5, never the client price. A product SKU,
// labor hours or a whole general conditions division does not identify a payee.
export function ownership(title: string, code?: string | null, internal = false, vendor = false) {
  const t = title.toLowerCase().replace(/^div(?:ision)?\s*\d+\s*[|:.-]\s*/, "")
    .replace(/^(?:pb-)?\d\d-\d\d-\d\d\b/, "").replace(/[^a-z0-9]+/g," ").trim();
  const office = serviceCode(code) || /^(?:(?:p5|internal|in house) )*(?:(?:project|construction|office|job) )?(?:management|manager|management services|admin|administration|administrative support|accounting|bookkeeping)(?: labor| time| hours| services)?$/.test(t);
  const field = /^(?:(?:p5|internal|in house) )+(?:(?:site|field|office|direct|project|construction) )?(?:labor|work|services|crew|time|support|installation|supervision|superintendent)$/.test(t)
    || /^(?:(?:project|site|job) )?(?:superintendent|supervision)$/.test(t);
  // A service code on a mixed line cannot transfer the whole vendor allowance to payroll.
  const mixed = /\b(?:management|supervision|administration|admin|accounting)\b/.test(t) &&
    /\b(?:general conditions?|design|engineer(?:ing)?|cleaning|utilities|dumpsters?)\b/.test(t);
  const conflict = mixed || vendor || /\b(?:subcontract\w*|outside|outsourced|vendor|third party|external|permits?|materials?|inspections?|rental|equipment|supplies|fees|hardware)\b/.test(t);
  return { office: office && !conflict, internal: (office || field || internal) && !conflict,
    review: conflict && (mixed || internal || field || office || /\b(management|admin|accounting|administration|internal|in house)\b/.test(t)) };
}

export function validSplit(s: Split, budget: number) {
  return [s.amount,s.covered,budget].every(Number.isFinite) && s.covered >= 0 && s.covered <= s.amount && s.amount <= budget;
}
export function laborLine(input: { title: string; code?: string | null; tagged: boolean; vendor: boolean; budget: number | null;
  remaining: number; committed: number; time: number; saved: Split | null }): Labor {
  const { title, code, tagged, vendor, remaining, committed, saved } = input;
  const budget = Math.max(0,input.budget ?? 0);
  const rule = ownership(title,code,tagged,vendor);
  const invalid = !!saved && !validSplit(saved,budget);
  const {amount,covered} = invalid ? {amount:0,covered:0} : saved ??
    {amount: rule.internal ? budget : 0, covered: rule.office ? budget : 0};
  const worked = Math.max(0,input.time);
  const available = Math.max(0,roundMoney(remaining-committed));
  const unworked = Math.max(0,roundMoney(amount-worked));
  const open = Math.min(unworked,available);
  const salaryOpen = Math.min(open,Math.max(0,roundMoney(covered-worked)));
  return { amount, covered, saved, internal: amount > 0 || (!saved && rule.internal), open, salaryOpen, invalid,
    needsSplit: !saved && rule.review && budget > 0,
    review: invalid || (!saved && rule.review) || unworked > available || worked > amount };
}
export function laborTotals(rows: Labor[], legacy = 0) {
  const sum = (key: keyof Split | "salaryOpen" | "open") => roundMoney(rows.reduce((a,l)=>a+l[key],0));
  const amount = sum("amount"), covered = sum("covered");
  // A project total entered before line attribution is inclusive, never incremental.
  return { amount, covered, salary: Math.max(legacy,covered), open: sum("open"), salaryOpen: sum("salaryOpen"),
    review: rows.filter(l=>l.review).length, invalid: rows.some(l=>l.invalid || l.needsSplit) };
}

// Deplete a single payroll pool across jobs. Never net against supplier bills,
// purchase orders or hours already posted. Units are the caller's money units.
export function drawPayroll(pool: {date:string; amount:number}[], start:string, end:string, requested:number) {
  let used=0;
  for (const p of pool) {
    if (p.date<start || p.date>end || p.amount<=0 || used>=requested) continue;
    const take=Math.min(p.amount,requested-used);
    p.amount=roundMoney(p.amount-take);
    used=roundMoney(used+take);
  }
  return used;
}
