import {sum,type Forecast,type Move,type Job} from "./model.ts";

const receipts=new Set(["Client payment","Invoice","Lender draw"]);
const isProject=(m:Move)=>!!m.amount&&(!!m.job||m.source==="Scenario job"||(m.amount>0&&receipts.has(m.kind)));
const keyFor=(m:Move)=>m.source==="Scenario job"?m.id.slice(0,m.id.lastIndexOf(":"+m.kind+":")):"job:"+m.job;
export function cashAmounts(rows:Move[]){
 const incoming=sum(rows.filter(m=>m.amount>0));
 const outgoing=-sum(rows.filter(m=>m.amount<0))||0;
 return {incoming,outgoing,net:incoming-outgoing};
}
type Group={key:string;name:string;job?:Job;rows:Move[];pending:Move[];removed:Move[]};
export function projectCash(f:Forecast,end:string){
 const groups=new Map<string,Group>();
 for(const job of f.jobs){
  if(f.selected.has(job.id)){
   const key="job:"+job.id;
   groups.set(key,{job,key,name:job.name,rows:[],pending:[],removed:[]});
  }
 }
 const rows=f.events.filter(m=>isProject(m)&&m.date>=f.start&&m.date<=end).sort((a,b)=>a.date.localeCompare(b.date));
 const pending=f.pending.filter(isProject),removed=f.removed.filter(isProject);
 for(const [field,list] of [["rows",rows],["pending",pending],["removed",removed]] as const){
  for(const m of list){
   const key=keyFor(m);
   const job=f.jobs.find(j=>j.id===m.job);
   const name=job?.name??(m.source==="Scenario job"?m.label+" · What if":"No job linked");
   const group:Group=groups.get(key)??{job,key,name,rows:[],pending:[],removed:[]};
   group[field].push(m);
   groups.set(key,group);
  }
 }
 return {rows,pending,removed,jobs:[...groups.values()].sort((a,b)=>cashAmounts(b.rows).incoming-cashAmounts(a.rows).incoming||a.name.localeCompare(b.name))};
}
