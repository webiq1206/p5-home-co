import {blank,type Scenario} from "./model.ts";

// Use the existing editable plan name as the designation. This also permits
// old saved revisions to open without a database migration.
export const bestPrefix="Best case · ";
export function firstView(cases:Scenario[]) {
 const best=cases.filter(s=>s.name.startsWith(bestPrefix));
 return best.length===1?best[0].id:"base";
}
export function canCombine(s:Scenario) {
 return !s.allocations?.length&&!s.paySplits?.length&&!s.expenses?.length&&!s.drawDates?.length&&!s.reservePlan&&
  !!s.changes.length&&s.entries.every(e=>e.repeat==="Once")&&!s.cancel.length&&!s.include?.length&&
  !s.dates?.length&&!s.trialJobs?.length&&!s.overrun&&!s.excludeKinds?.length;
}
export function combinedView(parts:Scenario[]):Scenario|undefined {
 if(parts.length<2)return parts[0];
 if(!parts.every(canCombine))return;
 const changes=parts.flatMap(s=>s.changes);
 if(new Set(changes.map(c=>c.id)).size!==changes.length)return;
 // A split payment belongs to a single scenario. Two sets of additions
 // can duplicate the same money under different entry IDs.
 const split=parts.filter(s=>s.entries.length);
 if(split.length>1)return;
 const entries=split[0]?.entries??[];
 if(entries.some(e=>parts.some(s=>s!==split[0]&&s.changes.some(c=>c.id===e.id))))return;
 return {...blank("Combined preview","preview"),entries:entries.map(e=>({...e})),changes};
}
