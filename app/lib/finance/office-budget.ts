import { roundMoney } from "./engines.ts";

export const officeRate = 125;
export const officeRoles = [
  ["management","Project management","01-31-03"],
  ["admin","Administration","01-31-04"],
  ["accounting","Accounting","01-31-05"],
] as const;
export type OfficePlan = {
  management:number; admin:number; accounting:number; included:number;
  basis:string; version:number; draft:boolean;
  // A preserved allowance uses its original rate and total even when defaults change.
  locked?:{rate:number;total:number};
  monthPlan?:{month:string;hours:number;source:string};
};
export const rateFor=(p?:OfficePlan|null)=>p?.locked?.rate??officeRate;
export const totalHours=(p:OfficePlan)=>roundMoney(p.management+p.admin+p.accounting);
export const officeTotal=(p:OfficePlan)=>roundMoney(totalHours(p)*rateFor(p));
export function preserveAllowance(p:OfficePlan) {
  const hours=totalHours(p);
  if(!hours||!p.included)throw new Error("Enter original hours and included office cost.");
  const rate=roundMoney(p.included/hours);
  if(rate<=0||roundMoney(rate*hours)!==p.included)throw new Error("Verify the original hourly rate and dollars.");
  return {rate,total:p.included};
}
export function validOffice(p?:OfficePlan|null):p is OfficePlan {
  return !!p && (p.locked===undefined || (!!p.locked && Number.isFinite(p.locked.rate) && p.locked.rate>0 &&
    p.locked.total===p.included && p.locked.total===officeTotal(p))) &&
    (!p.monthPlan || (typeof p.monthPlan.source==="string" && p.monthPlan.source.trim().length>0 &&
      /^\d{4}-(0[1-9]|1[0-2])$/.test(p.monthPlan.month) && Number.isFinite(p.monthPlan.hours) &&
      p.monthPlan.hours>=0 && p.monthPlan.hours<=totalHours(p))) && typeof p.draft==="boolean" && typeof p.basis==="string" && !!p.basis.trim() &&
    p.basis.length<=600 && Number.isSafeInteger(p.version) && p.version>0 &&
    [p.management,p.admin,p.accounting,p.included].every(v=>Number.isFinite(v) && v>=0 && v<=1e8 && roundMoney(v)===v);
}

export function officePlan(raw:string|null|undefined):OfficePlan|null {
  if(!raw)return null;
  try { const p=JSON.parse(raw);return validOffice(p)?p:null; } catch { return null; }
}

// Count only the portion of this allowance outside the existing cost budget.
// A change of scope or price must never scale overhead automatically.
export function officeAllocation(p:OfficePlan|null|undefined, includedPayroll:number) {
  if(!validOffice(p) || p.draft || !Number.isFinite(includedPayroll) ||
    p.included>includedPayroll || p.included<0) return null;
  const hours=totalHours(p);
  const total=officeTotal(p);
  // An allowance below previously included payroll needs a revised budget, not a silent profit increase.
  if(p.included>total)return null;
  return {basis:"P5 office hours",hours,total,credit:p.included,adjustment:roundMoney(total-p.included)};
}
