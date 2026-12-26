import {money,type Snapshot} from "./model.ts";
import {projectUrl} from "./projects.ts";

const show=(v:number|null)=>v===null?"Not confirmed":money(v);

export function BudgetCoverage({d}:{d:Snapshot}){
 const result=d.budgetCoverage;
 const waiting=!!d.evidence?.pending;
 const title=!result?.current?waiting?"Waiting on QuickBooks":"Refresh QuickBooks":!result.total?"No job activity found":
   result.review?result.review+" to check":result.caps?"Fixed prices and caps checked separately":"All included jobs match";
 return <details id="job-coverage">
   <summary>Job budgets · {title}</summary><div data-guide-return=""/>
   {!result?.current&&<p className="cp-bad">{waiting?"A QuickBooks change is still open. See the note above.":"Refresh QuickBooks before using job amounts."} These are the last available numbers. Check the original before using them.</p>}
   {result&&<>
     {result.current&&<p>{result.matched} matched · {result.review} to check · {result.caps} billed by cost and time</p>}
     <p>We compare each accepted estimate with the saved P5 job. This check includes completed work. It leaves out jobs without a contract or activity ({result.other}).</p>
     {result.rows.map(r=>{
       const docs=d.jobs.find(j=>j.id===r.id)?.estimates?.filter(e=>["Accepted","Closed"].includes(e.status))??[];
       return <details key={r.id}>
         <summary>{r.name} · {!result.current?"Unverified":r.amountIssue?"Check amounts":r.cap?"Cost plus":r.matched?"Matched":"Check codes"}</summary>
         {r.issues.length>0&&<ul>{r.issues.map(s=><li key={s}>{s}</li>)}</ul>}
         <div className="cp-line"><span>{r.cap?"QuickBooks limit":"QuickBooks accepted price"}</span><b>{show(r.price)}</b></div>
         <div className="cp-line"><span>{r.cap?"P5 limit":"P5 price with approved changes"}</span><b>{show(r.plan||null)}</b></div>
         {r.cap?<p>Bill for actual work, fees and time up to the agreed limit. Confirm what was earned before applying any advance. Check construction agreements separately.</p>:<>
           <div className="cp-line"><span>Original costs in QuickBooks</span><b>{show(r.original)}</b></div>
           <div className="cp-line"><span>P5 budget</span><b>{show(r.budget)}</b></div>
           {!!r.priced&&<p>{r.costs} of {r.priced} priced lines have costs · {r.codes} have detailed cost codes.</p>}
           <small>QuickBooks source · {r.source}. {r.hasLocalLines?"Compared with P5 lines.":"P5 has no separate line list. Check these against the signed scope."}</small>
           {r.items.length>0&&<details>
             <summary>See {r.items.length} {r.items.length===1?"line":"lines"} to check</summary>
             {r.items.map((i,index)=><p key={index}><b>{i.estimate}{i.line&&" · Line "+i.line}</b><br/>{i.label}<br/>{i.reason}</p>)}
           </details>}
         </>}
         <div className="cp-actions">
          <a href={projectUrl(r.id,"lines")}>Compare job lines</a>
          {docs.map(e=><a key={e.url} href={e.url} target="_blank" rel="noreferrer">QuickBooks estimate {e.number&&"#"+e.number}</a>)}
         </div>
       </details>;
     })}
     <small>Correct source entries in QuickBooks and refresh. This comparison never changes an estimate or moves money.</small>
   </>}
 </details>
}
