import {money,type Book,type Scenario,type Move,type Forecast} from "./model.ts";
import {stamp} from "./MapChart.tsx";
import type {MapView} from "./map-reserves.ts";

export function incorporate(book:Book,s:Scenario):Book{
 const b=book.base;
 // Only adopt planning edits the baseline can represent. Moving, rather
 // than copying, entries preserves occurrence IDs without duplicates.
 const combine=<T,>(a:T[]=[],b:T[]=[],key:(item:T)=>string)=>
   Array.from(new Map([...a,...b].map(i=>[key(i),i])).values());
 const base:Scenario={...b,entries:[...b.entries,...s.entries],
   changes:combine(b.changes,s.changes,c=>c.id),
   dates:combine(b.dates,s.dates,c=>String(c.job)),
   allocations:combine(b.allocations,s.allocations,c=>c.job+":"+c.phase),
   drawDates:combine(b.drawDates,s.drawDates,c=>c.id),
   paySplits:[...b.paySplits??[],...s.paySplits??[]],
   expenses:[...b.expenses??[],...s.expenses??[]]};
 let rules=book.rules;
 if(s.reservePlan){
   const {minimum,...rest}=s.reservePlan;
   base.reservePlan=rest;
   rules={...rules,minimum:minimum??rules.minimum};
 }
 return {...book,base,rules,cases:book.cases.filter(c=>c.id!==s.id)};
}

export function eventDiff(before:Forecast,after:Forecast){
 const prior=new Map(before.events.map(m=>[m.id,m]));
 const changes:{from?:Move;to?:Move}[]=[];
 for(const m of after.events){
   const old=prior.get(m.id);prior.delete(m.id);
   if(!old||m.date!==old.date||m.amount!==old.amount||m.label!==old.label)changes.push({from:old,to:m});
 }
 return [...changes,...Array.from(prior.values(),from=>({from,to:undefined}))];
}

export function Comparison({original,view,before,after,focus,expanded=true}:{expanded?:boolean;original:MapView;view:MapView;before:Forecast;after:Forecast;focus:string}){
 const changed=eventDiff(before,after);
 const text=(m?:Move)=>m?stamp(m.date,true)+" · "+money(m.amount):"None";
 const values=(v:MapView)=>{
   const r=v.months.find(m=>m.start===focus)??v.months[0];
   const firstPay=v.days.find(p=>p.items.some(m=>m.kind==="Owner pay"||m.kind==="Payroll"));
   const end=r.points.at(-1)!;
   return [money(r.closing),money(r.low.outside)+" · "+stamp(r.low.date),money(r.low.short),
   v.all.first?stamp(v.all.first,true):"None",String(v.all.below.length),
   money(v.all.low.short)+" · "+stamp(v.all.low.date,true),money(v.all.closing),
   firstPay?money(firstPay.outside)+" · "+stamp(firstPay.date):"Check dates",money(end.plannedOperating),money(end.plannedTax),money(end.cash-end.restricted-end.plannedOperating-end.plannedTax),
   v.available===null?"Needs review":money(v.available)];
 };
 const a=values(original),b=values(view);
 return <details id="mp-impact" className="mp-compare" open={expanded}>
  <summary>See all changes · {changed.length} {changed.length===1?'payment':'payments'}</summary>
  <div className="mp-compare-line"><b>Measure</b><b>Saved plan</b><b>Preview</b></div>
  {["Month close","Month low","Month gap","First gap","Days short","Worst gap","Final close","Next payroll low","Operating plan","Tax plan","Month after reserves and holds","Safe to spend"].map((label,i)=><div key={label} className="mp-compare-line"><span>{label}</span><span>{a[i]}</span><b>{b[i]}</b></div>)}
  <MetricDiff amount={view.all.closing-original.all.closing}/>
  <details><summary>Review affected dates</summary>
    {changed.length===0&&<p>No bank movements changed. Review settings, transfers and scenario assumptions separately.</p>}
    {changed.map(x=><p key={x.from?.id??x.to?.id}>{(x.to??x.from)?.label}<small>{text(x.from)} → {text(x.to)}</small></p>)}
  </details>
 </details>;
}
function MetricDiff({amount}:{amount:number}){return <p>Change in ending bank cash <b>{money(amount)}</b></p>}
