import {day,month,sum,type Forecast,type Move} from "./model.ts";
import {projectCash} from "./project-cash.ts";

// Start with the selected scenario's events, in cents. Never add the labor
// breakdown to receipts. A customer payment already contains that funding.
export function cashBridge(f:Forecast) {
 const through=day(month(f.start,12),-1);
 const jobs=projectCash(f,through);
 const projectRows=new Set(jobs.rows);
 const rows=f.events.filter(m=>m.date>=f.start&&m.date<=through);
 const grouped={
   "Already sent to vendors":[], "Already paid to owners":[],
   "Client payments":[], "Other money in":[],
   "Job payments still ahead":[], "Pay and payroll costs":[],
   "Credit card payments":[], "Other company payments":[]
 } satisfies Record<string,Move[]>;
 const groups:Record<keyof typeof grouped,Move[]>=grouped;
 for(const m of rows){
   if(m.source==="Issued payment"||m.issuedOn)groups["Already sent to vendors"].push(m);
   else if(m.source==="Owner draw")groups["Already paid to owners"].push(m);
   else if(m.amount>0)groups[projectRows.has(m)?"Client payments":"Other money in"].push(m);
   else if(projectRows.has(m))groups["Job payments still ahead"].push(m);
   else if(["Payroll","Owner pay","Payroll tax"].includes(m.kind))groups["Pay and payroll costs"].push(m);
   else if(m.kind==="Card payment")groups["Credit card payments"].push(m);
   else groups["Other company payments"].push(m);
 }
 const lines=Object.entries(groups).filter(([,items])=>items.length).map(([name,items])=>{
   const reasons=new Map<string,number>();
   for(const m of items){
     const title=projectRows.has(m)?(f.jobs.find(j=>j.id===m.job)?.name??m.label):
       m.source==="Owner draw"?m.label:m.kind;
     reasons.set(title,(reasons.get(title)??0)+m.amount);
   }
   return {name,amount:sum(items),reasons:[...reasons]};
 });
 const change=lines.reduce((s,line)=>s+line.amount,0);
 const opening=f.days[0]?.opening??0;
 const ending=opening+change;
 const matches=f.days[0]?.date===f.start&&ending===f.days.find(d=>d.date===through)?.cash;
 const conditional=sum(rows.filter(m=>m.amount>0&&m.progress&&["lender","garage","house","change"].includes(m.progress.phase)));
 return {opening,ending,change,through,lines,matches,conditional};
}

// Keep every bill and all non-lender deposits on the selected plan's dates.
// On each morning, only lender cash delayed from earlier days is missing.
// A late payment arriving today is still unavailable until after today's bills.
export function lenderDelay(f:Forecast) {
 const lenderJobs=new Set(f.jobs.filter(j=>j.progressBasis==="bank").map(j=>j.id));
 const end=month(f.start,12);
 const moves=f.events.filter(m=>m.date>=f.start&&m.date<end&&m.amount>0&&
   (m.kind==="Lender draw"||m.progress?.phase==="lender"||
     (lenderJobs.has(m.job)&&(m.kind==="Invoice"||m.kind==="Client payment"))));
 if(!moves.length)return null;
 const deltas=new Map<string,number>();
 for(const m of moves){
   const from=day(m.date,1),until=day(m.date,31);
   deltas.set(from,(deltas.get(from)??0)+m.amount);
   deltas.set(until,(deltas.get(until)??0)-m.amount);
 }
 let missed=0,lowest=Infinity,date="",first="";
 for(const d of f.days){
   if(d.date>=end)break;
   missed+=deltas.get(d.date)??0;
   const cash=d.low-missed;
   if(cash<0&&!first)first=d.date;
   if(cash<lowest){lowest=cash;date=d.date}
 }
 return {date,lowest,first,amount:sum(moves)};
}
