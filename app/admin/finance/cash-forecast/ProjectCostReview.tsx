import {useCallback, useEffect, useRef, useState} from "react";
import {money, type Snapshot} from "./model.ts";
import {stamp} from "./MapChart.tsx";
import {divisionReview, lineStatus, matchedBudgets, type compareBudget, type ProjectSheet, type SheetJob, type SheetLine} from "./project-sheet.ts";
import {readProjectSheet} from "./project-sheet-actions.ts";
import "./project-cost-review.css";

type Register = Snapshot["register"];

// The map and its drill-down share one read. Sleep in hidden tabs and
// coalesce visibility/focus events after an edit in Google Sheets.
export function useProjectBudgets(register: Register, ids: number[]) {
  const [sheet,setSheet] = useState<ProjectSheet|null>(null);
  const [checked,setChecked] = useState("");
  const [loading,setLoading] = useState(true);
  const request = useRef<() => void>(()=>{});
  const refresh = useCallback(()=>request.current(),[]);
  useEffect(()=>{
    let active = true, reading = false, pending = false;
    let timer: number|undefined;
    const read = async()=>{
      if (!active || document.hidden) return;
      if (reading) { pending=true; return; }
      reading=true;
      window.clearTimeout(timer);
      setLoading(true);
      const next = await readProjectSheet().catch(()=>null);
      if (!active) return;
      // Keep derived calculations and draft controls stable on unchanged reads.
      setSheet(old=>old && next && old.url===next.url && JSON.stringify(old.jobs)===JSON.stringify(next.jobs)
        ? old : next);
      setChecked(next?.readAt??"");
      setLoading(false);
      reading=false;
      timer=window.setTimeout(read,pending?200:30000);
      pending=false;
    };
    request.current=read;
    timer=window.setTimeout(read,0);
    const resume = ()=>{
      window.clearTimeout(timer);
      if (!document.hidden) timer=window.setTimeout(read,200);
    };
    window.addEventListener("focus",resume);
    document.addEventListener("visibilitychange",resume);
    return ()=>{
      active=false;
      request.current=()=>{};
      window.clearTimeout(timer);
      window.removeEventListener("focus",resume);
      document.removeEventListener("visibilitychange",resume);
    };
  },[]);
  const jobs = register && sheet ? matchedBudgets(sheet,register,ids) : new Map<number, SheetJob[]>();
  const count = [...jobs.values()].reduce((sum,tabs)=>sum+tabs.length,0);
  return {jobs, sheet, count, refresh, loading, checked};
}

export type BudgetState = ReturnType<typeof useProjectBudgets>;

function DrawSummary({job,url,matched}:{job:SheetJob;url:string;matched:boolean}) {
  const rows=job.draws??[];
  const left=rows.filter(d=>d.balance>0);
  const next=left.filter(d=>d.date).sort((a,b)=>a.date!.localeCompare(b.date!))[0];
  const missing=left.reduce((n,d)=>d.date?n:n+d.balance,0);
  const first=left[0]??rows[0];
  return <section className="pcr-project">
    <div className="pcr-title">
      <a href={url+"#gid="+job.tabId} target="_blank" rel="noreferrer">{job.project||"Estimate #"+job.number}</a>
      {first&&<a href={url+"#gid="+job.tabId+"&range=D"+first.row} target="_blank" rel="noreferrer">Edit draws</a>}
    </div>
    <div className="pcr-amounts">
      <span>Internal budget<b>{job.totals?money(job.totals.budget):"Pending"}</b></span>
      <span>Client price<b>{job.price!=null?money(job.price):job.totals?money(job.totals.price):"Pending"}</b></span>
      <span>Received<b>{job.received==null?"Check":money(job.received)}</b></span>
      <span>Left to collect<b>{job.remaining==null?"Check":money(job.remaining)}</b></span>
    </div>
    {!matched&&<small className="pcr-issue">Check the QuickBooks match. These figures are outside the forecast.</small>}
    {job.pricingIssue&&<small className="pcr-issue">{job.pricingIssue}</small>}
    {job.drawIssue?<small className="pcr-issue">{job.drawIssue} Cash stays on the prior plan until the draws match.</small>:<>
      {next?.date&&<small>Next open draw · {stamp(next.date,true)} · {money(next.balance)}</small>}
      {missing>0&&<small className="pcr-issue">{money(missing)} still needs a date.</small>}
    </>}
  </section>;
}

