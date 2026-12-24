import {blank,type Scenario} from "./model.ts";

// Use the existing editable plan name as the designation. This also permits
// old saved revisions to open without a database migration.
export const bestPrefix="Best case · ";
export function firstView(cases:Scenario[]) {
 const best=cases.filter(s=>s.name.startsWith(bestPrefix));
 return best.length===1?best[0].id:"base";
}
export function canCombine(s:Scenario) {
 return !!s.changes.length&&!s.entries.length&&!s.cancel.length&&!s.include?.length&&
  !s.dates?.length&&!s.trialJobs?.length&&!s.overrun&&!s.excludeKinds?.length;
}
export function combinedView(parts:Scenario[]):Scenario|undefined {
 if(parts.length<2)return parts[0];
 if(!parts.every(canCombine))return;
 const changes=parts.flatMap(s=>s.changes);
 if(new Set(changes.map(c=>c.id)).size!==changes.length)return;
 return {...blank("Combined preview","preview"),changes};
}
