"use client";
import {useState} from "react";
import {checkJob} from "./book-actions.ts";

export function BookCheck({id,budget,administrator,connected,linked}:{id:number;budget:string;administrator:boolean;connected:boolean;linked:boolean}){
 const [number,setNumber]=useState(budget),[message,setMessage]=useState(""),[busy,setBusy]=useState(false);
 async function check(only:boolean){
  setBusy(true);setMessage(only?"Checking project budget…":"Reading QuickBooks transactions…");
  try{setMessage(await checkJob(id,only,only?number.trim():""))}
  catch{setMessage("Check interrupted. Try again.")}
  finally{setBusy(false)}
 }
 return <div className="jb-check">
   <button type="button" disabled={busy||!connected} onClick={()=>check(false)}>Refresh from QuickBooks</button>
   <details><summary>Project budget connection</summary>
    <p>Estimates, invoices, credit memos, payments and job expenses use the accounting connection. A standalone construction budget needs a separate Projects permission and its QuickBooks budget ID.</p>
    {!linked&&<p>No native project reference has been returned for this customer. Check that transactions point to the correct project in QuickBooks.</p>}
    {administrator&&connected?<><p>Intuit must enable Projects for this app. Its permission allows reading and writing project data. This dashboard only reads it. Choose the same company when you authorize.</p>
    <a href="/api/qbo/connect?projects=1">Authorize Projects with Intuit</a>
    {linked&&<div><label>QuickBooks budget ID<input inputMode="numeric" maxLength={30} value={number} onChange={e=>setNumber(e.target.value)} /></label>
    <button type="button" disabled={busy||!/^\d{1,30}$/.test(number.trim())} onClick={()=>check(true)}>Check and link budget</button>
    <p>Only a matching project can be linked. A verified link replaces the previous selection. Draft budgets stay separate.</p></div>}</>:<p>Only an administrator can link a budget after connecting QuickBooks.</p>}
   </details>
   {message&&<p role="status">{message}</p>}
 </div>
}
