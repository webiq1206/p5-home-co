"use client";
import {useState} from "react";
import {checkJob} from "./book-actions.ts";

export function BookCheck({id,budget,administrator,connected,linked}:{id:number;budget:string;administrator:boolean;connected:boolean;linked:boolean}){
 const [number,setNumber]=useState(budget),[message,setMessage]=useState(""),[busy,setBusy]=useState(false);
 const valid=/^\d{1,30}$/.test(number.trim());
 async function check(only:boolean){
  setBusy(true);setMessage(only?"Checking project budget…":"Reading QuickBooks transactions…");
  try{setMessage(await checkJob(id,only,only?number.trim():""))}
  catch{setMessage("Check interrupted. Try again.")}
  finally{setBusy(false)}
 }
 return <div className="jb-check">
   <button type="button" disabled={busy||!connected} onClick={()=>check(false)}>Refresh from QuickBooks</button>
   <details className="jb-connection"><summary>Project budget connection</summary>
    {!linked&&<p>QuickBooks hasn’t returned a project ID. Check the project on its transactions.</p>}
    {administrator&&connected?<>
     {linked&&<div>
      <label>QuickBooks budget ID
       <input inputMode="numeric" maxLength={30} value={number} aria-invalid={!!number&&!valid} aria-describedby="jb-help" onChange={e=>{setNumber(e.target.value);setMessage("")}} />
      </label>
      <p id="jb-help" role="status" className={number&&!valid?"jb-neg":""}>{number&&!valid?"Use digits only. Remove spaces or letters.":"Numbers only. A verified match replaces the current link."}</p>
      <button type="button" disabled={busy||!valid} onClick={()=>check(true)}>Check and link budget</button>
     </div>}
     <details className="jb-permission"><summary>Intuit access and setup</summary>
      <p>For standalone budgets, Intuit must enable Projects for this app. Choose the same QuickBooks company. The permission includes edits, but this dashboard only reads your books.</p>
      <a href="/api/qbo/connect?projects=1">Authorize Projects with Intuit</a>
     </details></>:<p>Only an administrator can link a budget after connecting QuickBooks.</p>}
   </details>
   {message&&<p role="status">{message}</p>}
 </div>
}
