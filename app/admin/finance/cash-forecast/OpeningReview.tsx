import {useState} from "react";
import {money,type Snapshot} from "./model.ts";
import {inputOpening,type Opening} from "./bank-opening.ts";
import {stamp} from "./MapChart.tsx";

export function OpeningReview({source,value,apply,release,changeRelease}:{release?:string;changeRelease:(date:string)=>void;source:Snapshot;value?:Opening;apply:(v:Opening|null)=>void}){
 const [error,setError]=useState("");
 const [draft,setDraft]=useState<Opening|null>(value??null);
 return <>
 {source.bankRecord&&release&&<form className="cr-form" onSubmit={e=>{
   e.preventDefault();const date=String(new FormData(e.currentTarget).get("release"));
   if(date>=source.today&&/^\d{4}-\d{2}-\d{2}$/.test(date))changeRelease(date);
 }}>
   <b>Check hold · {money(source.bankRecord.hold)}</b>
   <p>This money is already in checking. Releasing it increases available cash without adding another deposit. The date is an estimate.</p>
   <label>Expected release<input type="date" name="release" required min={source.today} defaultValue={release}/></label>
   <button type="submit">Preview date with bank snapshot</button>
 </form>}
 <form className="cr-form" onSubmit={event=>{
   event.preventDefault();
   const entry=inputOpening(new FormData(event.currentTarget),source.today);
   if(!entry)return setError("Enter each amount in dollars. Set-asides must fit within the available balance.");
   apply(entry);
 }} onChange={e=>{setError("");setDraft(inputOpening(new FormData(e.currentTarget),source.today))}}>
   <p>Use the bank’s figures for {stamp(source.today,true)}. Include the same accounts in both totals. Leave out credit lines and expected deposits.</p>
   {source.bankRecord?<p>Last bank review · {stamp(source.bankRecord.date,true)}. The forecast already excludes the cleared checks.</p>:<details><summary>QuickBooks accounts · {money(source.bank)}</summary>
     {source.accounts.map((a,i)=><div className="cp-line" key={i}><span>{a.name}</span><b>{money(a.balance)}</b></div>)}
     <p>These are recorded amounts. The bank may show different figures.</p>
   </details>}
   {([["current","Current balance at bank"],["available","Available now at bank"],["tax","Tax savings within available cash"],["operating","Operating savings within available cash"]] as const).map(([key,label])=>
    <label key={key}>{label} ($)<input name={key} inputMode="decimal" required autoComplete="off" defaultValue={value?(value[key]/100).toFixed(2):""}/></label>)}
   <small>Enter 0 for savings you can’t withdraw. Don’t deduct unavailable funds twice.</small>
   {draft&&<div className="cr-result" aria-live="polite">
    <span>Current minus available <b>{money(draft.current-draft.available)}</b></span>
    <span>After savings <b>{money(draft.available-draft.tax-draft.operating)}</b></span>
   </div>}
   <p>Check whether pending payments are already reflected. The preview keeps the remaining scheduled payments, including any that overlap.</p>
   {error&&<p role="alert">{error}</p>}
   <button className="cp-primary">Preview with bank figures</button>
   <small>For this preview only. QuickBooks and the shared plan stay unchanged.</small>
   {value&&<button type="button" onClick={()=>apply(null)}>Reset starting cash</button>}
 </form></>;
}
