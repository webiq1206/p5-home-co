import {validDay} from "../margins/model.ts";
import type {ReactNode} from "react";
import {money,type Forecast,type Move} from "./model.ts";
import {stamp} from "./MapChart.tsx";
import {Metric} from "./MapDetails.tsx";
import type {ScopeComparison,ScopeControl} from "./forecast-coverage.ts";
import type {Period} from "./map-reserves.ts";
import "./map-coverage.css";

const usd=new Intl.NumberFormat("en-US",{style:"currency",currency:"USD",maximumFractionDigits:0});
const rounded=(cents:number)=>usd.format(cents/100);
const when=(p:Period)=>stamp(p.end,true);
type Props={comparison:ScopeComparison;controls:ScopeControl;row:Period;checks:string[]};

export function CoverageBar({comparison:c,controls,row,checks,review}:Props&{review:()=>void}){
 const pair=c?.byYear.get(row.start.slice(0,4));
 const invalid=!!c?.issues.length;
 const message=checks.length?"Review forecast":"What’s included";
 const current=pair&&!c?.baseActive&&!c?.fullActive;
 return <div className="mv-coverage">
  <button className={"mv-check"+(checks.length?" warn":"")} onClick={review}>
    <span>{pair?"Cash on "+when(row):"Forecast checks"}</span><b>{message} ›</b>
  </button>
  {invalid?<p role="alert">Comparison paused. Check the forecast dates and balances.</p>:pair&&c&&<>
   <div className="mv-choices" role="group" aria-label="Include proposals across the forecast">
    {([false,true] as const).map(included=>{
      const value=(included?pair.full:pair.base).closing;
      const label=included?"With proposals":"Without proposals";
      const pressed=included?c.fullActive:c.baseActive;
      return <button key={label} aria-pressed={pressed} onClick={()=>controls.choose(included)}
       aria-label={label+", cash on "+when(row)+" "+money(value)}>
        <span>{label}</span><b className={value<0?"loss":""}>{rounded(value)}</b>
      </button>;
    })}
   </div>
   {current&&<p role="status">Selected proposals · {money(row.closing)}</p>}
  </>}
 </div>;
}

function Notices({title,messages}:{title:string;messages:string[]}){
 return messages.length?<details className="md-group">
   <summary><span>{title}</span><b>{messages.length}</b></summary>
   <div className="md-body"><ul>{messages.map((m,i)=><li key={i}>{m}</li>)}</ul></div>
 </details>:null;
}
export function CoverageDetails({comparison:c,controls,row,checks,scope,f,navigate}:Props&{
 scope?:ReactNode;f:Forecast;navigate:(id:string)=>void;
}){
 const pair=c?.byYear.get(row.start.slice(0,4));
 const names=new Map(f.jobs.map(j=>[j.id,j.name]));
 const line=(m:Move)=>[names.get(m.job),m.label,validDay(m.date)?stamp(m.date,true):"Check date",money(m.amount)].filter(Boolean).join(" · ");
 const paused=f.pending.filter(m=>m.amount).map(line);
 const excluded=f.removed.filter(m=>m.amount).map(line);
 const show=pair&&c&&!c.issues.length;
 return <div className="md-sheet mv-details">
  {show&&<>
   <h3>Cash on {when(row)}</h3>
   <p>Both forecasts use the same bank balance, dates and plan settings. Only proposed work changes.</p>
   <Metric label="Without proposals" value={pair.base.closing}/>
   {pair.full.opening!==pair.base.opening&&<Metric label="Change carried in" value={pair.full.opening-pair.base.opening}/>}
   <Metric label="Change in receipts" value={pair.full.incoming-pair.base.incoming}/>
   <Metric label="Effect of payments" value={pair.base.outgoing-pair.full.outgoing}/>
   <div className="md-total"><Metric label="With proposals" value={pair.full.closing}/></div>
   <p>{stamp(row.start,true)} to {when(row)}. Receipts shown here are scheduled deposits after credits and direct payments.</p>
   {c.phaseTotals(pair.full).map(part=><details key={part.key} className="md-group">
     <summary><span>{part.title}<small>{(part.change?controls.changes:controls.construction)?"Preview on":"Preview off"}</small></span>
       <b>{money(part.incoming-part.outgoing)}</b></summary>
     <div className="md-body">
       <Metric label="Scheduled in" value={part.incoming}/><Metric label="Scheduled out" value={-part.outgoing}/>
       {!part.incoming&&!part.outgoing&&<p>No payments scheduled for this phase in this period.</p>}
     </div>
   </details>)}
   {scope}
  </>}
  <h3>Full forecast checks</h3>
  {checks.length?<p role="alert">{checks[0]}</p>:<p>Bank movements and period totals balance to the cent. Undocumented work still needs a manual check.</p>}
  <Notices title="More checks" messages={checks.slice(1)}/>
  <Notices title="Outside scheduled cash" messages={paused}/>
  <Notices title="Excluded from this plan" messages={excluded}/>
  <div className="cp-actions">
   <button onClick={()=>navigate("timing")}>Review payment dates</button>
   <button onClick={()=>navigate("compare-source")}>Compare spreadsheet</button>
   <button onClick={()=>navigate("cash-checks")}>Verify balances</button>
  </div>
 </div>;
}
