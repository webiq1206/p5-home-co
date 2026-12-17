"use client";
import Link from "next/link";
import {useState} from "react";
import {checkJob,saveJobMatch,verifyProjectAccess} from "./book-actions.ts";

export function CheckAccess(){
 const [busy,setBusy]=useState(false),[message,say]=useState("");
 async function verify(){
  setBusy(true);say("");
  try{say(await verifyProjectAccess())}
  catch{say("Check interrupted. Try again shortly.")}
  finally{setBusy(false)}
 }
 return <div><button type="button" onClick={verify} disabled={busy}>{busy?"Checking…":"Check existing access"}</button>
   {message&&<p role="status">{message}</p>}</div>
}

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
      <CheckAccess/>
      <Link href="/admin/finance/projects#intuit-access">View Projects connection details</Link>
     </details></>:<p>Only an administrator can link a budget after connecting QuickBooks.</p>}
   </details>
   {message&&<p role="status">{message}</p>}
 </div>
}

type Option={key:string;title:string};
export function ReviewMatches({id,version,sources,targets}:{id:number;version:string;sources:(Option&{target:string;amount:number})[];targets:Option[]}){
 const [key,pick]=useState(""),[target,assign]=useState(""),[busy,setBusy]=useState(false),[message,say]=useState("");
 const selected=sources.find(s=>s.key===key);
 const open=sources.filter(s=>!s.target).length;
 async function save(){
   if(!selected)return;
   setBusy(true);
   try{say(await saveJobMatch(id,selected.key,target,version));pick("");assign("")}
   catch{say("Save interrupted. Check this job and try again.")}
   finally{setBusy(false)}
 }
 return <details className="jb-block jb-map"><summary>Line matches · {open} open</summary>
 <p>Match whole lines only in P5. Keep shared draws separate.</p>
 <label>Invoice line or cost<select title={selected?.title} value={key} disabled={busy} onChange={e=>{
   pick(e.target.value);assign(sources.find(s=>s.key===e.target.value)?.target??"");say("");
 }}>
 <option value="">Select a transaction</option>
 {sources.map((s,i)=><option key={s.key} value={s.key}>{s.target?"Matched · ":""}{i+1}. {(s.amount/100).toLocaleString("en-US",{style:"currency",currency:"USD"})} · {s.title}</option>)}
 </select></label>
 {selected&&<>
 <label>Job line<select title={targets.find(t=>t.key===target)?.title} disabled={busy} value={target} onChange={e=>assign(e.target.value)}>
 <option value="">Keep separate</option>{targets.map(t=><option key={t.key} value={t.key}>{t.title}</option>)}</select></label>
 <button type="button" disabled={busy||selected.target===target} onClick={save}>{busy?"Saving…":target?"Save match":"Remove match"}</button>
 <details className="jb-note"><summary>Check details</summary><p>{selected.title}</p>
 {target&&<p>{targets.find(t=>t.key===target)?.title}</p>}
 <p>These matches only affect P5 reporting. You can remove a match at any time.</p></details></>}
 {message&&<p role="status">{message}</p>}</details>
}
