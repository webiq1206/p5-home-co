import {Fragment,type ReactNode} from "react";
import {money,type Snapshot,type Forecast,type Move} from "./model.ts";
import {titles,bucket} from "./monthly-money.ts";
import {group,type Period,type MapView} from "./map-reserves.ts";
import {stamp} from "./MapChart.tsx";
import type {BankActivity} from "./map-bank.ts";

export type Focus="Opening cash"|"Money in"|"Money out"|"Low outside reserves"|"Net change"|"Closing cash"|"Safe to use now"|"In the bank"|"Days and weeks";
export function Metric({label,value}:{label:string;value:string|number}){
 return <div className="mp-metric"><span>{label}</span><b>{typeof value==="number"?money(value):value}</b></div>;
}

export function MapDetails({row,focus,view,d,f,items,activity,inspect,navigate}:{row:Period;focus:Focus;view:MapView;d:Snapshot;f:Forecast;items:(list:Move[])=>ReactNode;activity?:BankActivity|null;inspect:(job:number)=>void;navigate:(id:string)=>void}){
 const jobs=new Map(f.jobs.map(j=>[j.id,j.name]));
 const {low}=row;
 const limit=view.days.reduce((a,b)=>a.usable<=b.usable?a:b);
 const all=row.points.flatMap(p=>p.items);
 const inflow=focus==="Money in",outflow=focus==="Money out";
 const groups=new Map<string,Move[]>();
 if(inflow||outflow)for(const m of all){
   if(!m.amount||m.amount>0!==inflow)continue;
   const key=inflow?(jobs.get(m.job)??m.kind):titles[bucket(m)];
   const set=groups.get(key)??[];set.push(m);groups.set(key,set);
 }
 const entries=Array.from(groups,([title,list])=>({title,list,total:Math.abs(list.reduce((s,m)=>s+m.amount,0))})).sort((a,b)=>b.total-a.total);
 const total=inflow?row.incoming:row.outgoing;
 const last=row.points.at(-1)!;
 const reserves=<><h3>Set aside within P5</h3>
   <Metric label="To tax savings" value={row.toTax}/><Metric label="To operating savings" value={row.toOperating}/>
   <Metric label="Ending tax savings" value={last.tax}/><Metric label="Ending operating savings" value={last.operating}/>
   <Metric label="Still needed for taxes" value={last.taxGap}/><Metric label="Still needed for operations" value={last.opGap}/>
   <button onClick={()=>navigate("reserves")}>Plan reserves</button></>;
 if(focus==="Safe to use now"||focus==="In the bank")return <>
   {d.accounts.map((a,i)=><Metric key={i} label={a.name} value={a.balance}/>)}
   <Metric label="Bank total" value={d.accounts.length?d.bank:"Unavailable"}/>
   <Metric label="Customer funds protected" value={f.customerFunds.opening}/>
   <Metric label="Savings and tax protection" value={f.protectedToday}/>
   <Metric label="Unpaid bills" value={d.ap}/><Metric label="Credit cards" value={d.cards}/>
   <Metric label="Payroll and taxes due" value={d.taxDue}/><Metric label="Other upcoming commitments" value={f.plannedHolds}/>
   <Metric label="After current commitments" value={f.free}/>
   <Metric label="Safe after forward checks" value={view.available??"Needs review"}/>
   {view.available===0&&<p>{f.free<=0?"Current obligations already use the available balance.":limit.usable<=0?"Protected funds and the minimum limit spending on "+stamp(limit.date,true)+".":"The forward cash check leaves no room for extra spending."}</p>}
   <p>The lowest limit wins. Check current obligations, protected deposits, unpaid tax, debt, paydays and the full forecast through {stamp(f.end,true)}. Bank cash includes savings.</p>
   {view.problems.length>0&&<ul>{view.problems.map((p,i)=><li key={i}>{p}</li>)}</ul>}
   <div className="cp-actions"><button onClick={()=>navigate("cash-checks")}>Verify balances</button><button onClick={()=>navigate("reserves")}>Reserve plan</button><button onClick={()=>navigate("cfo-method")}>CFO calculations</button></div>
   <h3>Bank activity this month</h3>
   {activity?.partial||!activity?<p>Full activity unavailable. Check QuickBooks before relying on the opening cash.</p>:<><p>These posted movements are already in the bank total. They do not repeat in forecast cash.</p>{activity.items.map(m=><Metric key={m.id} label={stamp(m.date)+" · "+m.label} value={m.amount}/>)}</>}
 </>;
 if(focus==="Low outside reserves")return <>
  <h3>{stamp(low.date,true)} · {money(low.outside)}</h3>
  <Metric label="Opening bank balance" value={low.opening}/>
  <Metric label="Payments before receipts" value={-low.outgoing}/>
  {items(low.items.filter(m=>m.amount<0))}
  <Metric label="Bank low before receipts" value={low.low}/>
  <Metric label="Savings excluded at low" value={low.outside-low.low}/>
  <Metric label="Cash outside reserves" value={low.outside}/>
  <Metric label="Gap to minimum" value={low.short}/>
  <Metric label="Later receipts" value={low.incoming}/>
  {items(low.items.filter(m=>m.amount>0))}
  <Metric label="Bank close" value={low.cash}/>
  <p>{row.below.length} days below {money(view.policy.minimum)}. {row.first&&"First on "+stamp(row.first)+". "}{low.short>0&&(row.recovered?"Next day above the minimum after this low is "+stamp(row.recovered)+".":"No later full day clears the minimum in this window.")}</p>
  <button onClick={()=>navigate("reserves")}>Review transfers</button>
 </>;
 if(inflow||outflow)return <>
  <Metric label={focus+" · forecast"} value={total}/>
  {!total&&<p>No {inflow?"receipts":"payments"} scheduled in this period.</p>}
  {entries.map(({title,list,total:amount})=>{
    const projects=Array.from(new Set(list.map(m=>m.job).filter(Boolean)));
    return <details key={title} open={entries.length===1||undefined}>
    <summary><span>{title} · {(amount*100/total).toFixed(1)}%</span><b>{money(amount)}</b></summary>
    {projects.map(id=><div className="mp-break" key={id}>
       <button className="mp-link" onClick={()=>inspect(id)}>{jobs.get(id)??"Job details"}</button>
       <b>{money(Math.abs(list.filter(m=>m.job===id).reduce((a,m)=>a+m.amount,0)))}</b>
    </div>)}
    {items(list)}
   </details>})}
   {outflow&&reserves}
 </>;
 return <>
   <Metric label="Opening bank balance" value={row.opening}/><Metric label="Money in" value={row.incoming}/>
   <Metric label="Money out" value={-row.outgoing}/><Metric label="Net change" value={row.net}/>
   <Metric label="Closing bank balance" value={row.closing}/>
   <p>Each close becomes the next opening. The low uses the balance before deposits, less set-asides.</p>
   {reserves}
   <h3>Days and weeks</h3>
   {group(row.points,"week").map(w=><details key={w.start} open={focus==="Days and weeks"&&row.points.length<20||undefined}>
      <summary><span>{stamp(w.start)} to {stamp(w.end)}</span><span>Close {money(w.closing)}</span></summary>
      {w.points.map(p=><Fragment key={p.date}><Metric label={stamp(p.date)+" · outside low "+money(p.outside)} value={p.cash}/>{items(p.items)}</Fragment>)}
   </details>)}
 </>;
}
