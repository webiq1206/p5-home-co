import {validDay} from "../margins/model.ts";
import type {ReactNode} from "react";
import {money,type Forecast,type Move} from "./model.ts";
import {stamp} from "./MapChart.tsx";
import {Metric} from "./MapDetails.tsx";
import type {Period} from "./map-reserves.ts";
import {comparePayments} from "./map-summary.ts";
import "./map-coverage.css";

function Notices({title,messages}:{title:string;messages:string[]}){
 return messages.length?<details className="md-group">
   <summary><span>{title}</span><b>{messages.length}</b></summary>
   <div className="md-body"><ul>{messages.map((m,i)=><li key={i}>{m}</li>)}</ul></div>
 </details>:null;
}

export function ProjectImpact({row,before,after,original,failed}:{row:Period;before:Forecast;after:Forecast;original:Period;failed:boolean}){
 const diff=failed?null:comparePayments(before,after,original,row);
 if(!diff)return <p className="mp-warning" role="alert">Check the dates and payment totals before comparing projects.</p>;
 const names=new Map(after.jobs.map(j=>[j.id,j.name]));
 const signed=(n:number)=>(n>0?"+":"")+money(n);
 return <section className="ps-result" aria-label="Project impact">
  <div role="status" aria-atomic="true">
   <div className="ps-amount"><span>Bank on {stamp(row.end,true)}</span><b>{money(row.closing)}</b></div>
   <div className="ps-amount"><span>Change from project choices</span><b>{signed(diff.net)}</b></div>
  </div>
  <details><summary>See how cash changes</summary>
   <p>{stamp(row.start,true)} to {stamp(row.end,true)}. Only project choices change in this comparison.</p>
   <Metric label="Before these choices" value={original.closing}/>
   {!!diff.opening&&<Metric label="Carried over from earlier months" value={diff.opening}/>}
   <Metric label="Change in money in" value={signed(diff.incoming)}/>
   <Metric label="Change in money out" value={signed(diff.outgoing)}/>
   <Metric label="Lowest cash after savings" value={money(row.low.outside)+" · "+stamp(row.low.date)}/>
   {diff.rows.map(m=><Metric key={m.id} label={names.get(m.id)??"Other cash changes"} value={signed(m.incoming-m.outgoing)}/>)}
  </details>
 </section>;
}

export function CoverageDetails({checks,scope,f,navigate,notes}:{checks:string[];scope?:ReactNode;f:Forecast;
 navigate:(id:string)=>void;notes:string[]}){
 const names=new Map(f.jobs.map(j=>[j.id,j.name]));
 const line=(m:Move)=>[names.get(m.job),m.label,validDay(m.date)?stamp(m.date,true):"Check date",money(m.amount)].filter(Boolean).join(" · ");
 const paused=f.pending.filter(m=>m.amount).map(line);
 const excluded=f.removed.filter(m=>m.amount).map(line);
 return <div className="md-sheet mv-details">
  <h3>Full forecast checks</h3>
  {checks.length?<p role="alert">{checks[0]}</p>:<p>Bank movements and period totals balance to the cent. Work that hasn’t been entered still needs a manual check.</p>}
  <Notices title="Other items to review" messages={checks.slice(1)}/>
  <Notices title="Payments missing from these dates" messages={paused}/>
  <Notices title="Payments left out" messages={excluded}/>
  <Notices title="Project choices" messages={notes}/>
  {scope}
  <div className="cp-actions">
   <button onClick={()=>navigate("timing")}>Review payments</button>
   <button onClick={()=>navigate("cash-checks")}>Verify balances</button>
   <button onClick={()=>navigate("compare-source")}>Compare spreadsheet</button>
  </div>
 </div>;
}
