"use client";

import { useEffect, useRef, useState } from "react";
import { savePlacement } from "./actions.ts";
import { names, destinations, owners, dayPlus, type Placement } from "./plan.ts";
import { PLACEMENT_SLUGS, PLACEMENT_SOURCES, normalizePlacementCode, validPair } from "../../lib/growth/placement.ts";

type Starter = readonly [string,string,string,string];
type Props = {week:string;today:string;p?:Placement;starter?:Starter};

/** Keep each step small. No contact fields, customer notes or server data in the draft. */
export default function PlaceForm({week,today,p,starter}:Props) {
  const [index,setIndex]=useState(0);
  const [active,setActive]=useState(p?.active??false);
  const [error,setError]=useState("");
  const [pending,setPending]=useState(false);
  const [saved,setSaved]=useState(false);
  const form=useRef<HTMLFormElement>(null);
  const heading=useRef<HTMLHeadingElement>(null);
  const steps=p?["Location","Schedule"]:["Location","Destination","Schedule"];
  const last=steps.length-1;
  const key=["p5-placement",week,p?.code??starter?.[0]??"new",p?.revision??0].join("/");
  const editable=p?["label","owner","active","started","review"]:["label","owner","active","started","review","code","source","slug"];

  const get=(name:string)=>form.current?.elements.namedItem(name) as HTMLInputElement|HTMLSelectElement|null;
  function remember(step:number){
    try{
      const fields=Object.fromEntries(editable.map(name=>[name,get(name)?.value]));
      sessionStorage.setItem(key,JSON.stringify({step,fields}));
    }catch{ /* Back still works if storage is unavailable. */ }
  }
  useEffect(()=>{
    try{
      const draft=JSON.parse(sessionStorage.getItem(key)??"null");
      if(!draft || !Number.isInteger(draft.step)||draft.step<0||draft.step>last)return;
      for(const name of editable){
        const field=get(name),value=draft.fields?.[name];
        if(field && typeof value==="string"&&value.length<=90)field.value=value;
      }
      setActive(get("active")?.value==="yes");
      setIndex(draft.step);
    }catch{ /* Ignore missing or malformed drafts. */ }
  },[key]); // The revision key changes when another user edits the placement.
  function move(step:number){
    setError("");
    remember(step);
    setIndex(step);
    requestAnimationFrame(()=>{
      heading.current?.focus({preventScroll:true});
      form.current?.scrollIntoView({block:"center",behavior:"instant"});
    });
  }
  function forward(){
    const current=form.current;
    if(!current)return;
    const controls=current.querySelectorAll<HTMLInputElement|HTMLSelectElement>("[data-current='yes'] input,[data-current='yes'] select");
    for(const control of controls)if(!control.reportValidity())return;
    const code=normalizePlacementCode(get("code")?.value);
    if(!get("label")?.value.trim()||!code){setError("Enter a location and a short code.");return}
    if(index===1&&!p&&!validPair(code,get("source")?.value??"")){
      setError("This code is reserved for a different channel. Change the channel or go back to edit the code.");
      return;
    }
    move(index+1);
  }
  const owner=<label>Owner<select name="owner" defaultValue={p?.owner_name??"Jared"}>{owners.map(o=><option key={o}>{o}</option>)}</select></label>;
  return <form ref={form} method="post" className="growth-editor" aria-busy={pending}
    onChange={()=>{setSaved(false);setError("");remember(index)}}
    onSubmit={async event=>{
      event.preventDefault();
      if(pending)return;
      if(index!==last){event.preventDefault();forward();return}
      const start=get("started")?.value,review=get("review")?.value;
      if(start&&review&&start>review){event.preventDefault();setError("Choose a review date on or after the start date.");return}
      const node=event.currentTarget;
      const data=new FormData(node);
      setError("");setSaved(false);setPending(true);
      remember(index);
      try{
        const result=await savePlacement(data);
        if(result!=="saved"){
          setError(result==="conflict"?"This code is in use or the placement changed. Review it before retrying.":"Check the code, dates and channel.");
          return;
        }
        try{sessionStorage.removeItem(key)}catch{ /* Storage is optional. */ }
        if(!p){node.reset();setActive(false)}
        setIndex(0);setSaved(true);
      }catch{
        setError("Could not confirm the save. Check the registered list before trying again.");
      }finally{setPending(false)}
    }}>
    <fieldset className="growth-fields" disabled={pending}>
    <input type="hidden" name="kind" value="placement"/>
    <input type="hidden" name="week" value={week}/>
    <input type="hidden" name="revision" value={p?.revision??0}/>
    <h3 ref={heading} tabIndex={-1} aria-live="polite">{index+1} of {steps.length} · {steps[index]}</h3>
    <div className="growth-step" data-current={index===0?"yes":"no"} hidden={index!==0}>
      <label>Location or campaign<small>No client names or addresses</small>
        <input name="label" required maxLength={90} defaultValue={p?.label??starter?.[3]} placeholder="Showroom display"/>
      </label>
      {p?<><input type="hidden" name="code" value={p.code}/><input type="hidden" name="source" value={p.source}/>
        <input type="hidden" name="slug" value={p.slug}/>{owner}</>:<label>Tracking code
        <input name="code" required pattern="[a-zA-Z0-9][a-zA-Z0-9_\-]{0,39}" maxLength={40} defaultValue={starter?.[0]} placeholder="YS002"/>
        <small>Use a different code at each location.</small>
      </label>}
    </div>
    {!p&&<div className="growth-step" data-current={index===1?"yes":"no"} hidden={index!==1}>
      <label>Channel<select name="source" defaultValue={starter?.[1]}>{PLACEMENT_SOURCES.map(s=><option key={s} value={s}>{names[s]}</option>)}</select></label>
      <label>Quote page<select name="slug" defaultValue={starter?.[2]}>{PLACEMENT_SLUGS.map(s=><option key={s} value={s}>{destinations[s]}</option>)}</select></label>
      {owner}
      <small>Code, channel and page lock after saving.</small>
    </div>}
    <div className="growth-step" data-current={index===last?"yes":"no"} hidden={index!==last}>
      <label>Link status<select name="active" defaultValue={p?.active?"yes":"no"} onChange={e=>setActive(e.target.value==="yes")}>
        <option value="no">Inactive</option><option value="yes">Active</option></select></label>
      <label>Start date{!active&&" (optional)"}<input type="date" name="started" required={active} defaultValue={p?.started??""} max={today}/></label>
      <label>Review or remove by<input type="date" name="review" required defaultValue={p?.review_on??dayPlus(today,21)}/></label>
    </div>
    {error&&<span role="alert">{error}</span>}
    {saved&&<span role="status">Link saved. Check the registered list.</span>}
    <div className="growth-controls">
      {index>0&&<button type="button" className="app-btn app-btn-quiet" onClick={()=>move(index-1)}>Back</button>}
      {index<last?<button key="next" type="button" className="app-btn app-btn-primary" onClick={forward}>Next</button>:<button key="save" type="submit" className="app-btn app-btn-primary" disabled={pending}>{pending?"Saving…":"Save link"}</button>}
    </div>
    </fieldset>
  </form>;
}
