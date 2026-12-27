import {money,plan,type Forecast,type Snapshot,type Book,type Scenario,type Mode,type Move} from "./model.ts";
import {committedView,decisions} from "./cfo.ts";
import {mapFor,type MapView,type Period} from "./map-reserves.ts";

export type ScopeFlags={construction:boolean;changes:boolean};
export type ScopeControl=ScopeFlags&{choose:(all:boolean)=>void};
type Version={f:Forecast;map:MapView};
const phaseOf=(m:Move)=>m.progress?.phase??m.planPhase;
const nameOf=(phase:string)=>({house:"House",garage:"Garage",change:"Change order"}[phase]??"Construction");

export function scopeLabel(can:ScopeFlags,on:ScopeFlags){
 const labels=[];
 if(can.construction)labels.push("Proposed construction "+(on.construction?"included":"excluded"));
 if(can.changes)labels.push("Pending changes "+(on.changes?"included":"excluded"));
 return labels.join(" · ");
}

export function checkMessages(d:Snapshot,f:Forecast,view:MapView){
 const names=new Map(f.jobs.map(j=>[j.id,j.name]));
 return [...new Set([...view.failures,...f.errors,
   ...view.problems.filter(v=>v.startsWith("Possible duplicate")),
   ...d.integrityChecks??[],...d.warnings,
   ...(d.progressFailed&&!d.progressDate?["Project schedule unavailable. Verify deposits and job costs."]:[]),
   ...(f.incompleteReceipts?["Some receipts are missing dates or need review. These totals may be incomplete."]:[]),
   ...(f.conditionalReceipts?["Some deposits still depend on approval or funding."]:[]),
   ...f.issues.map(i=>[names.get(i.job),i.title,i.detail].filter(Boolean).join(" · ")),
   ...view.problems])];
}

export function coverageNotes(d:Snapshot,f:Forecast,view:MapView){
 const names=new Map(f.jobs.map(j=>[j.id,j.name]));
 const details=(title:string,rows:Move[])=>rows.filter(m=>m.amount).map(m=>
    [title,names.get(m.job),m.label,m.date||"Check date",money(m.amount)].filter(Boolean).join(" · "));
 return [...checkMessages(d,f,view).filter(t=>!view.problems.includes(t)),
    ...details("Outside scheduled cash",f.pending),...details("Excluded from this plan",f.removed)];
}

// Recalculate each end of the comparison with identical dates, edits, case and outlook.
// A proposal changes both sides of cash. A contract price is never an extra deposit.
export function compareScope(raw:Snapshot,current:Version,book:Book,mode:Mode,scenario:Scenario|undefined,on:ScopeFlags){
 const candidates=raw.moves.filter(m=>m.optionalScope&&!m.issuedOn&&!m.committed&&m.source==="Progress plan");
 const can={construction:candidates.some(m=>phaseOf(m)!=="change"),changes:candidates.some(m=>phaseOf(m)==="change")};
 if(!can.construction&&!can.changes)return null;
 const baseActive=!candidates.some(m=>m.ownerExpected)&&!(can.construction&&on.construction||can.changes&&on.changes);
 const fullActive=(!can.construction||on.construction)&&(!can.changes||on.changes);
 function recalc(d:Snapshot){
   const f=plan(d,book,mode,scenario);
   return {f,map:mapFor(d,f,book,scenario,decisions(d,f,book,mode,scenario,true))};
 }
 const base=baseActive?current:recalc(committedView(raw,false,false));
 const full=fullActive?current:recalc(committedView(raw,true,true));
 const phases=new Map<string,{job:number;title:string;change:boolean}>();
 const keys=new Map<string,string>();
 const jobs=new Map(raw.jobs.map(j=>[j.id,j.name]));
 for(const m of candidates){
   const phase=phaseOf(m)??"construction",key=m.job+":"+phase;
   phases.set(key,{job:m.job,title:(jobs.get(m.job)??"Check project")+" · "+nameOf(phase),change:phase==="change"});
   keys.set(m.id,key);
 }
 for(const m of raw.moves){
   const key=m.job+":"+m.planPhase;
   if(m.source==="Progress plan"&&m.planPhase&&phases.has(key)&&!m.issuedOn&&!m.committed)keys.set(m.id,key);
 }
 const byYear=new Map<string,{base:Period;full:Period;current:Period}>();
 for(const v of current.map.years){
   const a=base.map.years.find(y=>y.start===v.start&&y.end===v.end);
   const b=full.map.years.find(y=>y.start===v.start&&y.end===v.end);
   if(a&&b)byYear.set(v.start.slice(0,4),{base:a,full:b,current:v});
 }
 const issues=[...new Set([...base.map.failures,...full.map.failures])];
 if(byYear.size!==current.map.years.length)issues.push("The two forecasts cover different dates. Check the forecast window.");
 const missing=new Set<string>();
 const keyFor=(m:Move)=>keys.get(m.splitOf??m.id);
 const scheduled=new Set<string>();
 for(const p of full.f.days)for(const m of p.items){
   if(m.amount)scheduled.add(m.splitOf??m.id);
 }
 for(const m of candidates){
   if(m.amount&&!scheduled.has(m.id))missing.add(phases.get(keys.get(m.id)!)!.title+" · "+m.label+" has no receipt in the full forecast. Review its date, job status and exclusions.");
 }
 for(const m of [...full.f.pending,...full.f.removed]){
   const key=keyFor(m);
   if(key&&m.amount<0)missing.add(phases.get(key)!.title+" · "+m.label+" has no payment in the full forecast.");
 }
 const phaseTotals=(period:Period)=>{
   const totals=new Map([...phases].map(([key,info])=>[key,{...info,key,incoming:0,outgoing:0}]));
   for(const p of period.points)for(const m of p.items){
     const key=keyFor(m),part=key&&totals.get(key);
     if(!part)continue;
     if(m.amount>0)part.incoming+=m.amount;
     else part.outgoing-=m.amount;
   }
   return [...totals.values()];
 };
 // Job-level rounding or a matching rule can change other scheduled rows.
 // A difference in receipts and an equal difference in costs must not cancel.
 for(const [year,{base:a,full:b}] of byYear){
   const parts=phaseTotals(b);
   const otherIn=b.incoming-a.incoming-parts.reduce((s,p)=>s+p.incoming,0);
   const otherOut=b.outgoing-a.outgoing-parts.reduce((s,p)=>s+p.outgoing,0);
   if(otherIn||otherOut)missing.add(year+" · Check changes outside the listed proposals. Receipts change by "+
     money(otherIn)+" and payments by "+money(otherOut)+".");
 }
 const defaultYear=current.map.years.find(y=>y.start.endsWith("-01-01")&&y.end.endsWith("-12-31")&&
   phaseTotals(byYear.get(y.start.slice(0,4))?.full??y).some(m=>m.incoming||m.outgoing))??
   current.map.years.find(y=>y.start.endsWith("-01-01")&&y.end.endsWith("-12-31"))??current.map.years[0];
 return {byYear,can,baseActive,fullActive,defaultYear:defaultYear.start.slice(0,4),issues,
    reviews:[...new Set([...missing,...full.f.errors,...base.f.errors,
      ...full.map.problems.filter(v=>v.startsWith("Possible duplicate")).map(v=>"Proposed work · "+v)])],phaseTotals};
}
export type ScopeComparison=ReturnType<typeof compareScope>;
