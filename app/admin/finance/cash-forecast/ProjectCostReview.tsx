import {useCallback, useEffect, useState} from "react";
import {money, type Snapshot} from "./model.ts";
import {divisionReview, lineStatus, matchedBudgets, type compareBudget, type ProjectSheet, type SheetJob, type SheetLine} from "./project-sheet.ts";
import {readProjectSheet} from "./project-sheet-actions.ts";
import "./project-cost-review.css";

type Register = Snapshot["register"];

// One read per open ledger. Coalesce the focus and visibility events when
// someone returns after editing in Sheets. Discard responses after unmount.
export function useProjectBudgets(register: Register, ids: number[]) {
  const [sheet,setSheet] = useState<ProjectSheet|null>(null);
  const [loading,setLoading] = useState(true);
  const [revision,setRevision] = useState(0);
  const refresh = useCallback(()=>{
    setLoading(true);
    setRevision(n=>n+1);
  },[]);
  const enabled = !!register;
  useEffect(()=>{
    if (!enabled) return;
    let active = true;
    const complete = (next: ProjectSheet|null)=>{
      if (!active) return;
      setSheet(next);
      setLoading(false);
    };
    const start = window.setTimeout(()=>readProjectSheet().then(complete,()=>complete(null)),0);
    let timer: number|undefined;
    const resume = ()=>{
      window.clearTimeout(timer);
      if (document.visibilityState === "visible") timer = window.setTimeout(refresh,200);
    };
    window.addEventListener("focus",resume);
    document.addEventListener("visibilitychange",resume);
    return ()=>{
      active=false;
      window.clearTimeout(start);
      window.clearTimeout(timer);
      window.removeEventListener("focus",resume);
      document.removeEventListener("visibilitychange",resume);
    };
  },[enabled,refresh,revision]);
  const jobs = register && sheet ? matchedBudgets(sheet,register,ids) : new Map<number, SheetJob[]>();
  const count = [...jobs.values()].reduce((sum,tabs)=>sum+tabs.length,0);
  return {jobs, sheet, count, refresh, loading};
}

export function SheetReadStatus({state}:{state:ReturnType<typeof useProjectBudgets>}) {
  const {sheet,count,refresh,loading} = state;
  return <div className="pcr-status">
    <div role="status">
      <b>Project budgets</b>
      {loading ? <small>Reading Google Sheets…</small> : sheet ?
        <small>{count} of {sheet.jobs.length} tabs matched · Read {new Date(sheet.readAt).toLocaleTimeString("en-US",{hour:"numeric",minute:"2-digit"})}
          {count < sheet.jobs.length && <span>Check unmatched estimate numbers in QuickBooks. Only unique matches appear below.</span>}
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

type Amounts = Pick<SheetLine,"price"|"budget"|"profit"|"labor">;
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
      <Value label="P5 labor" amount={labor} price={price}/>
      <Value label="Total to P5" amount={profit+labor} price={price}/>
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
      <a href={url+"&range=C"+line.row+":Z"+line.row} target="_blank" rel="noreferrer">Open row {line.row}</a>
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
    <small className="pcr-note">Compared {compared} of {count} original cost lines to the Money Map budget.
      {count>compared && " Some lines lack a current match."}</small>
    {!!differences.length && <div className="pcr-differences">
      <b>Check {differences.length} budget {differences.length===1?"difference":"differences"}</b>
      {differences.map(({line,budget})=><div key={line.row}>
        <b>Row {line.row} · {line.division}</b>
        <div>Sheet {money(line.budget)} · Money Map {money(budget)}</div>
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
      <h3>Budget sheet · #{job.number}</h3>
      <a href={tab} rel="noreferrer" target="_blank">Open sheet</a>
    </div>
    {job.totals ? <>
      <EstimateMath amounts={job.totals}/>
      <small>Full project. Profit deducts the budget and any extra P5 labor. Total to P5 includes profit and all P5 labor. Cash follows the separate payment schedule.</small>
      {!!job.lines.length && <BudgetCheck comparison={comparison}/>}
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
    </> : <small>Garage and house totals are pending. Complete both phases in one estimating method. The forecast keeps its existing payment schedule.</small>}
  </section>;
}
