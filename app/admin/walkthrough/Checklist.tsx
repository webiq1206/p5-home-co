"use client";

import { useActionState, useState } from "react";
import Link from "next/link";
import { plan, services, type Options, type Origin } from "./guide.ts";
import type { Verified } from "./records.ts";
import { saveWalkthrough } from "./actions.ts";
import styles from "./walkthrough.module.css";

type Props={history:Verified[]; houzz:string; origin:Origin; manager:boolean; name:string; scope:number|null; version:null|{
  step:number; revision:number; settings:Options; owner:string; due:string; checks:string[]; followUp:string;
}};
export default function Checklist(props:Props){
  const {origin,version:v,manager,houzz,history}=props;
  const path=v?plan(v.settings):[];
  const step=v?path[v.step]:null;
  const [open,setOpen]=useState(false);
  return <section className={styles.wrap} aria-label="Staff walkthrough">
    <button type="button" className={styles.toggle} aria-expanded={open} onClick={()=>setOpen(!open)}>
      <span>{!v?"Start Walkthrough":step?"Resume walkthrough":"Closeout recorded"}</span>
      <span aria-hidden="true">{open?"−":"+"}</span>
    </button>
    {v && step && <p role="status">Step {v.step+1} of {path.length} · {step.title} · {v.owner} · Due {v.due}</p>}
    <div hidden={!open}>
      {manager && houzz && <p><a href={"https://pro.houzz.com/manage/projects/"+houzz+"/overview"} target="_blank" rel="noreferrer">Open verified Houzz job</a> · Link only</p>}
      {manager && history.length>0 && <details><summary>Completed reviews</summary><ol>
        {history.map(h=><li key={h.step}><strong>{path[h.step]?.title}</strong> · {h.evidence.owner}<p>{h.evidence.evidence}</p></li>)}
      </ol></details>}
      {v && !step ? <p>All {path.length} steps recorded. Confirm the current ledger and signed documents before any further work.</p>
        : <Entry key={v?.revision??0} {...props}/>}
      {manager && v && <details><summary>All stages</summary><ol>{path.map((s,i)=><li key={s.title}>{s.title} {i<v.step?"✓":i===v.step?"(current)":""}</li>)}</ol></details>}
    </div>
  </section>;
}
function Entry({origin,version:v,name,scope,manager,houzz}:Props){
  const [error,submit,busy]=useActionState(saveWalkthrough.bind(null,origin),"");
  const [owner,setOwner]=useState(v?.owner??name);
  const [due,setDue]=useState(v?.due??"");
  const [notes,setNotes]=useState(v?.followUp??"");
  const [checked,setChecked]=useState<string[]>(v?.checks??[]);
  const [project,setProject]=useState(houzz);
  const [service,setService]=useState("");
  const [flags,setFlags]=useState<string[]>([]);
  const path=v?plan(v.settings):[];
  const step=v?path[v.step]:null;
  const remaining=step?.checks.filter((_,i)=>!checked.includes(String(i)))??[];
  return <form action={submit} className={styles.form}>
    <input type="hidden" name="revision" value={v?.revision??0}/>
    {!step ? <>
      <p>Use this record for one scope. Verify your route before saving. It stays with the walkthrough.</p>
      <label>Service<select required name="service" value={service} onChange={e=>setService(e.target.value)}>
        <option value="">Choose work type</option>{Object.entries(services).map(([key,[label]])=><option key={key} value={key}>{label}</option>)}
      </select></label>
      {Object.entries({complex:"Multiple trades or staged work",design:"Design or selections needed",permits:"Approvals or inspections needed"}).map(([key,label])=>
        <label key={key} className={styles.check}><input type="checkbox" name={key} checked={flags.includes(key)} onChange={e=>setFlags(e.target.checked?[...flags,key]:flags.filter(k=>k!==key))}/>{label}</label>)}
    </> : <>
      <strong>{step.title} · {step.owner}</strong>
      {step.checks.map((text,i)=>{const key=String(i);return <label className={styles.check} key={text}>
        <input type="checkbox" name="check" value={key} checked={checked.includes(key)} onChange={e=>setChecked(e.target.checked?[...checked,key]:checked.filter(k=>k!==key))}/>{text}
      </label>})}
      {remaining.length>0 && <p aria-live="polite">{remaining.length} open. Next action · {remaining[0]}</p>}
      {path[(v?.step??0)+1] && <p>Next handoff · {path[(v?.step??0)+1].owner}</p>}
    </>}
    {scope ? <Link href={"/scopes/"+scope+"?tab="+(step?.tab??"record")}>Open linked scope and files</Link>
      : <p>No scope linked. <Link href="/scopes">Check existing scopes</Link> before creating one. Save here before leaving.</p>}
    {manager && origin.kind==="job" && <Link href={"/admin/finance/projects/"+origin.id+"?tab=costs"}>Check internal costs</Link>}
    {manager && !houzz && <label>Verified Houzz project number (optional)<input name="houzz" inputMode="numeric" pattern="[1-9][0-9]{0,14}" maxLength={15} value={project} onChange={e=>setProject(e.target.value)}/><small>Check the client, site and job code before saving this link. No data will sync.</small></label>}
    <label>Responsible person<input required name="owner" maxLength={100} value={owner} onChange={e=>setOwner(e.target.value)}/></label>
    <label>Next review date<input required type="date" name="due" value={due} onChange={e=>setDue(e.target.value)}/></label>
    <label>Follow-up or evidence reference<textarea name="evidence" rows={3} maxLength={1500} value={notes} onChange={e=>setNotes(e.target.value)} placeholder="Measurements, open questions or document reference"/></label>
    <small>Internal only. Keep private financial details in Finance. Save before leaving. No messages, orders, payments or approvals are issued.</small>
    {error && <p role="alert">{error}</p>}
    <button disabled={busy} type="submit" name="action" value={v?"save":"start"}>{busy?"Saving…":v?"Save progress":"Save and begin"}</button>
    {step && <button type="submit" name="action" value="advance" disabled={busy||remaining.length>0||!notes.trim()}>{v&&v.step===path.length-1?"Record completed review":"Save and continue"}</button>}
    {step&&!notes.trim() && <small>Enter an evidence reference to continue.</small>}
  </form>;
}
