import {Fragment,useState} from "react";
import {money} from "./model.ts";
import {stamp,label} from "./MapChart.tsx";
import type {Focus} from "./MapDetails.tsx";
import {group,type Period,type MapView} from "./map-reserves.ts";

const headers=["Opening cash","Money in","Low outside reserves","Money out","Net change","Closing cash"] as const;
export function MapTable({view,rows,select,show,selected,allHalves,halves}:{view:MapView;rows:Period[];selected:string;select:(key:string)=>void;show:(r:Period,focus:Focus)=>void;allHalves:boolean;halves:(a:boolean)=>void}){
 const [expanded,expand]=useState<string[]>([]);
 const year=selected.slice(0,4);
 const total=view.years.find(r=>r.start.startsWith(year))!;
 function cells(row:Period,level:"month"|"half"|"year"){
   const isMonth=level==="month";
   const text=isMonth?label(row.start):level==="year"?year+" total":stamp(row.start)+" to "+row.end.slice(-2);
   const open=allHalves!==expanded.includes(row.start);
   const focus=isMonth&&row.start===selected;
   const amounts=[row.opening,row.incoming,row.low.outside,row.outgoing,row.net,row.closing];
   function click(){
     if(!isMonth){show(row,"Days and weeks");return}
     select(row.start);expand(e=>e.includes(row.start)?e.filter(x=>x!==row.start):[...e,row.start]);
   }
   return <tr key={row.start+level} className={"mp-"+level+(focus?" mp-active":"")}>
     <th scope="row"><button onClick={click} aria-expanded={isMonth?open:undefined}>
       {isMonth&&<span aria-hidden>{open?"⌄":"›"}</span>}{text}{row.start===view.days[0].date&&!row.start.endsWith("-01")&&level!=="half"&&<small>From {stamp(row.start)}</small>}</button>
     </th>
     {headers.map((h,k)=><td key={h} className={"mp-col"+k+(k===2&&row.low.short?" mp-red":"")}>
       <button aria-label={text+" "+h+" "+money(amounts[k])+(k===2?" on "+stamp(row.low.date):"")} onClick={()=>show(row,h)}>
         <span className="mp-narrow">{["Open","In","Low","Out","Net","Close"][k]}</span>
         <b>{money(amounts[k])}</b>
         {k===2&&<small>{row.low.short?"Below min · ":""}{stamp(row.low.date)}</small>}
       </button>
     </td>)}
   </tr>;
 }
 return <section className="mp-table" id="money-table">
   <div className="mp-row">
    <h2>Cash by month</h2>
    <div className="mp-switch">
      <select aria-label="Year" value={year} onChange={e=>select(view.months.find(m=>m.start.startsWith(e.target.value))!.start)}>
       {view.years.map(y=><option key={y.start}>{y.start.slice(0,4)}</option>)}
      </select>
      <button aria-pressed={!allHalves} onClick={()=>{expand([]);halves(false)}}>Monthly</button>
      <button aria-pressed={allHalves} onClick={()=>{expand([]);halves(true)}}>1st &amp; 15th</button>
    </div>
   </div>
   <table aria-label="Monthly cash forecast"><thead><tr><th scope="col">Period</th>{headers.map(h=><th key={h} scope="col">{h}</th>)}</tr></thead>
    <tbody>{rows.map(m=><Fragment key={m.start}>
      {cells(m,"month")}
      {allHalves!==expanded.includes(m.start)&&group(m.points,"half").map(r=>cells(r,"half"))}
    </Fragment>)}</tbody>
    <tfoot>{cells(total,"year")}</tfoot>
   </table>
   {!total.incoming&&<p>No receipts scheduled for this window. Costs continue. Future sales are unknown.</p>}
   <small>{stamp(total.start,true)} to {stamp(total.end,true)}. Select a month for both halves or an amount for details.</small>
 </section>;
}
