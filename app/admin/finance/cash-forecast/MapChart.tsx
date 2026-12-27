import {useState} from "react";
import {money} from "./model.ts";
import type {Period} from "./map-reserves.ts";
import "./map-chart.css";

export const stamp=(date:string,long=false)=>new Date(date+"T12:00Z").toLocaleDateString("en-US",{timeZone:"UTC",month:"short",day:"numeric",year:long?"numeric":undefined});
export const label=(date:string)=>new Date(date+"T12:00Z").toLocaleDateString("en-US",{timeZone:"UTC",month:"short",year:"numeric"});

const scaleNumber=new Intl.NumberFormat("en-US",{notation:"compact",style:"currency",currency:"USD",maximumFractionDigits:2});
function periodName(row:Period){
 const end=Number(row.end.slice(-2));
 if(row.start.endsWith("-01")&&end>=28)return label(row.start);
 return stamp(row.start)+(row.start===row.end?"":"–"+end)+", "+row.start.slice(0,4);
}

// Choose round tick values in cents, always keeping zero in view.
function scale(values:number[]){
 const min=Math.min(0,...values),max=Math.max(0,...values);
 const span=Math.max(1,max-min);
 const base=10**Math.floor(Math.log10(span/3));
 const step=Math.max(1,Math.round(base*[1,2,2.5,5,10].find(m=>base*m>=span/4)!));
 const bottom=Math.floor(min/step)*step;
 const top=Math.max(bottom+step,Math.ceil(max/step)*step);
 const ticks=Array.from({length:1+Math.round((top-bottom)/step)},(_,n)=>top-n*step);
 return {ticks,y:(v:number)=>7+86*(top-v)/(top-bottom)};
}

export function MapChart({months,all,focus,onSelect,minimum}:{months:Period[];all:Period[];focus:string;minimum:number;onSelect:(r:Period,focus?:"Money in"|"Money out"|"Lowest cash after savings")=>void}){
 const [wide,setWide]=useState(false),[balance,toggle]=useState(false);
 const [cursor,point]=useState(""),[hover,preview]=useState("");
 const rows=wide?all:months;
 const selected=rows.find(r=>r.start===cursor)??rows.find(r=>r.start===focus)??rows[0];
 const current=rows.find(r=>r.start===hover)??selected;
 const series=balance?[rows.map(r=>r.low.outside),rows.map(()=>minimum)]:[rows.map(r=>r.incoming),rows.map(r=>r.outgoing)];
 const names=balance?["Lowest cash after savings","Minimum"]:["Money in","Money out"];
 const {ticks,y}=scale(series.flat());
 const last=rows.length-1,index=rows.indexOf(current),pinned=rows.indexOf(selected);
 const x=(i:number)=>last?100*i/last:50;
 const intervals=last>=8?4:Math.min(2,last);
 const dates=Array.from({length:intervals+1},(_,i)=>Math.round(last*i/(intervals||1)));
 const showDay=last>0&&last<8&&rows.some((r,i)=>i&&r.start.slice(0,7)===rows[i-1].start.slice(0,7));
 return <section className="mp-chart" aria-label="Cash flow chart">
  <div className="mc-head" onPointerEnter={()=>preview("")} onFocus={()=>preview("")}>
   <button className="mp-link" aria-label={"Open "+periodName(selected)} onClick={()=>onSelect(selected)}>
     {periodName(current)} <span aria-hidden="true">›</span>
   </button>
   <div className="mc-options">
    <button aria-pressed={balance} onClick={()=>toggle(!balance)}>{balance?"Money in & out":"Show cash lows"}</button>
    {months!==all&&<button aria-pressed={wide} onClick={()=>setWide(!wide)}>{wide?"Selected year":"Full plan"}</button>}
   </div>
   <div className="mc-legend">{series.map((line,i)=>{
    const first=current.points.find(p=>i?p.outgoing:p.incoming);
    return <button type="button" key={i} onClick={()=>onSelect(selected,balance?"Lowest cash after savings":i?"Money out":"Money in")}>
     <span>{names[i]}</span><b>{money(line[index])} ›</b>
     {!balance&&first&&<small>First on {stamp(first.date)}</small>}
    </button>;
   })}</div>
  </div>
  <div className="mc-grid">
   <div className="mc-scale" aria-hidden="true">
    {ticks.map(t=><span key={t} style={{top:y(t)+"%"}}>{scaleNumber.format(t/100)}</span>)}
   </div>
   <div className="mc-plot">
    <svg viewBox="0 0 100 100" preserveAspectRatio="none" role="img" aria-label={names.join(" and ")+" from "+stamp(rows[0].start,true)+" to "+stamp(rows[last].end,true)}>
     {ticks.map(v=><line key={v} x1="0" x2="100" y1={y(v)} y2={y(v)} stroke={v===0?"#bdc9c3":"#dfe6e1"} vectorEffect="non-scaling-stroke"/>)}
     <line x1={x(index)} x2={x(index)} y1="0" y2="100" stroke="#70897e" vectorEffect="non-scaling-stroke"/>
     {series.map((s,i)=><polyline key={i} points={s.map((a,j)=>x(j)+","+y(a)).join(" ")} fill="none" stroke={i?"var(--mc-out)":"var(--mc-in)"} strokeWidth={2.5} strokeLinejoin="round" strokeDasharray={i?"5 3":undefined} vectorEffect="non-scaling-stroke"/>)}
    </svg>
    {series.map((s,i)=><i key={i} style={{left:x(index)+"%",top:y(s[index])+"%"}}/>)}
    <input type="range" min={0} max={last} value={pinned} aria-label="Explore chart by month"
     aria-valuetext={periodName(selected)+", "+series.map((s,i)=>names[i]+" "+money(s[pinned])).join(", ")}
     onPointerMove={e=>{
       if(e.pointerType!=="mouse"||e.buttons)return;
       const rect=e.currentTarget.getBoundingClientRect();
       const i=Math.max(0,Math.min(last,Math.round((e.clientX-rect.left)*last/rect.width)));
       preview(rows[i].start);
     }}
     onPointerLeave={()=>preview("")} onPointerDown={()=>preview("")} onKeyDown={()=>preview("")}
     onChange={e=>point(rows[Number(e.target.value)].start)}/>
   </div>
   <div className="mc-dates" aria-hidden="true">
    {dates.map((i,n)=><span key={i} className={intervals===4&&n%2?"mc-extra":undefined} style={{left:x(i)+"%"}}>{showDay?stamp(rows[i].start):label(rows[i].start)}</span>)}
   </div>
  </div>
 </section>;
}
