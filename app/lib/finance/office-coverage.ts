import {rateFor, totalHours, validOffice, type OfficePlan} from "./office-budget.ts";
import {ownership} from "./p5-labor.ts";
import {roundMoney} from "./engines.ts";

export type OfficeJob = {
  id:number; name:string; status:string; plan?:OfficePlan|null;
  start:string|null; finish:string|null; active:boolean;
  prior:number; posted:number;
};

export function isOfficeTime(item:string|null) {
  if(!item)return false;
  const label=item.split(":").pop()!.trim();
  const code=label.match(/^(?:PB-)?01-31-0[345](?=$|[\s|:])/i)?.[0];
  return ownership(label,code).office;
}

const stamp=(iso:string)=>Date.parse(iso+"T00:00:00Z");
function monthlyHours(j:OfficeJob,today:string) {
  const p=j.plan;
  if(!validOffice(p))return {hours:0,source:"Office budget missing"};
  const month=today.slice(0,7);
  const end=Date.UTC(+month.slice(0,4),+month.slice(5,7),1);
  const begin=stamp(month+"-01");
  const override=p.monthPlan?.month===month?p.monthPlan:null;
  if(!["Active","Ready to Start","Substantial Completion","Closeout"].includes(j.status) ||
      (j.start&&j.start>today) || (j.finish&&j.finish<today))
    return {hours:0,source:"Outside active work"};
  // A dated office plan can cover signed preconstruction without activating
  // a proposed build in the cash forecast or recognizing a deposit as income.
  if(override)return {hours:override.hours,source:"Monthly plan"};
  if(!j.active || p.draft)return {hours:0,source:"No confirmed schedule"};
  if(!j.start || !j.finish || j.finish<j.start)return {hours:0,source:"Dates needed"};
  const from=stamp(j.start),to=stamp(j.finish)+86400000;
  const progress=(date:number)=>roundMoney(totalHours(p)*Math.max(0,Math.min(1,(date-from)/(to-from))));
  return {hours:roundMoney(progress(end)-progress(begin)),source:"Job dates"};
}

// Integer cents. Allocate a single pool according to the office dollars each
// job can cover. Residual cents go to the largest remainders with stable IDs.
export function shareCents(pool:number,weights:{id:number;limit:number}[]){
  if(!Number.isSafeInteger(pool)||pool<0||weights.some(w=>!Number.isSafeInteger(w.limit)||w.limit<0))
    throw new Error("Check operating costs and hours.");
  const total=weights.reduce((s,w)=>s+w.limit,0);
  const available=Math.min(pool,total);
  const rows=weights.map(w=>{
    const exact=total?available*(w.limit/total):0;
    const paid=Math.min(w.limit,Math.floor(exact));
    return {...w,paid,fraction:exact-paid};
  });
  let left=available-rows.reduce((s,w)=>s+w.paid,0);
  for(const row of [...rows].sort((a,b)=>b.fraction-a.fraction || a.id-b.id)){
    if(left>0&&row.paid<row.limit){row.paid++;left--;}
  }
  return {byJob:new Map(rows.map(r=>[r.id,r.paid])),recovered:available,uncovered:pool-available};
}

export function officeCoverage(jobs:OfficeJob[],today:string,planCents:number|null,postedCents:number|null){
  const rows=jobs.map(j=>{
    const p=j.plan,rate=rateFor(p);
    const planned=monthlyHours(j,today);
    const available=validOffice(p)?Math.max(0,roundMoney(totalHours(p)-j.prior)):0;
    // Recorded hours replace, rather than supplement, the overlapping part of a plan.
    const used=roundMoney(Math.min(available,Math.max(j.posted,planned.hours)));
    const actual=Math.min(available,j.posted);
    const source=j.posted>planned.hours?"Recorded time":planned.source;
    return {id:j.id,name:j.name,source,rate,used,posted:j.posted,
      over:Math.max(0,roundMoney(j.posted-available)),draft:!!p?.draft,
      limit:Math.round(used*rate*100),actualLimit:Math.round(actual*rate*100)};
  });
  const budget=planCents===null?null:shareCents(planCents,rows);
  const actual=postedCents===null?null:shareCents(postedCents,rows.map(r=>({id:r.id,limit:r.actualLimit})));
  return {budget,actual,rows:rows.map(r=>({...r,share:budget?.byJob.get(r.id)??null,assigned:actual?.byJob.get(r.id)??null}))};
}
