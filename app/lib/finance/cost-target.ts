import type { AcceptedCosts } from "./accepted-costs.ts";
import {roundMoney} from "./engines.ts";
import {officeTotal,validOffice,type OfficePlan} from "./office-budget.ts";
import {tradeReview,type TradePlan} from "./trade-plan.ts";

export const standardNetTarget = 20;
export function internalTarget(value?:number|null) {
  return value!=null && Number.isFinite(value) && value>standardNetTarget && value<100 ? value : standardNetTarget;
}

type TargetInput = {
  receipt?:AcceptedCosts; reserve?:number;
  contract:number; contractType?:string; target?:number|null;
  office?:OfficePlan|null; draft?:TradePlan|null; fixed:number;
  posted:number; committed:number; forecast:number|null;
  baseline:number|null;
};

// Private management controls only. Never write a target back into a bid,
// transaction, original budget, posted cost or estimate to complete.
export function costTarget(i:TargetInput) {
  const pct=i.receipt?.netPct ?? internalTarget(i.target);
  const d=i.draft;
  const purpose=d?.purpose??"";
  const excluded=/cost[\s_-]*plus|time[\s&_-]*(?:and\s*)?materials?|^T&M/i.test(i.contractType??"") ||
    /cost[\s_-]*plus|spending ceiling|deposit only|advance only/i.test(purpose);
  const options=/requote|quote pending|alternative packages|option packages/i.test(purpose);
  const invoice=/^invoice\b|^paid (service|inspection)/i.test(purpose);
  const proposed=/\bbid\b|proposal|proposed/i.test(purpose) && !/^accepted/i.test(purpose);
  const accepted=/^accepted\b/i.test(purpose);
  const sales=d?roundMoney(d.lines.reduce((a,b)=>a+(b.sale??0),0)):0;
  const hasContract=i.contract>0 && Number.isFinite(i.contract);
  const worksheet=(invoice||proposed||accepted)&&sales>0;
  const price=excluded||options?null:hasContract?roundMoney(i.contract):worksheet?sales:null;
  const basis=excluded?"Cost plus or advance":options?"Requote pending":!price?"Price pending":
    hasContract?"Net contract":invoice?"Net invoice reference":accepted?"Accepted estimate":"Proposal only";
  const conflict=price!==null && hasContract && worksheet && sales!==price;
  const profit=price===null?null:roundMoney(price*pct/100);
  const grossLimit=price!==null && i.receipt ? roundMoney(price*(1-i.receipt.grossPct/100)+i.fixed) : null;
  const limit=price===null||profit===null?null:Math.min(roundMoney(price-profit),grossLimit??Infinity);
  // Accepted jobs already carry the owner service lines in the direct budget.
  // Reserve the owner cost once before calculating how much is available to trades.
  const office=i.receipt?.ownerCost ?? (validOffice(i.office)?officeTotal(i.office):null);
  const other=office===null||limit===null?null:roundMoney(limit-office-i.fixed-(i.reserve??0));
  const review=d?tradeReview(d):null;
  const booked=roundMoney(i.posted+i.committed);
  const known=review?.known??0;
  // A worksheet often includes the posted charges. Use the larger subtotal
  // as a floor until individual overlaps can be verified.
  const used=Math.max(booked,known);
  const remaining=other===null?null:roundMoney(other-used);
  const forecast=price!==null && hasContract && !conflict && office!==null && (i.receipt || !i.office?.draft) ? i.forecast : null;
  const variance=forecast===null || limit===null?null:roundMoney(limit-forecast);
  const baseRoom=i.baseline===null || forecast===null || limit===null?null:roundMoney(limit-i.baseline);
  const gap=variance??remaining;
  return {pct,basis,price,profit,limit,office,other,fixed:i.fixed,booked,known,used,remaining,
    missing:review?.missing??null,forecast,variance,baseRoom,conflict,
    draft:!i.receipt && !!i.office?.draft,excess:gap===null?null:Math.max(0,-gap)};
}
export type CostTarget=ReturnType<typeof costTarget>;
