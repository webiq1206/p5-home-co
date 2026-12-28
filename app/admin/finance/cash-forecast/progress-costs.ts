import {allocate} from "../../../lib/finance/project-books.ts";
import type {Job} from "./model.ts";
import type {ProgressPlan} from "./progress-plan.ts";

type Schedule = ProgressPlan["jobs"][number];
type CostLine = NonNullable<Job["costLines"]>[number];
type Link = {indices:number[]; spent:number; savedBudget?:number; source?:CostLine};

// The schedule owns timing. Only a current, uniquely linked job projection
// can replace its remaining costs. A stale worksheet or partial import
// supplies neither a budget delta nor permission to release vendor cash.
export function currentInstallments(j:Job,p:Schedule,links:Link[],remaining:Map<number,number>,
  reserved:number,declined:number,approved:boolean) {
  if(!j.liveCost||p.mode==="advance"||!p.costs.length||!j.budget||j.actual<0||
      (j.approved&&!approved)||j.remaining<j.committed)return;
  const base=p.costs.flatMap(([,,,phase],i)=>
    phase==="base"||phase==="invoice"||phase==="lender"||phase==="change"&&approved?[i]:[]);
  const original=base.reduce((n,i)=>n+p.costs[i][2],0);
  if(!original)return;
  // Lender money paid directly to trades and retained funds are outside
  // P5's checks. A proposed office split alone never reduces a lender cost.
  const direct=p.mode==="bank"?p.draws.reduce((n,d)=>n+d[3]-d[2],0):0;
  const retained=p.mode==="bank"?p.holds.reduce((n,h)=>n+h[1],0):0;
  const guide=p.mode==="fixed"&&!j.salaryAssigned&&!j.salaryRemaining?
    p.guide?.labor.reduce((n,[phase,v])=>phase==="base"?n+v:n,0)??0:0;
  const payroll=j.salaryRemaining||(
    guide&&original+p.spent+guide===p.budget?guide:0
  );
  const omitted=declined<0?0:remaining.get(declined)??0;
  const target=j.remaining-reserved-(j.unpostedCost??0)-payroll-direct-retained-omitted;
  if(!Number.isSafeInteger(target)||target<0)return;
  const updated=new Map<number,number>();
  const replace=(indices:number[],weights:number[],value:number)=>{
    const total=weights.reduce((n,v)=>n+v,0);
    if(!total)return;
    const amounts=allocate(weights,total,value);
    indices.forEach((i,k)=>updated.set(i,amounts[k]));
  };
  // Use the actual estimate identifiers even when a worksheet still has
  // the old price. The provider's projection includes both paid and unpaid
  // costs and open orders. Match each once, retiring earliest payments first.
  for(const {indices,source,spent,savedBudget} of links){
    if(!source||source.projection==null||source.budget===null||
       links.filter(v=>v.source===source).length!==1||
       indices.some(i=>i===declined||!base.includes(i))||
       source.actual<spent||source.committed<0)continue;
    const trade=indices.reduce((n,i)=>n+p.costs[i][2],0);
    if(savedBudget!==trade+spent)continue; // mixed labor, credits or other scope
    const dates=[...indices].sort((a,b)=>p.costs[a][0].localeCompare(p.costs[b][0]));
    const gross=source.complete?0:Math.max(0,source.projection-spent);
    replace(dates,dates.map(i=>p.costs[i][2]),gross);
    let applied=Math.max(0,source.actual+source.committed-spent);
    for(const i of dates){
      const amount=updated.get(i)!;
      const offset=Math.min(applied,amount);
      updated.set(i,amount-offset);
      applied-=offset;
    }
  }
  // A locked job-level budget need not map one-to-one to the old worksheet.
  // Spread only the unassigned remainder over open, uncommitted allowances.
  // Never revive a settled trade or silently treat a missing date as paid.
  const assigned=[...updated.values()].reduce((n,v)=>n+v,0);
  if(assigned>target)return;
  const other=base.filter(i=>i!==declined&&!updated.has(i));
  const open=other.filter(i=>remaining.get(i));
  const prior=open.reduce((n,i)=>n+remaining.get(i)!,0);
  const gap=target-assigned;
  if(open.length)replace(open,open.map(i=>remaining.get(i)!),gap);
  return {updated,payroll,undated:open.length?0:gap,estimated:gap!==prior};
}
