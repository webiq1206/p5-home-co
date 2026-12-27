import {committedView} from "./cfo.ts";
import {classifyJobs,enabled} from "./projects.ts";
import {money,type Book,type Move,type Scenario,type Snapshot} from "./model.ts";

/** These preferences live only in the current preview, never in shared records. */
export type ProjectChoices=Record<string,boolean>;
export const projectKey=(id:number)=>"project:"+id;
export const phaseKey=(id:number,phase:string)=>"phase:"+id+":"+phase;
const phaseOf=(m:Move)=>m.progress?.phase??m.planPhase??"construction";
const phaseTitle=(phase:string)=>({house:"House",garage:"Garage",change:"Change order",planning:"Preconstruction"}[phase]??"Construction");

export function projectView(raw:Snapshot,book:Book,choices:ProjectChoices={},scenario?:Scenario){
 const defaults=new Set<string>();
 const candidates=new Map<number,Set<string>>();
 for(const m of raw.moves){
   if(m.source!=="Progress plan"||!m.optionalScope||m.issuedOn||m.committed)continue;
   if(m.ownerExpected)defaults.add(phaseKey(m.job,phaseOf(m)));
   const list=candidates.get(m.job)??new Set<string>();
   candidates.set(m.job,list.add(phaseOf(m)));
 }
 const jobs=classifyJobs(raw.jobs,book);
 const closed=jobs.filter(j=>j.stage==="Completed"||j.stage==="Cancelled");
 const rows=jobs.filter(j=>j.stage!=="Completed"&&j.stage!=="Cancelled").map(j=>{
   const key=projectKey(j.id),initial=enabled(j,scenario),on=typeof choices[key]==="boolean"?choices[key]:initial;
   const parts=[...candidates.get(j.id)??[]].map(phase=>{
     const child=phaseKey(j.id,phase);
     const expected=defaults.has(child);
     return {key:child,phase,expected,title:phase==="change"&&expected?"Expected change · forecast only":phaseTitle(phase),on:on&&(choices[child]??expected)};
   });
   const pending=j.pending-(j.constructionPlan?.linkedPending??0);
   const note=pending>0&&!parts.some(p=>p.phase==="change")?"No separate payment schedule for the "+money(pending)+" pending change.":undefined;
   return {id:j.id,name:j.name,stage:j.stage,key,initial,on,parts,note};
 }).sort((a,b)=>Number(a.stage==="Potential")-Number(b.stage==="Potential")||a.name.localeCompare(b.name));
 const include=rows.filter(j=>j.on&&!j.initial).map(j=>j.id);
 const exclude=rows.filter(j=>!j.on&&j.initial).map(j=>j.id);
 const phases=new Set(rows.flatMap(j=>j.parts.filter(p=>p.on).map(p=>p.key)));
 const changedPhase=rows.some(j=>j.on&&j.parts.some(p=>p.on!==p.expected));
 const active=!!(include.length||exclude.length||changedPhase);
 const filtered=committedView(raw,false,false,m=>phases.has(phaseKey(m.job,phaseOf(m))));
 const d=active?{...filtered,previewJobs:{include,exclude}}:filtered;
 const count=rows.filter(j=>j.on).length,total=rows.length;
 const proposals=phases.size+rows.filter(j=>j.on&&j.stage==="Potential").length;
 const summary=count+" of "+total+(total===1?" project":" projects")+(proposals?" · "+proposals+(proposals===1?" proposal on":" proposals on"):"");
 const notes=rows.flatMap(j=>[
   (j.on?"Included":"Excluded")+" · "+j.name+(j.stage==="Potential"?" (proposal)":""),
   ...j.parts.map(p=>(p.on?"Included":"Excluded")+" · "+j.name+" · "+p.title+" (proposed)"),
   ...(j.note?[j.name+" · "+j.note]:[])
 ]);
 if(closed.length)notes.push("Closed or canceled · "+closed.map(j=>j.name).join(", "));
 if(exclude.length||rows.some(j=>!j.on)||closed.length)notes.push("Recorded invoices, bills and commitments stay in the forecast even when projects are off.");
 const off=rows.reduce((n,j)=>n+j.parts.filter(p=>!p.on).length+Number(!j.on&&j.stage==="Potential"),0);
 return {d,rows,choices,closed,active,summary,notes,count,total,proposals,off};
}
export type ProjectView=ReturnType<typeof projectView>;

export function switchProject(selection:ProjectView,key:string):ProjectChoices {
 const next={...selection.choices};
 for(const row of selection.rows){
   if(row.key===key){
     if(row.on===row.initial)next[key]=!row.on;
     else delete next[key];
     return next;
   }
   const part=row.parts.find(p=>p.key===key);
   if(row.on&&part){
     if(part.on!==part.expected)delete next[key];
     else next[key]=!part.on;
     return next;
   }
 }
 return next;
}
