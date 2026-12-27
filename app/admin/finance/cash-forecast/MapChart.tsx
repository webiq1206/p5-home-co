import {useState} from "react";
import {money} from "./model.ts";
import type {Period} from "./map-reserves.ts";

export const stamp=(date:string,long=false)=>new Date(date+"T12:00Z").toLocaleDateString("en-US",{timeZone:"UTC",month:"short",day:"numeric",year:long?"numeric":undefined});
export const label=(date:string)=>new Date(date+"T12:00Z").toLocaleDateString("en-US",{timeZone:"UTC",month:"short",year:"numeric"});
export function MapChart({months,all,focus,onSelect,minimum}:{months:Period[];all:Period[];focus:string;minimum:number;onSelect:(r:Period)=>void}){
 const [wide,setWide]=useState(false),[balance,toggle]=useState(false);
 const [cursor,point]=useState("");
 const rows=wide?all:months;
 const title=rows.length>12||rows.some((p,i)=>i&&label(p.start)===label(rows[i-1].start))?(r:Period)=>stamp(r.start,true):(r:Period)=>label(r.start);
 const current=rows.find(r=>r.start===cursor)??rows.find(r=>r.start===focus)??rows[0];
 const series=balance?[rows.map(r=>r.low.outside),rows.map(()=>minimum)]:[rows.map(r=>r.incoming),rows.map(r=>r.outgoing)];
 const max=Math.max(...series.flat(),100),min=Math.min(...series.flat(),0);
 const x=(i:number)=>rows.length===1?50:i/(rows.length-1)*96+2;
 const y=(v:number)=>96-92*(v-min)/(max-min);
 const names=balance?["Low outside reserves","Minimum"]:["Money in","Money out"];
 const idx=rows.indexOf(current);
 return <section className="mp-chart" aria-label="Cash flow chart">
  <div className="mp-row"><h2>Cash flow</h2><div className="mp-switch">
    <button aria-pressed={balance} onClick={()=>toggle(!balance)}>{balance?"Show flows":"Show lows"}</button>
    {months!==all&&<button aria-pressed={wide} onClick={()=>setWide(!wide)}>{wide?"Selected year":"Full plan"}</button>}
  </div></div>
  <div className="mp-legend"><strong>{title(current)}</strong>{series.map((line,i)=><span key={i}>{names[i]} <b>{money(line[idx])}</b></span>)}</div>
  <div className="mp-plot">
   <div className="mp-scale">{[max,(max+min)/2,min].map(n=><span key={n}>{(n/100).toLocaleString("en-US",{notation:"compact",style:"currency",currency:"USD",maximumFractionDigits:1})}</span>)}</div>
   <div className="mp-surface">
    <svg viewBox="0 0 100 100" preserveAspectRatio="none" role="img" aria-label="Monthly values in the cash table. Select a point to open the month.">
     {[max,(max+min)/2,min].map(n=><line key={n} x1="0" x2="100" y1={y(n)} y2={y(n)} stroke="#dcd8ce" vectorEffect="non-scaling-stroke"/>)}
     <line x1={x(idx)} x2={x(idx)} y1="0" y2="100" stroke="#a58c72" vectorEffect="non-scaling-stroke"/>
     {series.map((s,i)=><polyline key={i} points={s.map((a,j)=>x(j)+","+y(a)).join(" ")} fill="none" stroke={i?"#8a522f":"#2f5d45"} strokeWidth={3} strokeDasharray={i?"7 4":undefined} vectorEffect="non-scaling-stroke"/>)}
    </svg>
    {series.map((s,i)=><i key={i} style={{left:x(idx)+"%",top:y(s[idx])+"%"}}/>)}
    <input type="range" min={0} max={rows.length-1} value={idx} aria-label="Explore chart by month" aria-valuetext={title(current)} onChange={e=>point(rows[Number(e.target.value)].start)}/>
   </div>
  </div>
  <div className="mp-row"><small>{title(rows[0])}</small><button className="mp-link" onClick={()=>onSelect(current)}>Open {title(current)}</button><small>{title(rows.at(-1)!)}</small></div>
 </section>;
}
