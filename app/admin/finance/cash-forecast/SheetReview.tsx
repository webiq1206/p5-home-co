"use client";
import {useState,useMemo} from "react";
import type {MoneyMapSource} from "./map-source.ts";
import {compareMoneyMap} from "./map-source-actions.ts";
import {money,type Book,type Snapshot,type Forecast} from "./model.ts";
import {reviewSource} from "./sheet-review.ts";
import type {MapView} from "./map-reserves.ts";
import {label} from "./MapChart.tsx";

type Props={book:Book;d:Snapshot;f:Forecast;view:MapView;blocked:boolean;preview:(b:Book)=>void;inspect:(id:number)=>void;expenses:()=>void};
export default function SheetReview({book,d,f,view,blocked,preview,inspect,expenses}:Props){
 const [sheet,setSheet]=useState<MoneyMapSource|null>(null);
 const [pending,busy]=useState(false);
 const [error,message]=useState("");
 const results=useMemo(()=>sheet?reviewSource(sheet,d,f,book):null,[sheet,d,f,book]);
 async function read(){
   busy(true);message("");setSheet(null);
   try{
     const value=await compareMoneyMap();
     if(!value)throw Error();
     setSheet(value);
   }catch{message("The approved workbook could not be verified. Check Drive access and the workbook layout. Your plan is unchanged.")}
   finally{busy(false)}
 }
 const imbalance=sheet?.months.some((m,i)=>m.opening+m.incoming-m.outgoing!==m.closing||i>0&&sheet.months[i-1].closing!==m.opening);
 const ready=!imbalance&&sheet&&results&&!blocked&&d.fresh&&sheet.reserve.lookAhead<=365&&sheet.reserve.goal<=1e11&&sheet.reserve.minimum<=1e11;
 const policy=sheet?.reserve;
 const remaining=results?.entries.filter(e=>!e.matched)??[];
 return <details id="compare-source">
   <summary>Compare spreadsheet</summary>
   <p>Check the original Money Map against this plan. QuickBooks remains the source for projects and posted payments. Only missing planning settings can enter a private preview.</p>
   <button onClick={read} disabled={pending}>{pending?"Checking…":sheet?"Check again":"Check approved workbook"}</button>
   {error&&<p role="alert">{error}</p>}
   {sheet&&results&&policy&&<>
    <p>Checked {new Date(sheet.readAt).toLocaleString("en-US",{timeZone:"America/Boise"})} MT. Differences below show this plan less the sheet. Partial months are separate.</p>
    {imbalance&&<p role="alert">The workbook does not balance to the cent. Review the affected month before using these settings.</p>}
    {!ready&&!imbalance&&<p>Return to the operating plan with current QuickBooks data to preview inputs.</p>}
    {view.months.map(m=>{
      const old=sheet.months.find(v=>v.date.slice(0,7)===m.start.slice(0,7));
      if(!old||m.start!==old.date)return <p key={m.start}>{label(m.start)} · {old?"Different cutover":"Outside sheet"}</p>;
      const diff=m.closing-old.closing;
      return <details key={m.start}><summary>{label(m.start)} · Close {money(diff)}</summary>
       {old.opening+old.incoming-old.outgoing!==old.closing&&<p>Sheet difference {money(old.opening+old.incoming-old.outgoing-old.closing)}</p>}
       <p>Opening {money(m.opening-old.opening)} · In {money(m.incoming-old.incoming)} · Out {money(m.outgoing-old.outgoing)} · Low {money(m.low.outside-old.low)}</p>
       <p>Sheet closes at {money(old.closing)}. This plan closes at {money(m.closing)}.</p>
      </details>;
    })}
    <h3>Reserve settings</h3>
    <p>Sheet minimum {money(policy.minimum)} · Goal {money(policy.goal)} · {policy.lookAhead} days ahead. Existing settings take priority. Funded balances always come from the books.</p>
    <p>Current minimum {book.rules.minimum===undefined?"unset":money(book.rules.minimum)} · Goal {book.rules.reserve===null?"automatic":money(book.rules.reserve)} · {view.policy.lookAhead} days ahead.</p>
    {ready&&(book.rules.minimum===undefined||book.rules.reserve===null||!book.base.reservePlan)&&
      <button onClick={()=>preview({...book,rules:{...book.rules,minimum:book.rules.minimum??policy.minimum,reserve:book.rules.reserve??policy.goal},
       base:{...book.base,reservePlan:book.base.reservePlan??{lookAhead:policy.lookAhead,priority:"Tax",caps:[]}}})}>Preview missing reserve settings</button>}
    <h3>Project matches</h3>
    {results.jobs.map(({row,job,input,plan,prior,start,issue},i)=><details key={i}>
     <summary>{row.name} · {issue||"Linked"}</summary>
     <p>{row.key||"No stable ID"} · Sheet starts {row.start||"unknown"} · {money(row.price)} · {row.margin??"Unknown"}% · P5 labor {money(row.labor)}{row.fixed!=null?" · Fixed costs "+money(row.fixed):""}</p>
     {plan&&<p>Current start {start||"unknown"} · {money(plan.price)} · P5 labor {money(prior?.labor??plan.labor)}{prior?" · "+prior.margin+"%":""}</p>}
     {ready&&input&&<button onClick={()=>preview({...book,base:{...book.base,allocations:[...book.base.allocations??[],input]}})}>Preview this allocation</button>}
     {job&&<button onClick={()=>inspect(job.id)}>Review job</button>}
    </details>)}
    <details><summary>Sheet payments to check · {remaining.length}</summary>
     <p>Only unique matches with the same date, amount and identifying details clear automatically. A difference can be a renamed or split payment. Review it before changing the plan.</p>
     {remaining.map(({row},i)=><p key={i}>{row.date} · {row.job} · {row.label} · {money(row.incoming-row.outgoing)}</p>)}
    </details>
    <details><summary>Plan payments without an exact match · {results.other.length}</summary>
     {results.other.map((m,i)=><p key={i}>{m.date} · {m.label} · {money(m.amount)}</p>)}
    </details>
    <details><summary>Sheet expenses · {sheet.expenses.length}</summary>
     {sheet.expenses.map((e,i)=><p key={i}>{e.label} · {money(e.amount)} · {e.from} to {e.to||"ongoing"} · {e.job||e.category}</p>)}
     <button onClick={expenses}>Review recurring costs</button>
    </details>
   </>}
 </details>;
}