export function ProjectSheets({state}:{state:BudgetState}) {
  const {sheet,loading,refresh}=state;
  if (!sheet) return <div className="pcr-sync" role="status">
    {loading?"Checking project sheets…":<>Sheets unavailable. Showing the saved forecast. <button onClick={refresh}>Retry</button></>}
  </div>;
  const time=new Date(state.checked).toLocaleTimeString("en-US",{hour:"numeric",minute:"2-digit"});
  return <details className="pcr-overview">
    <summary>Project sheets ({sheet.jobs.length}) <small>{loading?"Checking…":"Checked "+time}</small></summary>
    <p>Pick a job to edit prices or costs. Use Edit draws for dates and payments. Updates every 30 seconds while open.</p>
    <div className="pcr-grid">
      {sheet.jobs.map(job=><DrawSummary key={job.tabId} job={job} url={sheet.url} matched={[...state.jobs.values()].some(rows=>rows.length===1&&rows[0]===job)}/>)}
    </div>
    <small>These totals cover the whole job. See Job costs for the dates you picked.</small>
  </details>;
}

export function SheetReadStatus({state}:{state:ReturnType<typeof useProjectBudgets>}) {
  const {sheet,count,refresh,loading} = state;
  return <div className="pcr-status">
    <div role="status">
      <b>Project budgets</b>
      {loading ? <small>Reading Google Sheets…</small> : sheet ?
        <small>{count} of {sheet.jobs.length} tabs matched · Read {new Date(state.checked).toLocaleTimeString("en-US",{hour:"numeric",minute:"2-digit"})}
          {count < sheet.jobs.length && <span>Check the estimate numbers in QuickBooks. Only matching jobs can update the forecast.</span>}
        </small> : <small>Couldn’t verify the spreadsheet. Check access and totals, then retry.</small>}
    </div>
    <button type="button" onClick={refresh} disabled={loading}>{sheet || loading ? "Refresh" : "Retry"}</button>
  </div>;
}

function Value({label,amount,price}:{label:string;amount:number;price?:number}) {
  return <div className="pcr-value">
    <span>{label}</span>
    <b>{money(amount)}</b>
    {price != null && price > 0 && <small>{(amount/price).toLocaleString("en-US",{style:"percent",minimumFractionDigits:2,maximumFractionDigits:2})}</small>}
  </div>;
}

type Amounts = Pick<SheetLine,"price"|"budget"|"profit"|"labor"|"unallocatedLabor">;
function EstimateMath({amounts}:{amounts:Amounts}) {
  const {price,budget,profit,labor} = amounts;
  const added = price-budget-profit;
  return <>
    <div className="pcr-inputs">
      <Value label="Client price" amount={price}/>
      <Value label="Internal budget" amount={budget}/>
      {added !== 0 && <Value label="P5 labor added" amount={added}/>}
    </div>
    <div className="pcr-split">
      <Value label="Est. profit" amount={profit} price={price}/>
      {amounts.unallocatedLabor?<small>Labor is included in the project budget.</small>:<>
        <Value label="P5 labor" amount={labor} price={price}/>
        <Value label="Total to P5" amount={profit+labor} price={price}/>
      </>}
    </div>
  </>;
}

