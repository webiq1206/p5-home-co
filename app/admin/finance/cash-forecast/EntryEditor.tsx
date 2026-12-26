"use client";
import {useEffect,useRef,useState} from "react";
import {costName} from "./cost-rules.ts";
import {cadences,kinds,money,cents,type Entry,type Job,type Cadence} from "./model.ts";

const titles=["Payment type","Description","Amount","First date","Repeat","Project","Budget","Review"];
export function EntryEditor({value,jobList,simulation,onClose,onDone,scope}:{value:Entry;jobList:Job[];simulation:boolean;onClose:()=>void;onDone:(v:Entry)=>void;scope:string}){
 const key="cash-draft:"+scope;
 const [e,set]=useState(value),[step,to]=useState(0),[blur,touch]=useState(false);
 const [amount,type]=useState(value.amount?String(Math.abs(value.amount)/100):"");
 const [loaded,ready]=useState(false);
 const [last,review]=useState(false),[inspect,show]=useState(false);
 const form=useRef<HTMLFormElement>(null);
 const plus=["Client payment","Financing","Other income"].includes(e.kind);
 const canInclude=!simulation&&!plus&&!["Card payment","Tax","Distribution"].includes(e.kind);
 const update=(part:Partial<Entry>)=>set({...e,...part});
 useEffect(()=>{
   const frame=requestAnimationFrame(()=>{
   try{
     const cached=JSON.parse(sessionStorage.getItem(key)??"null");
     if(cached&&Date.now()-cached.time<1800000&&cached.id===value.id){
       set(cached.e);to(cached.step);type(cached.amount);
     }
   }catch{}
   ready(true);
   });
   return ()=>cancelAnimationFrame(frame);
 },[key,value.id]);
 useEffect(()=>{
   if(!loaded)return;
   try{sessionStorage.setItem(key,JSON.stringify({time:Date.now(),id:value.id,e,step,amount}))}catch{}
 },[e,amount,step,key,loaded,value.id]);
 useEffect(()=>{
   if(!loaded)return;
   const f=form.current;
   window.scrollTo({top:0,behavior:"instant"});
   f?.querySelector<HTMLElement>(".cp-fields input,.cp-fields select,.cp-fields button")?.focus({preventScroll:true});
 },[step,loaded,inspect]);
 useEffect(()=>{
   const back=()=>{show(false);review(false);to(i=>Math.max(0,i-1))};
   window.addEventListener("popstate",back);
   return ()=>window.removeEventListener("popstate",back);
 },[]);
 const valid=[kinds.some(k=>k===e.kind),!!e.label.trim(),/^\d+(\.\d{1,2})?$/.test(amount)&&cents(amount)>0&&cents(amount)<=1e11,e.date>="2000-01-01"&&e.date<="2100-12-31",(!e.end||(e.end>=e.date&&e.end<="2100-12-31")),!e.job||jobList.some(j=>j.id===e.job),true,true];
 const messages=["Choose a type.","Add a short description.","Enter a positive amount with up to two decimals.","Choose a date.","End date must follow the start.","Choose a current project."];
 const trimmed={...e,shares:plus||e.job?undefined:e.shares,principalOnly:e.kind==="Debt service"&&!e.job&&e.principalOnly?true:undefined,label:e.label.trim(),included:canInclude&&e.included,amount:cents(amount)*(plus?1:-1)};
 const labels=[trimmed.principalOnly?"Principal only":e.kind,e.label,money(trimmed.amount),e.date,e.repeat+(e.end?" to "+e.end:""),jobList.find(j=>j.id===e.job)?.name??"Company", (e.estimated?"Estimated":"Committed")+(trimmed.included?" · In budget":" · Additional")];
 const summary=<div className="cp-review">{labels.map((item,i)=>i<step&&<button key={i} type="button" aria-label={"Edit "+titles[i]+": "+item} onClick={()=>{review(step===7);show(false);touch(false);to(i)}}>{item.length>20?titles[i]:item} <span>{item.length>20?"View & edit":"Edit"}</span></button>)}</div>;
 const clear=()=>{try{sessionStorage.removeItem(key)}catch{}};
 const next=()=>{
   if(!valid[step]){touch(true);return}
   if(step===7){
     if(!valid.every(Boolean)){to(valid.indexOf(false));return}
     clear();onDone(trimmed);return;
   }
   if(!last&&step<7)window.history.pushState({...window.history.state,cashEntry:true},"",window.location.href);
   to(last?7:step+1);review(false);touch(false);
 };
 if(inspect)return <form className="cp-form cp-panel" ref={form} onSubmit={a=>a.preventDefault()}>
 <h2>Review entries</h2><small>Step {step+1} of 8</small><div className="cp-fields cp-inspect">{summary}</div><div className="cp-actions"><button type="button" onClick={()=>show(false)}>Return to step</button></div></form>;
 return <form className="cp-form cp-panel" ref={form} onSubmit={a=>{a.preventDefault();next()}} noValidate>
 <div><div className="cp-line"><small>{simulation?"What-if":"Operating plan"} · {step+1} of 8</small><button type="button" onClick={()=>{clear();onClose()}}>Cancel</button></div>
 <h2 aria-live="polite">{titles[step]}</h2>
 <progress max={8} value={step+1}/>
 <div key={step} onBlur={()=>touch(true)} className="cp-fields">
 {step===0&&<label>Category<select value={e.kind} onChange={a=>update({kind:a.target.value})}>{kinds.map(i=><option key={i} value={i}>{costName(i)}</option>)}</select></label>}
 {step===1&&<label>Name<input maxLength={120} autoComplete="off" value={e.label} placeholder="e.g. Electrical rough-in" onChange={a=>update({label:a.target.value})}/></label>}
 {step===2&&<label>{plus?"Money in ($)":"Money out ($)"}<input inputMode="decimal" value={amount} placeholder="0.00" onChange={a=>type(a.target.value)}/></label>}
 {step===3&&<label>Expected on<input type="date" value={e.date} min="2000-01-01" max="2100-12-31" onChange={a=>update({date:a.target.value})}/></label>}
 {step===4&&<><label>Frequency<select value={e.repeat} onChange={a=>update({repeat:a.target.value as Cadence,end:""})}>{cadences.map(i=><option key={i}>{i}</option>)}</select></label>
 {e.repeat==="1st & 15th"&&<small>Uses the 1st and 15th, beginning on or after your chosen date.</small>}
 {e.repeat==="15th & month end"&&<small>Starts on the first 15th or last day on or after your chosen date.</small>}
 {e.repeat!=="Once"&&<label>Last date (optional)<input type="date" min={e.date} max="2100-12-31" value={e.end} onChange={a=>update({end:a.target.value})}/></label>}</>}
 {step===5&&<label>Apply to<select value={e.job} onChange={a=>update({job:+a.target.value})}><option value={0}>Company</option>{jobList.map(j=><option key={j.id} value={j.id}>{j.name}</option>)}</select></label>}
 {step===6&&<><label><input type="checkbox" checked={e.estimated} onChange={a=>update({estimated:a.target.checked})}/> Estimated amount</label>
 {e.kind==="Debt service"&&!e.job&&<label><input type="checkbox" checked={!!e.principalOnly} onChange={a=>update({principalOnly:a.target.checked})}/> Repays principal on financing in this plan only. Record interest and fees separately.</label>}
 {canInclude&&<label><input type="checkbox" checked={e.included} onChange={a=>update({included:a.target.checked})}/> Already in {e.job?"remaining job budget":"monthly overhead"}</label>}
 <small>{simulation?"This changes only the scenario.":"Included costs use the existing category or job budget. Leave unchecked for additional spending."}</small></>}
 {step===7&&summary}
 {blur&&!valid[step]&&<small role="alert">{messages[step]}</small>}
 </div>
 <div className="cp-actions">{step>0&&<button type="button" onClick={()=>{touch(false);review(false);to(step-1)}}>Back</button>}
 <button type="submit" className="cp-primary" disabled={!valid[step]}>{step===7?"Apply to forecast":last?"Review":"Next"}</button></div></div>
 {step>0&&step<7&&<button type="button" onClick={()=>show(true)}>Review entries</button>}
 </form>
}
