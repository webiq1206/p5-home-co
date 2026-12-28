import {Fragment,useLayoutEffect,useRef,useState} from "react";
import {closingFunds} from "./funding-plan.ts";
import {money} from "./model.ts";
import {MapChart,stamp,label} from "./MapChart.tsx";
import type {Focus} from "./MapDetails.tsx";
import {type Period,type MapView} from "./map-reserves.ts";

const headers=["Opening cash","Money in","Lowest cash after savings","Money out","Net change","Closing cash"] as const;
const short=["Open","Money in","Low","Money out","Net","Closing"];
const dollars=new Intl.NumberFormat("en-US",{style:"currency",currency:"USD",maximumFractionDigits:0});
function compact(value:number){
 if(Math.abs(value)>=99_999_500_000)return (value<0?"−":"")+"$"+(Math.abs(value)/1e11).toFixed(2)+"B";
 if(Math.abs(value)>=99_999_950)return (value<0?"−":"")+"$"+(Math.abs(value)/1e8).toFixed(2)+"M";
 return dollars.format(value/100);
}
type Props={
 view:MapView;known:boolean;selected:string;year:string;filter:(year:string)=>void;
 select:(key:string)=>void;show:(r:Period,focus:Focus)=>void;
};
export function MapTable({view,known,select,show,selected,year,filter}:Props){
 const [both,halves]=useState(false),[chart,plot]=useState(true);
 const [span,setSpan]=useState(4);
 const sheet=useRef<HTMLElement>(null);
 useLayoutEffect(()=>{
   const table=sheet.current;
   const bar=table?.closest(".admin-body")?.querySelector<HTMLElement>(".admin-bar");
   if(!table)return;
   // Account for safe areas, larger text and changes to the admin toolbar.
   const size=()=>{
     if(bar)table.style.setProperty("--mp-staff-height",bar.getBoundingClientRect().height+"px");
     // A seven-column cell would create three phantom columns on compact tables.
     const lead=table.querySelector("thead .mp-col0");
     if(lead)setSpan(getComputedStyle(lead).display==="none"?4:7);
   };
   size();
   if(typeof ResizeObserver==="undefined")return;
   const observer=new ResizeObserver(size);
   observer.observe(table);
   if(bar)observer.observe(bar,{box:"border-box"});
   return ()=>observer.disconnect();
 },[]);
 const years=view.years.filter(r=>r.start.startsWith(year));
 const rows=view.months.filter(r=>r.start.startsWith(year));
 const points=both?view.halves.filter(r=>r.start.startsWith(year)):rows;
 function cells(row:Period,level:"month"|"half"|"year"){
   const month=level==="month",annual=level==="year";
   const date=row.start,yr=date.slice(0,4);
   const text=month?label(date):annual?yr+" total":stamp(date)+" to "+row.end.slice(-2);
   const begin=Number(date.slice(-2)),end=Number(row.end.slice(-2));
   const part=annual&&(date.slice(5)!=="01-01"||row.end.slice(5)!=="12-31");
   const periodName=month?text:stamp(date)+" to "+stamp(row.end,true);
   const amounts=[row.opening,row.incoming,row.low.outside,row.outgoing,row.net,row.closing];
   const warn=known&&!!row.low.short;
   const funds=known&&row.balanced?closingFunds(row,view.operatingGoal):null;
   const title=annual?text:periodName;
   const entries=funds?[
     ["Operating",funds.plannedOperating,"New",row.budgetOperating],
     ["Tax plan",funds.plannedTax,"New",row.budgetTax],
     [funds.afterPlan<0?"Gap":"After plan",funds.afterPlan,"Held",funds.held]
   ] as const:null;
   function click(){
     if(annual){show(row,"Net change");return}
     select(rows.find(m=>date>=m.start&&date<=m.end)?.start??date);
     show(row,"Monthly breakdown");
   }
   return <Fragment key={date+level}>
    <tr className={"mp-"+level+(Number(date.slice(5,7))%2?" mp-stripe":"")+(month&&date===selected?" mp-active":"")}>
     <th scope="row"><button type="button" onClick={click} aria-haspopup="dialog" aria-label={annual?text+(part?" partial year":""):"Open "+periodName+" breakdown"}>
       <span className="mp-wide">{!annual&&"› "}{text}</span>
       <span className="mp-small">{month?"› "+text.slice(0,3):annual?yr:begin+"–"+end}</span>
       {annual&&<small className={part?"":"mp-small"}>{part?"Partial":"Total"}</small>}
       {month&&begin!==1&&<small>{begin}–{end}</small>}
     </button></th>
     {headers.map((h,k)=>{
       const n=amounts[k];
       const amount=Math.abs(n)>=1e9?compact(Math.abs(n)):money(Math.abs(n));
       if(k===2&&!known)return <td key={h} className="mp-col2"><button onClick={()=>show(row,"Savings and available cash")}>Check balances</button></td>;
       return <td key={h} className={"mp-col"+k+(k===2&&warn?" mp-breach":"")+(n<0?" mp-negative":"")}>
         <button aria-label={text+" "+h+" "+money(n)+(k===2?" on "+stamp(row.low.date):"")} onClick={()=>show(row,h)}>
           <span className="mp-caption">{h}</span>
           <span className="mp-wide">{(k===3&&n>0)||n<0?"("+amount+")":amount}</span>
           <span className="mp-small">{compact(n)}</span>
           {k===2&&<small>{warn?"Below min · ":""}<span>{stamp(row.low.date)}</span></small>}
         </button>
       </td>;
     })}
    </tr>
    <tr className={"mp-funds mp-funds-"+level}>
     <td colSpan={span}><button type="button" aria-haspopup="dialog"
       onClick={()=>show(row,"Savings and available cash")}
       aria-label={title+(entries?" · "+entries.map(([name,value,note,n])=>name+" "+money(value)+", "+note+" "+money(n)).join(" · "):" · Check savings balances")}>
       {entries?entries.map(([name,value,note,n])=><span key={name}>
         <small>{name}</small>
         <b className={value<0?"mp-red":""}><span className="mp-wide">{money(value)}</span><span className="mp-small">{compact(value)}</span></b>
         <small>{note} <span className="mp-wide">{money(n)}</span><span className="mp-small">{compact(n)}</span></small>
       </span>):<span>Check balances to see available cash ›</span>}
     </button></td>
    </tr>
    {!annual&&warn&&<tr className="mp-low mp-breach"><td colSpan={4}>
      <button onClick={()=>show(row,"Lowest cash after savings")}>
        <span>Lowest cash after savings <span>· {stamp(row.low.date)}</span></span><b>{money(row.low.outside)} ›</b>
      </button>
    </td></tr>}
   </Fragment>;
 }
 return <section ref={sheet} className="mp-table" id="money-table">
   <div className="mp-bar">
    <label className="mp-year-label"><span>Year</span><select aria-label="Year" value={year} onChange={e=>filter(e.target.value)}>
     <option value="">All</option>
     {view.years.map(y=><option key={y.start}>{y.start.slice(0,4)}</option>)}
    </select></label>
    <div className="mp-switch" role="group" aria-label="Period length">
      <button aria-pressed={!both} onClick={()=>halves(false)}>Monthly</button>
      <button aria-pressed={both} onClick={()=>halves(true)}>1st &amp; 15th</button>
    </div>
    <button aria-label={chart?"Hide chart":"Show chart"} aria-expanded={chart} onClick={()=>plot(!chart)}><span>{chart?"Hide chart":"Show chart"}</span><svg aria-hidden="true" viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="2"><path d="M3 3v18h18M6 15l5-6 4 3 6-8"/></svg></button>
   </div>
   {chart&&<MapChart key={year+String(both)} months={points} all={year?(both?view.halves:view.months):points} focus={selected} minimum={view.policy.minimum} onSelect={(r,h)=>show(r,h??"Monthly breakdown")}/>}
   <div className="mp-hint">Closing includes savings. The plan subtracts required reserves and holds. Tap for details.<span className="mp-small"> Rounded USD.</span></div>
   {years.map(y=><Fragment key={y.start}><table className="mp-sheet" data-responsive-table="" aria-label={"Monthly cash forecast "+y.start.slice(0,4)}>
    <thead><tr><th scope="col"><span className="mp-wide">Period · {y.start.slice(0,4)}</span><span className="mp-small">{y.start.slice(0,4)}</span></th>{headers.map((h,k)=><th className={"mp-col"+k} key={h} scope="col"><span className="mp-wide">{h}</span><span className="mp-small">{short[k]}</span></th>)}</tr></thead>
    <tbody>
     {!y.incoming&&y.start.slice(0,7)!==y.end.slice(0,7)&&<tr className="mp-divider"><th colSpan={4} scope="rowgroup">No scheduled receipts in {y.start.slice(0,4)}</th></tr>}
     {rows.filter(m=>m.start.slice(0,4)===y.start.slice(0,4)).map(m=><Fragment key={m.start}>
       {cells(m,"month")}
       {both&&view.halves.filter(r=>r.start.slice(0,7)===m.start.slice(0,7)).map(r=>cells(r,"half"))}
     </Fragment>)}
     {y.start.slice(0,7)!==y.end.slice(0,7)&&cells(y,"year")}
    </tbody>
   </table>
   {y.start.slice(0,7)!==y.end.slice(0,7)&&<button className="mp-explain" onClick={()=>show(y,"Net change")}>
     <span>{y.net?"Why cash "+(y.net<0?"falls ":"rises ")+compact(Math.abs(y.net)):"Why cash stays level"} in {y.start.slice(0,4)}</span>
     <span aria-hidden="true">›</span>
   </button>}
   </Fragment>)}
   {!rows.some(r=>r.incoming)&&<p>No receipts scheduled for this window. Future sales are unknown.</p>}
 </section>;
}
