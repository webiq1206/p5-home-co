"use client";

import {useState} from "react";
import Link from "next/link";
import {dollars,percent,type MarginReport,type Window} from "./model.ts";

type FilterProps={
  basis:string; preset:string; year:string; today:string; custom:Window;
  ids:string[]; jobs:{id:number;name:string}[];
};
export function Filters({basis,preset,year,custom,ids,jobs}:FilterProps){
  const [period,choose]=useState(preset);
  const [selected,pick]=useState(ids);
  return <form method="get" className="pm-filters">
    <label>Show<select name="basis" defaultValue={basis}>
      <option value="estimate">Whole-job estimates</option>
      <option value="actual">Posted activity</option>
    </select></label>
    <label>Period<select name="period" value={period} onChange={e=>choose(e.target.value)}>
      <option value="all">All dates</option><option value="ytd">Year to date</option>
      <option value="year">Full year</option><option value="h1">Jan to Jun</option><option value="h2">Jul to Dec</option>
      {[1,2,3,4].map(n=><option key={n} value={"q"+n}>Quarter {n}</option>)}
      {Array.from({length:12},(_,i)=><option key={i} value={"m"+(i+1)}>{new Date(2024,i,1).toLocaleString("en-US",{month:"long"})}</option>)}
      <option value="custom">Custom dates</option>
    </select></label>
    {!["all","ytd","custom"].includes(period)&&<label>Year<input name="year" type="number" required min={1900} max={2199} defaultValue={year}/></label>}
    {period==="custom"&&<>
      <label>From<input type="date" name="start" required defaultValue={custom.start}/></label>
      <label>Through<input type="date" name="end" required defaultValue={custom.end}/></label>
    </>}
    <details className="pm-select"><summary>{selected.length?selected.length+" selected":"All projects"}</summary>
      <button type="button" onClick={()=>pick([])}>Clear selection</button>
      {jobs.map(j=><label key={j.id}><input type="checkbox" name="job" value={j.id}
        checked={selected.includes(String(j.id))} onChange={e=>pick(e.target.checked?[...selected,String(j.id)]:selected.filter(id=>id!==String(j.id)))}/>{j.name}</label>)}
    </details>
    <button className="app-btn" type="submit">Apply filters</button>
    <Link href="/admin/finance/margins">Reset</Link>
  </form>;
}

export function Report({report:r}:{report:MarginReport}){
  const [busy,setBusy]=useState(false),[error,setError]=useState("");
  const t=r.total, estimate=r.basis==="estimate";
  async function download(){
    setBusy(true);setError("");
    try{
      const {marginPdf}=await import("./pdf.ts");
      const bytes=await marginPdf(r);
      const url=URL.createObjectURL(new Blob([new Uint8Array(bytes)],{type:"application/pdf"}));
      const link=document.createElement("a");link.href=url;
      link.download="P5-"+r.basis+"-margins-"+r.period.replaceAll(" ","-")+".pdf";
      document.body.appendChild(link);link.click();link.remove();
      setTimeout(()=>URL.revokeObjectURL(url),60000);
    }catch{setError("PDF unavailable. Print this report and choose Save as PDF.")}
    finally{setBusy(false)}
  }
  return <section className="pm-report">
    <div className="pm-title"><div><small>P5 HOME CO. / FINANCE</small>
      <h2>{estimate?"Estimated":"Posted"} margins · {r.period}</h2></div>
      <div className="pm-actions"><button onClick={()=>window.print()}>Print</button><button disabled={busy} onClick={download}>{busy?"Preparing…":"Download PDF"}</button></div></div>
    {error&&<p role="alert">{error}</p>}
    <p>{r.subtitle}</p>
    <p className="pm-meta">{r.sync} · Report as of {r.asOf}</p>
    {r.warning&&<p role="status" className="pm-note">{r.warning}</p>}
    <div className="pm-metrics">{(["profit","before"] as const).map(key=><div key={key}>
      <span>{key==="profit"?"Job profit":"Before office costs"}</span>
      <strong>{t.count?dollars(t[key]):"N/A"}</strong><b>{t.count?percent(t[key],t.revenue):"N/A"}</b>
    </div>)}</div>
    <p><strong>{t.count<r.rows.length?"Partial subtotal":r.warning?"Provisional total":"Combined"} · {t.count} of {r.rows.length} jobs</strong>
      {t.count>0?" · Revenue "+dollars(t.revenue)+" · Cost "+dollars(t.cost)+" · Office labor "+dollars(t.office):". Neither total is available yet."}</p>
    {r.omitted>0&&<p className="pm-note">{r.omitted} undated jobs excluded. Choose All dates to review.</p>}
    <p className="pm-meta">Both totals use jobs with both amounts. Each percentage uses combined revenue. Before office costs adds back only internal management, administration and accounting labor.</p>
    {r.rows.length===0?<p>No projects match these filters.</p>:<table><thead><tr>
      {["Project",estimate?"Contract":"Revenue","Job cost","Office labor","Job profit","Before office costs"].map(h=><th key={h}>{h}</th>)}
    </tr></thead><tbody>{r.rows.map(j=><tr key={j.id}>
      <th scope="row"><Link prefetch={false} href={"/admin/finance/projects/"+j.id}>{j.name}</Link>
        <small>{[j.code,j.date].filter(Boolean).join(" · ")}</small>
        {j.reasons.map(s=><small key={s} className="pm-review">{s}</small>)}
        <span className="pm-actions"><Link prefetch={false} href={"/admin/finance/projects/"+j.id+"?tab=costs#office"}>Costs</Link>
        {r.rows.length>1&&<a href={"?"+new URLSearchParams({job:String(j.id),basis:r.basis,...(r.period.includes(" to ")?{period:"custom",start:r.period.split(" to ")[0],end:r.period.split(" to ")[1]}:{period:"all"})})}>Report</a>}</span>
      </th>
      <td data-title={estimate?"Contract":"Revenue"}>{dollars(j.revenue)}</td>
      <td data-title="Job cost">{dollars(j.cost)}</td><td data-title="Office labor">{dollars(j.office)}</td>
      <td data-title="Job profit"><b>{dollars(j.profit)}</b><small>{percent(j.profit,j.revenue)}</small></td>
      <td data-title="Before office costs"><b>{dollars(j.before)}</b><small>{percent(j.before,j.revenue)}</small></td>
    </tr>)}</tbody></table>}
    <p className="pm-meta">{estimate?"Review approved changes and the internal allocation on Costs. Choose one project to compare an Estimates vs. actuals workbook.":"QuickBooks determines when income is posted. No budgeted office costs, unposted time or cash collections are added separately."} Percentages require positive revenue.</p>
  </section>;
}
