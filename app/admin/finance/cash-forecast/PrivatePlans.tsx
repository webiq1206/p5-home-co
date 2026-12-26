"use client";
import {useState} from "react";
import {managePrivatePlans} from "./history-actions.ts";
import type {PrivateRequest,PrivateRow} from "./private-store.ts";
import type {Book} from "./model.ts";
import "./plan-history.css";

export default function PrivatePlans({book,version,onPreview}:{book:Book;version:string;onPreview:(draft:Book)=>void}){
  const [name,setName]=useState("");
  const [rows,setRows]=useState<PrivateRow[]>([]);
  const [busy,setBusy]=useState(false);
  const [message,setMessage]=useState("");
  const [confirm,setConfirm]=useState("");
  async function run(input:PrivateRequest){
    if(busy)return;
    setBusy(true);setMessage("");
    try{
      const result=await managePrivatePlans(input);
      if(!result)throw Error();
      setRows(result.rows);setConfirm("");
      if(input.action==="save")setName("");
      if(result.preview){
        onPreview(result.preview);
        setMessage("Loaded as an unsaved draft. Review your changes before saving to P5.");
      }else setMessage(result.note??"");
    }catch{setMessage("Could not process this draft. Check access and try again.")}
    finally{setBusy(false)}
  }
  function save(){
    // keepOrigin is transient and is never accepted by the shared store.
    const draft=structuredClone(book);
    for(const s of [draft.base,...draft.cases])delete s.keepOrigin;
    void run({action:"save",version,book:draft,name});
  }
  return <details className="cp-detail mm-history" onToggle={e=>{
    if(e.target===e.currentTarget&&e.currentTarget.open)void run({action:"list"});
  }}>
    <summary>My private plans</summary>
    <p>Save a separate copy of your working plan and its scenarios. Only you can open it. Saving to P5 Finance shares the working plan with Finance users.</p>
    <div className="mm-history-row">
      <label>Plan name<input value={name} maxLength={80} autoComplete="off" onChange={e=>setName(e.target.value)}/></label>
      <button type="button" disabled={busy||!name.trim()} onClick={save}>Save privately</button>
    </div>
    <p role="status">{busy?"Checking private plans…":message}</p>
    {rows.map(row=><div key={row.id} className="mm-history-item">
      <b>{row.name}</b>
      <small>{row.at} Boise · Plan {row.version}{row.version!==version?" · The shared revision has changed. Review both before saving.":""}</small>
      {confirm===row.id?<><p>Previewing this copy replaces your unsaved edits. Save a copy of those first if needed. Current QuickBooks data will be used.</p>
        <div className="mm-history-row">
          <button type="button" disabled={busy} onClick={()=>void run({action:"open",id:row.id})}>Load preview</button>
          <button type="button" onClick={()=>setConfirm("")}>Cancel</button>
        </div></>:<div className="mm-history-row">
          <button type="button" disabled={busy} onClick={()=>setConfirm(row.id)}>Preview</button>
          <button type="button" disabled={busy} onClick={()=>setConfirm("archive/"+row.id)}>Archive</button>
        </div>}
      {confirm==="archive/"+row.id&&<div className="mm-history-row">
        <button type="button" disabled={busy} onClick={()=>void run({action:"archive",id:row.id})}>Confirm archive</button>
        <button type="button" onClick={()=>setConfirm("")}>Cancel</button>
      </div>}
    </div>)}
  </details>;
}