function CostLine({line,url}:{line:SheetLine;url:string}) {
  const status = lineStatus(line);
  return <div className="pcr-line">
    <div className="pcr-bar">
      <b className={status==="Loss"?"pcr-loss":status==="Checked"||status==="Credit"?"":"pcr-check"}>
        {status==="Loss"?"Projected loss":status}{line.basis && " · "+line.basis}
      </b>
      <a href={url+"&range=C"+line.row+(line.unallocatedLabor?":I":":Z")+line.row} target="_blank" rel="noreferrer">Open row {line.row}</a>
    </div>
    {line.scope && <div className="pcr-note">{line.scope}</div>}
    {status==="Credit" ? <Value label="Client credit" amount={line.price}/> : <EstimateMath amounts={line}/>}
    {(line.paid!==null || line.committed!==null || line.quote!==null) && <div className="pcr-evidence">
      {line.paid!==null && <Value label="Paid" amount={line.paid}/>}
      {line.committed!==null && <Value label="Committed" amount={line.committed}/>}
      {line.quote!==null && <Value label="Quote reference" amount={line.quote}/>}
    </div>}
    {line.review && <div className="pcr-note">{line.review}</div>}
    {line.source && <small>Source · {line.source}</small>}
  </div>;
}

type Comparison = ReturnType<typeof compareBudget>;
function BudgetCheck({comparison}:{comparison:Comparison}) {
  const {count,compared,differences} = comparison;
  if (!compared) return <small className="pcr-note pcr-check">Budget comparison unavailable. Check the QuickBooks sync, line IDs, prices and costs.</small>;
  return <>
    <small className="pcr-note">Compared {compared} of {count} original cost lines to the saved cost records.
      {count>compared && " Some lines lack a current match."}</small>
    {!!differences.length && <div className="pcr-differences">
      <b>Check {differences.length} budget {differences.length===1?"difference":"differences"}</b>
      {differences.map(({line,budget})=><div key={line.row}>
        <b>Row {line.row} · {line.division}</b>
        <div>Sheet {money(line.budget)} · Saved cost {money(budget)}</div>
      </div>)}
      <div>Review the costs before changing scheduled payments.</div>
    </div>}
  </>;
}

export function ProjectCostReview({job,url,comparison}:{job:SheetJob;url:string;comparison:Comparison}) {
  const {divisions,losses,review} = divisionReview(job.lines);
  const tab = url+"#gid="+job.tabId;
  return <section className="pcr">
    <div className="pcr-bar">
      <h3>Budget sheet · #{(job.estimateNumbers??[job.number]).join(" + #")}</h3>
      <a href={tab} rel="noreferrer" target="_blank">Open sheet</a>
    </div>
    {job.totals ? <>
      <EstimateMath amounts={job.totals}/>
      <small>Full project. Profit deducts the budget and any extra P5 labor. Total to P5 includes profit and all P5 labor. Cash follows the separate payment schedule.</small>
      {comparison.count>0 && <BudgetCheck comparison={comparison}/>}
      {divisions.length ? <details className="pcr-lines">
        <summary><span>Review by division
          <small className={losses?"pcr-loss":review?"pcr-check":""}>
            {review} of {job.lines.length} lines to review · {losses} projected {losses===1?"loss":"losses"}
          </small>
        </span></summary>
        <small>Losses appear first. Payments, commitments and quotes can overlap or cover only part of a line. They don’t add to cash out here.</small>
        {divisions.map(({name,rows,profit})=><section key={name} className="pcr-division">
          <h4><span>{name}</span><span className={profit<0 && lineStatus(rows[0])!=="Credit"?"pcr-loss":""}>
            {lineStatus(rows[0])==="Credit"?"Credit":"Est. profit"} {money(profit)}
          </span></h4>
          {rows.map(line=><CostLine key={line.row} url={tab} line={line}/>)}
        </section>)}
      </details> : <small>Garage and house combined. Open the sheet for phase details.</small>}
    </> : <small>{job.pricingIssue||"Garage and house totals are pending. Complete both phases in one estimating method."}</small>}
    {job.drawIssue&&<small className="pcr-check">{job.drawIssue}</small>}
  </section>;
}
