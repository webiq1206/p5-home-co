"use client";
import {useId,useRef,useState,useEffect} from "react";
import {createPortal} from "react-dom";
import "./walkthrough.css";

// Keep disclosures outside cropped cards and scrollable tables. A tap pins
// the same explanation a mouse or keyboard opens. Escape or a second tap closes it.
export function InfoTip({term,children}:{term:string;children:string}){
 const id=useId(),trigger=useRef<HTMLButtonElement>(null);
 const [open,set]=useState(false),[pinned,pin]=useState(false);
 const [place,at]=useState({top:0,left:0,width:0});
 const close=()=>{set(false);pin(false)};
 useEffect(()=>{
   if(!open)return;
   const align=()=>{
     const rect=trigger.current?.getBoundingClientRect();if(!rect)return;
     const width=Math.min(310,window.innerWidth-24);
     const pop=document.getElementById(id);
     if(pop)pop.style.width=width+"px";
     const height=pop?.offsetHeight||140;
     const top=rect.bottom+8+height<=window.innerHeight-8?rect.bottom+8:Math.max(8,rect.top-8-height);
     at({top,width,left:Math.max(12,Math.min(window.innerWidth-width-12,rect.left+rect.width/2-width/2))});
   };
   const outside=(e:Event)=>{if(!(e.target instanceof Node)||(!trigger.current?.contains(e.target)&&!document.getElementById(id)?.contains(e.target)))close()};
   const escape=(e:KeyboardEvent)=>{if(e.key==="Escape")close()};
   align();const frame=requestAnimationFrame(align);
   document.addEventListener("pointerdown",outside);document.addEventListener("keydown",escape);
   window.addEventListener("resize",align);window.addEventListener("scroll",align,true);
   return ()=>{cancelAnimationFrame(frame);document.removeEventListener("pointerdown",outside);document.removeEventListener("keydown",escape);window.removeEventListener("resize",align);window.removeEventListener("scroll",align,true)};
 },[open,id]);
 return <>
  <button ref={trigger} type="button" aria-label={"Explain "+term} aria-describedby={open?id:undefined} aria-expanded={open} className="pg-tip"
   onPointerEnter={e=>{if(e.pointerType==="mouse")set(true)}} onPointerLeave={()=>{if(!pinned&&document.activeElement!==trigger.current)set(false)}}
   onFocus={()=>set(true)} onBlur={close} onClick={()=>{if(pinned)close();else{pin(true);set(true)}}}><span aria-hidden="true">?</span></button>
  {open&&createPortal(<span id={id} role="tooltip" className="pg-pop" style={{...place,visibility:place.width?"visible":"hidden"}}>{children}</span>,document.body)}
 </>
}
