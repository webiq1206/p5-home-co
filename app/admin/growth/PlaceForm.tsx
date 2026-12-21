"use client";

import { useEffect, useRef, useState } from "react";
import { savePlacement } from "./actions.ts";
import { names, destinations, owners, dayPlus, isDate, type Placement } from "./plan.ts";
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
  const [values,setValues]=useState<Record<string,string>>({});
  const [touched,setTouched]=useState<string[]>([]);
  const [editing,setEditing]=useState(false);
  const [position,setPosition]=useState(0);
  const steps=p?["Location","Schedule","Review"]:["Location","Destination","Schedule","Review"];
  const last=steps.length-1;
  const schedule=last-1;
  const key=["p5-placement",week,p?.code??starter?.[0]??"new",p?.revision??0].join("/");
  const editable=p?["label","owner","active","started","review"]:["label","owner","active","started","review","code","source","slug"];

  const get=(name:string)=>form.current?.elements.namedItem(name) as HTMLInputElement|HTMLSelectElement|null;
  function readValues(){
    return Object.fromEntries(editable.map(name=>[name,get(name)?.value??""])) as Record<string,string>;
  }
  function remember(step:number){
    const fields=readValues();
    setValues(fields);
    try{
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
    }catch{ /* Ignore missing or malformed drafts. */ }finally{setValues(readValues())}
  },[key]); // The revision key changes when another user edits the placement.
  function center(){
    form.current?.scrollIntoView({block:"center",behavior:"instant"});
  }
  function focusStep(){
    const node=form.current;
    if(!node?.closest("details[open]"))return;
    node.querySelector<HTMLElement>("[data-current='yes'] :is(input:not([type=hidden]),select,button)")?.focus({preventScroll:true});
    center();
  }
  useEffect(()=>{
    const panel=form.current?.closest("details");
    if(!panel)return;
    const opened=()=>{if(panel.open)focusStep()};
    panel.addEventListener("toggle",opened);
    if(panel.open)opened();
    return ()=>panel.removeEventListener("toggle",opened);
  },[key]);
  useEffect(()=>{if(position)focusStep()},[position]);
  useEffect(()=>{if(error)center()},[error]);
  useEffect(()=>{
    const node=form.current,screen=window.visualViewport;
    if(!screen||!node)return;
    function adjust(){
      if(!node||!screen)return;
      const focused=document.activeElement;
      const compact=screen.scale===1&&screen.width<760&&innerHeight-screen.height>110&&
        focused instanceof HTMLInputElement&&node.contains(focused);
      node.toggleAttribute("data-keyboard",compact);
      if(!compact)return;
      const rect=focused?.closest("label")?.getBoundingClientRect();
      const bottom=node.querySelector(".growth-controls")?.getBoundingClientRect().bottom;
      if(!rect||!bottom)return;
      const delta=Math.max(0,bottom-screen.offsetTop-screen.height+12);
      const formTop=node.querySelector("h3")?.getBoundingClientRect().top??rect.top;
      const top=(bottom-formTop<=screen.height-20?formTop:rect.top)-screen.offsetTop-8;
      if(delta||top<0)window.scrollBy({top:Math.min(delta,top),behavior:"instant"});
    }
    const update=()=>requestAnimationFrame(adjust);
    screen.addEventListener("resize",update);
    node.addEventListener("focusin",update);
    node.addEventListener("focusout",update);
    return ()=>{
      screen.removeEventListener("resize",update);
      node.removeEventListener("focusin",update);
      node.removeEventListener("focusout",update);
    };
  },[]);
  function move(step:number,edit=false){
    setError("");setSaved(false);
    remember(step);
    setEditing(edit);
    setIndex(step);
    setPosition(n=>n+1);
  }
  const code=normalizePlacementCode(values.code??p?.code);
  const channel=p?.source??values.source??"";
  const page=p?.slug??values.slug??"";
  const labelOk=!!values.label?.trim();
  const codeOk=!!code && /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,39}$/.test(p?.code??values.code??"");
  const channelOk=!!code && validPair(code,channel);
  const dateIssue=active&&!values.started?"Add the start date.":values.started&&values.started>today?"Choose today or earlier.":
    !isDate(values.review??"")?"Choose a review date.":values.started&&values.started>values.review?"Review on or after the start.":"";
  const valid=index===0?labelOk&&codeOk:index===schedule?!dateIssue:index===last?labelOk&&codeOk&&channelOk&&!dateIssue:channelOk;
  const codeIssue=touched.includes("code")&&!codeOk;
  function forward(){
    if(!valid||index===last)return;
    move(editing?last:index+1);
  }
  const summary=[
    [values.label?.trim()||"Add a location", [code?.toUpperCase(),p?values.owner:""].filter(Boolean).join(" · ")],
    ...(!p?[[names[channel],destinations[page]+" · "+values.owner]]:[]),
    [(active?"Active":"Inactive")+(values.started?" · "+values.started:""),"Review "+(values.review||"date needed")],
  ];
  const owner=<label>Owner<select name="owner" defaultValue={p?.owner_name??"Jared"}>{owners.map(o=><option key={o}>{o}</option>)}</select></label>;
  return <form ref={form} method="post" className="growth-editor" aria-busy={pending}
    onChange={()=>{setSaved(false);setError("");remember(index)}}
    onBlur={e=>{const name=(e.target as HTMLInputElement).name;if(name)setTouched(prev=>prev.includes(name)?prev:[...prev,name])}}
    onKeyDown={e=>{if(e.key==="Enter" && e.target instanceof HTMLInputElement && e.target.type==="text" && !e.nativeEvent.isComposing){e.preventDefault();forward()}}}
    onSubmit={async event=>{
      event.preventDefault();
      if(pending||!valid)return;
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
          setError(result==="conflict"?"Code in use or record changed.":"Check the code, dates and channel.");
          return;
        }
        try{sessionStorage.removeItem(key)}catch{ /* Storage is optional. */ }
        if(!p){node.reset();setActive(false)}
        setTouched([]);setValues(readValues());setEditing(false);setIndex(0);setSaved(true);
      }catch{
        setError("Could not confirm the save. Check the registered list before trying again.");
      }finally{setPending(false)}
    }}>
    <fieldset className="growth-fields" disabled={pending}>
    <input type="hidden" name="kind" value="placement"/>
    <input type="hidden" name="week" value={week}/>
    <input type="hidden" name="revision" value={p?.revision??0}/>
    <div className="growth-progress"><h3 aria-live="polite">{index+1} of {steps.length} · {steps[index]}</h3>
      {index>0&&index<last&&<button type="button" onClick={()=>move(last)} aria-label="Review answers">Review</button>}
    </div>
    <div className="growth-step" data-current={index===0?"yes":"no"} hidden={index!==0}>
      <label>Location or campaign<small data-hint={!(touched.includes("label")&&!labelOk)?"yes":undefined} aria-live="polite">{touched.includes("label")&&!labelOk?"Add a location.":"No client names or addresses"}</small>
        <input name="label" aria-invalid={touched.includes("label")&&!labelOk} required maxLength={90} defaultValue={p?.label??starter?.[3]} placeholder="Showroom display"/>
      </label>
      {p?<><input type="hidden" name="code" value={p.code}/><input type="hidden" name="source" value={p.source}/>
        <input type="hidden" name="slug" value={p.slug}/>{owner}</>:<label>Tracking code
        <input name="code" aria-invalid={codeIssue} required pattern="[a-zA-Z0-9][a-zA-Z0-9_\-]{0,39}" maxLength={40} defaultValue={starter?.[0]} placeholder="YS002"/>
        <small data-hint={!codeIssue?"yes":undefined} aria-live="polite">{codeIssue?"Use letters, numbers, _ or a hyphen.":"Use a different code at each location."}</small>
      </label>}
    </div>
    {!p&&<div className="growth-step" data-current={index===1?"yes":"no"} hidden={index!==1}>
      <label>Channel<select name="source" defaultValue={starter?.[1]}>{PLACEMENT_SOURCES.map(s=><option key={s} value={s}>{names[s]}</option>)}</select></label>
      <label>Quote page<select name="slug" defaultValue={starter?.[2]}>{PLACEMENT_SLUGS.map(s=><option key={s} value={s}>{destinations[s]}</option>)}</select></label>
      {owner}
      <small aria-live="polite">{channelOk?"Code, channel and page lock after saving.":"Choose the channel for this code."}</small>
    </div>}
    <div className="growth-step" data-current={index===schedule?"yes":"no"} hidden={index!==schedule}>
      <label>Link status<select name="active" defaultValue={p?.active?"yes":"no"} onChange={e=>setActive(e.target.value==="yes")}>
        <option value="no">Inactive</option><option value="yes">Active</option></select></label>
      <label>Start date{!active?" (optional)":!values.started?" (required)":""}<input type="date" name="started" aria-invalid={active&&!values.started&&touched.includes("started")} required={active} defaultValue={p?.started??""} max={today}/></label>
      <label>Review or remove by<input type="date" name="review" required defaultValue={p?.review_on??dayPlus(today,21)}/></label>
    </div>
    {index===schedule&&dateIssue&&(!active||values.started)&&<small aria-live="polite">{dateIssue}</small>}
    {index===last&&<div className="growth-step growth-review" data-current="yes">
      {summary.map(([title,detail],i)=><button type="button" key={i} aria-label={"Edit "+steps[i].toLowerCase()} onClick={()=>move(i,true)}>
        <span>{title}<small>{detail}</small></span><b>Edit</b>
      </button>)}
      {p?<small>{names[channel]} · {destinations[page]}</small>:<small>{!channelOk?"Match the code and channel.":dateIssue||"Saving locks the code, channel and page."}</small>}
    </div>}
    {error&&<span role="alert">{error}</span>}
    {saved&&<span role="status">Link saved. Check the registered list.</span>}
    <div className="growth-controls">
      {index>0&&<button type="button" className="app-btn app-btn-quiet" onClick={()=>move(editing?last:index-1)}>Back</button>}
      {index<last?<button key="next" type="button" className="app-btn app-btn-primary" onClick={forward} disabled={!valid}>{editing?"Done":"Next"}</button>:<button key="save" type="submit" className="app-btn app-btn-primary" disabled={pending||!valid}>{pending?"Saving…":"Save link"}</button>}
    </div>
    </fieldset>
  </form>;
}
