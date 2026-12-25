"use client";

import {useEffect,useRef,useState} from "react";
import {money,type Day} from "./model.ts";

const short=new Intl.NumberFormat("en-US",{notation:"compact",style:"currency",currency:"USD",maximumFractionDigits:1});
const series=[
  {key:"incoming",name:"Money in",color:"#007664"},
  {key:"outgoing",name:"Money out",color:"#b34c27"},
  {key:"cash",name:"Money left at the end",color:"#273b69"}
] as const;
export const stamp=(date:string,year=true)=>date?
  new Date(date+"T12:00:00Z").toLocaleDateString("en-US",{month:"short",day:"numeric",year:year?"numeric":undefined,timeZone:"UTC"}):"No date";

export function FlowChart({rows,index,onPick,floor,through}:{rows:Day[];index:number;onPick:(i:number)=>void;floor:number|null;through:string}){
  const box=useRef<HTMLDivElement>(null);
  const [width,size]=useState(760);
  const [off,toggle]=useState<string[]>([]);
  useEffect(()=>{
    const observer=new ResizeObserver(([item])=>size(Math.max(240,Math.floor(item.contentRect.width))));
    if(box.current)observer.observe(box.current);
    return ()=>observer.disconnect();
  },[]);
  const visible=series.filter(s=>!off.includes(s.key));
  const values=rows.flatMap(r=>visible.map(s=>r[s.key]));
  const line=floor!==null&&!off.includes("cash");
  const top=Math.max(100,...values,...(line?rows.map(row=>row.goal??floor):[0])),bottom=Math.min(0,...values);
  const x0=width<430?58:73,right=width-16,base=width<500?194:231;
  const x=(i:number)=>rows.length===1?(right+x0)/2:x0+(right-x0)*i/(rows.length-1);
  const y=(n:number)=>base-(n-bottom)/(top-bottom)*(base-20);
  const ticks=[...new Set(Array.from({length:width<490?3:6},(_,i)=>Math.round(i*(rows.length-1)/(width<490?2:5))))];
  const pick=(px:number)=>onPick(Math.max(0,Math.min(rows.length-1,Math.round((px-x0)/(right-x0)*(rows.length-1)))));
  const r=rows[index];
  return <div ref={box} className="fl-graph">
    <div className="fl-legend">{series.map(s=><button key={s.key} aria-pressed={!off.includes(s.key)}
      disabled={visible.length===1&&!off.includes(s.key)}
      onClick={()=>toggle(off.includes(s.key)?off.filter(k=>k!==s.key):[...off,s.key])}><i style={{background:s.color}}/>{s.name}</button>)}</div>
    <svg width="100%" height={base+40} viewBox={"0 0 "+width+" "+(base+40)}
      onPointerDown={e=>pick(e.clientX-e.currentTarget.getBoundingClientRect().left)}
      onPointerMove={e=>{if(e.pointerType==="mouse"||e.buttons)pick(e.clientX-e.currentTarget.getBoundingClientRect().left)}}
      role="img" aria-label={"Money in, money out and money left at the end from "+rows[0].date+" through "+through+". Use the slider below to pick a date."}>
      {[0,1,2,3,4].map(i=>{
        const n=bottom+(top-bottom)*i/4;
        return <g key={i}><line x1={x0} y1={y(n)} x2={right} y2={y(n)} stroke="#e1e4e1"/>
          <text x={x0-7} y={y(n)+4} textAnchor="end">{short.format(n/100)}</text></g>;
      })}
      {bottom<0&&<line x1={x0} x2={right} y1={y(0)} y2={y(0)} stroke="#9c402c"/>}
      {line&&<polyline points={rows.length===1?x0+","+y(r.goal??floor)+" "+right+","+y(r.goal??floor):rows.map((row,i)=>x(i)+","+y(row.goal??floor)).join(" ")} fill="none" stroke="#886542" strokeWidth={1.7} strokeDasharray="6 5"/>}
      {ticks.map(i=><text key={i} y={base+24} textAnchor={i===rows.length-1&&i!==0?"end":"middle"} x={x(i)}>{stamp(rows[i].date,false)}</text>)}
      <line x1={x(index)} x2={x(index)} y1="11" y2={base} stroke="#807463" strokeDasharray="3 4"/>
      {visible.map(s=><g key={s.key}>
        <polyline points={rows.map((d,i)=>x(i)+","+y(d[s.key])).join(" ")} fill="none" stroke={s.color} strokeWidth={s.key==="cash"?3:2.5} strokeLinejoin="round" strokeLinecap="round"/>
        <circle cx={x(index)} cy={y(r[s.key])} r={5} fill={s.color} stroke="white" strokeWidth={1.8}/>
      </g>)}
    </svg>
    <div className="fl-scrub">
      <button aria-label="Previous period" disabled={!index} onClick={()=>onPick(index-1)}>‹</button>
      <input aria-label="Inspect forecast period" type="range" min={0} max={rows.length-1} value={index} onChange={e=>onPick(+e.target.value)}
        aria-valuetext={stamp(r.date)+", in "+money(r.incoming)+", money out "+money(r.outgoing)+", left at the end "+money(r.cash)} />
      <button aria-label="Next period" disabled={index===rows.length-1} onClick={()=>onPick(index+1)}>›</button>
    </div>
    {line&&<small>The dashed line shows our savings and tax goal at the end of each period. For this period it is {money(r.goal??floor)}. The chart shows what’s left at the end. We may have less before deposits arrive.</small>}
  </div>;
}
