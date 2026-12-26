"use client";
import {useEffect,useId,useRef,useState} from "react";
import {createPortal} from "react-dom";
import {usePathname} from "next/navigation";
import {adminGuide,type Guide} from "./guided-tasks.ts";
import "./walkthrough.css";

// Only remember where the reader paused. Never store a balance, answer or completion flag.
export function Walkthrough({guide,storageKey,label,listen=false,lockLinks=false}:{
 guide:Guide;storageKey:string;label:string;listen?:boolean;lockLinks?:boolean;
}){
 const dialog=useRef<HTMLDialogElement>(null),start=useRef<HTMLButtonElement>(null);
 const [position,move]=useState(0),[resume,mark]=useState(false);
 const [holder,place]=useState<HTMLElement|null>(null);
 const [blocked,block]=useState(false);
 const title=useId(),desc=useId();
 const i=Math.min(position,guide.steps.length-1),current=guide.steps[i];
 const change=(index:number)=>{
   move(index);mark(true);if(index!==position)place(null);
   try{sessionStorage.setItem(storageKey,String(index))}catch{}
 };
 useEffect(()=>{
   let saved=0,found=false;
   try{const value=sessionStorage.getItem(storageKey);
     if(value!==null&&/^\d+$/.test(value)&&Number(value)<guide.steps.length){saved=Number(value);found=true}}
   catch{}
   mark(found);move(saved);
   if(!listen)return;
   const show=()=>{
     if(location.hash!=="#guided-review")return;
     if(!dialog.current?.open)dialog.current?.showModal();
     history.replaceState(history.state,"",location.pathname+location.search);
   };
   show();window.addEventListener("hashchange",show);
   return ()=>window.removeEventListener("hashchange",show);
 },[listen,storageKey,guide.steps.length]);
 function finish(){
   try{sessionStorage.removeItem(storageKey)}catch{}
   mark(false);move(0);place(null);dialog.current?.close();
 }
 const destination=current.href;
 const leaving=!!lockLinks&&!destination.startsWith("#");
 return <>
  <button type="button" ref={start} aria-haspopup="dialog" className={listen?"pg-start":"pg-help"}
   onClick={()=>{
     block(!listen&&!!document.querySelector("[data-guide-busy]"));
     dialog.current?.showModal();
   }}>{!listen&&<span aria-hidden="true">?</span>}<span>{listen&&resume?"Resume review":label}</span></button>
  {holder&&resume&&createPortal(<button className="pg-continue" type="button" onClick={()=>dialog.current?.showModal()}>Return to guide · Step {i+1} of {guide.steps.length}</button>,holder)}
  <dialog ref={dialog} className="pg-walk" aria-labelledby={title} aria-describedby={desc} data-keep=""
    onClose={()=>{
      // Let the browser restore the exact opener, including an inline return link.
      if(document.activeElement===document.body)
        (holder?.querySelector<HTMLButtonElement>(".pg-continue")??start.current)?.focus({preventScroll:true});
    }}>
    <div className="pg-top"><strong id={title}>{guide.title}</strong>
     <button type="button" onClick={()=>dialog.current?.close()} aria-label="Close guide">✕</button></div>
    <div className="pg-body">
     <div className="pg-track">{guide.steps.map((step,index)=><i key={step.href+index} data-current={index===i} />)}</div>
     <label className="pg-count">Step {i+1} of {guide.steps.length}
       <select aria-label="Jump to a step" value={i} onChange={e=>change(Number(e.target.value))}>
       {guide.steps.map((step,j)=><option key={step.href+j} value={j}>{j+1}. {step.title}</option>)}</select>
     </label>
     <div id={desc} aria-live="polite" aria-atomic="true">
       <h2>{current.title}</h2>
       {current.status&&<div className="pg-fact" data-attention={!!current.attention}>{current.status}</div>}
       <p>{current.help}</p>
     </div>
     {blocked||leaving?<p role="status">Close this guide, then finish the edit or leave the preview before opening another task.</p>:
      <a className="pg-action" href={destination} onClick={()=>{
         change(i);dialog.current?.close();
         if(listen&&destination.startsWith("#")){
           const anchor=destination==="#finance-review"?"#book-review":destination;
           place(document.querySelector<HTMLElement>(anchor+" [data-guide-return]"));
         }
      }}>{current.action} <span aria-hidden="true">→</span></a>}
     {listen&&<small>Moving through the guide never clears a check or changes QuickBooks.</small>}
    </div>
    <div className="pg-bottom">
      <button type="button" disabled={!i} onClick={()=>change(i-1)}>Back</button>
      {i>0&&<button type="button" className="pg-reset" onClick={()=>change(0)}>Restart</button>}
      {i<guide.steps.length-1?<button type="button" onClick={()=>change(i+1)}>Next step</button>:
       <button type="button" onClick={finish}>End guide</button>}
    </div>
  </dialog>
 </>
}

export function StaffHelp({section,admin,finance,viewer}:{section:string;admin:boolean;finance:boolean;viewer:number}){
 const path=usePathname()||"";
 const guide=adminGuide(section,path,finance,admin);
 return <Walkthrough guide={guide} label="Help" storageKey={"p5.guide.v1."+viewer+"."+guide.title}/>;
}
