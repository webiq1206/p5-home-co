import {type ReactNode} from "react";
import {money,type Snapshot,type Forecast,type Move} from "./model.ts";
import {titles,bucket} from "./monthly-money.ts";
import {group,type Period,type MapView} from "./map-reserves.ts";
import {stamp} from "./MapChart.tsx";
import type {BankActivity} from "./map-bank.ts";
import "./map-details.css";
import {MapYear} from "./MapYear.tsx";

export type Focus="Opening cash"|"Money in"|"Money out"|"Low outside reserves"|"Net change"|"Closing cash"|"Safe to use now"|"In the bank"|"Days and weeks";
export function Metric({label,value}:{label:string;value:string|number}){
 return <div className="mp-metric"><span>{label}</span><b>{typeof value==="number"?money(value):value}</b></div>;
}

export function MapDetails({balanceSync,row,focus,view,d,f,items,activity,inspect,navigate,scope}:{scope?:ReactNode;balanceSync:string;row:Period;focus:Focus;view:MapView;d:Snapshot;f:Forecast;items:(list:Move[])=>ReactNode;activity?:BankActivity|null;inspect:(job:number)=>void;navigate:(id:string)=>void}){
 const jobs=new Map(f.jobs.map(j=>[j.id,j.name]));
 const {low}=row;
 const limit=view.days.reduce((a,b)=>a.usable<=b.usable?a:b);
 const all=row.points.flatMap(p=>p.items);
 const inflow=focus==="Money in",outflow=focus==="Money out";
 function breakdown(incoming:boolean){
   const total=incoming?row.incoming:row.outgoing;
   const groups=new Map<string,Move[]>();
   for(const m of all){
     if(!m.amount||(m.amount>0)!==incoming)continue;
     const key=incoming?(jobs.get(m.job)??m.kind):titles[bucket(m)];
     const set=groups.get(key)??[];set.push(m);groups.set(key,set);
   }
   const entries=Array.from(groups,([title,list])=>({title,list,amount:Math.abs(list.reduce((s,m)=>s+m.amount,0))})).sort((a,b)=>b.amount-a.amount);
   return <div className="md-flow">
     <h3>{incoming?"Where the money comes from":"Where the money goes"}</h3>
     <div className={"md-total"+(incoming?"":" md-out")}><Metric label={incoming?"Expected receipts":"Planned payments"} value={total}/></div>
     {!total?<p>No {incoming?"receipts":"payments"} scheduled for this period.</p>:
       <p>Each percentage shows the share of {incoming?"money in":"money out"}. Open a row to see dates and edit individual payments where available.</p>}
     {entries.map(({title,list,amount})=>{
       const projects=new Map<number,number>();
       for(const m of list)if(m.job)projects.set(m.job,(projects.get(m.job)??0)+Math.abs(m.amount));
       return <details className="md-group" key={title} open={entries.length===1||undefined}>
         <summary><span>{title}<small>{list.length} {list.length===1?"item":"items"} · {(amount*100/total).toFixed(1)}%</small></span><b>{money(amount)}</b></summary>
         <div className="md-body">
           {Array.from(projects,([id,subtotal])=><div className="mp-break" key={id}>
             <button className="mp-link" onClick={()=>inspect(id)}>View job{jobs.has(id)?" · "+jobs.get(id):""}</button>
             {projects.size>1&&<b>{money(subtotal)}</b>}
           </div>)}
           {items(list)}
         </div>
       </details>;
     })}
   </div>;
 }
 const last=row.points.at(-1)!;
 const reserves=<div className="md-reserves">
   <h3>Money set aside</h3>
   <p>Transfers between P5 accounts reduce spending money. Total bank cash stays the same.</p>
   <div className="md-columns">
     <div><h4>Tax savings</h4>
       <Metric label="Added this period" value={row.toTax}/>
       <Metric label="Ending balance" value={last.tax}/>
       <Metric label="Still needed" value={last.taxGap}/></div>
     <div><h4>Operating cushion</h4>
       <Metric label="Added this period" value={row.toOperating}/>
       <Metric label="Ending balance" value={last.operating}/>
       <Metric label="Still needed" value={last.opGap}/></div>
   </div>
   <button onClick={()=>navigate("reserves")}>Plan reserve transfers</button>
 </div>;
 if(focus==="Safe to use now"||focus==="In the bank")return <div className="md-sheet">
   <h3>Bank balances</h3>
   <p>{d.balanceSync?"Balance checked · "+balanceSync:"Check the balance date in QuickBooks."}</p>
   {d.accounts.map((a,i)=><Metric key={i} label={a.name} value={a.balance}/>)}
   <div className="md-total"><Metric label="Bank total" value={d.accounts.length?d.bank:"Unavailable"}/></div>
   <h3>What the cash needs to cover</h3>
   <Metric label="Customer funds protected" value={f.customerFunds.opening}/>
   <Metric label="Savings and tax protection" value={f.protectedToday}/>
   <Metric label="Unpaid bills" value={d.ap}/><Metric label="Credit cards" value={d.cards}/>
   <Metric label="Payroll and taxes due" value={d.taxDue}/><Metric label="Other upcoming commitments" value={f.plannedHolds}/>
   <Metric label="After current commitments" value={f.free}/>
   <div className="md-total"><Metric label="Safe after forward checks" value={view.available??"Needs review"}/></div>
   {view.available===0&&<p>{f.free<=0?"Current obligations already use the available balance.":limit.usable<=0?"Protected funds and the minimum limit spending on "+stamp(limit.date,true)+".":"The forward cash check leaves no room for extra spending."}</p>}
   <p>The lowest limit wins. Check current obligations, protected deposits, unpaid tax, debt, paydays and the full forecast through {stamp(f.end,true)}. Bank cash includes savings.</p>
   {view.problems.length>0&&<ul>{view.problems.map((p,i)=><li key={i}>{p}</li>)}</ul>}
   <div className="cp-actions"><button onClick={()=>navigate("cash-checks")}>Verify balances</button><button onClick={()=>navigate("reserves")}>Reserve plan</button><button onClick={()=>navigate("cfo-method")}>CFO calculations</button></div>
   <h3>Bank activity this month</h3>
   {activity?.partial||!activity?<p>Full activity unavailable. Check QuickBooks before relying on the opening cash.</p>:<><p>These posted movements are already in the bank total. They do not repeat in forecast cash.</p>{activity.items.map(m=><Metric key={m.id} label={stamp(m.date)+" · "+m.label} value={m.amount}/>)}</>}
 </div>;
 if(focus==="Low outside reserves")return <div className="md-sheet">
  <div className={"md-total"+(low.short>0?" md-out":"")}><Metric label={"Low on "+stamp(low.date,true)} value={low.outside}/></div>
  <p>Payments count before same-day deposits. The low also excludes money set aside for taxes and operations.</p>
  <h3>Before deposits</h3>
  <Metric label="Opening bank balance" value={low.opening}/>
  <Metric label="Payments before receipts" value={-low.outgoing}/>
  {low.outgoing>0&&items(low.items.filter(m=>m.amount<0))}
  <Metric label="Bank low before receipts" value={low.low}/>
  <Metric label="Savings excluded at low" value={low.outside-low.low}/>
  <Metric label="Cash outside reserves" value={low.outside}/>
  <Metric label="Minimum to keep" value={view.policy.minimum}/>
  <Metric label="Gap to minimum" value={low.short}/>
  <h3>After deposits</h3>
  <Metric label="Later receipts" value={low.incoming}/>
  {low.incoming>0&&items(low.items.filter(m=>m.amount>0))}
  <Metric label="Bank close" value={low.cash}/>
  <p>{row.below.length} {row.below.length===1?"day":"days"} below {money(view.policy.minimum)}. {row.first&&"First on "+stamp(row.first)+". "}{low.short>0&&(row.recovered?"Next day above the minimum after this low is "+stamp(row.recovered)+".":"No later full day clears the minimum in this window.")}</p>
  <button onClick={()=>navigate("reserves")}>Review transfers</button>
 </div>;
 if(inflow||outflow)return <div className="md-sheet">{breakdown(inflow)}{outflow&&reserves}</div>;
 const history=<div className="md-history">
   <h3>Daily balances by week</h3>
   <p>Open a week to check the daily low outside reserves, closing bank cash and scheduled payments.</p>
   {group(row.points,"week").map(w=><details className="md-group" key={w.start} open={focus==="Days and weeks"&&row.points.length<20||undefined}>
      <summary><span>{stamp(w.start)} to {stamp(w.end)}</span><b><small>Closing cash</small>{money(w.closing)}</b></summary>
      <div className="md-body">
        {w.points.map(p=><div className="md-day" key={p.date}>
          <h4>{stamp(p.date,true)}</h4>
          <Metric label="Low outside reserves" value={p.outside}/>
          <Metric label="Closing cash" value={p.cash}/>
          {p.items.length>0&&items(p.items)}
        </div>)}
      </div>
   </details>)}
 </div>;
 const annual=row.start.slice(0,7)!==row.end.slice(0,7);
 return <div className="md-sheet">
   {annual?<MapYear row={row} f={f} scope={scope}/>:<>
   <h3>How the balance changes</h3>
   <Metric label="Opening bank balance" value={row.opening}/>
   <Metric label="+ Money in" value={row.incoming}/>
   <Metric label="− Money out" value={row.outgoing}/>
   <div className="md-total"><Metric label="Closing bank balance" value={row.closing}/></div>
   <Metric label="Net change (in − out)" value={row.net}/>
   <p>The closing balance becomes the next period’s opening balance.</p></>}
   {focus==="Days and weeks"&&history}
   <div className="md-columns">{breakdown(true)}{breakdown(false)}</div>
   {reserves}
   {focus!=="Days and weeks"&&history}
 </div>;
}
