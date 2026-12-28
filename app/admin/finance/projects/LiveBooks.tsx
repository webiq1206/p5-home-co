"use client";
import {useEffect,useRef,useState} from "react";
import {useRouter} from "next/navigation";
import {catchUpBooks,currentBookRevision} from "../cash-forecast/actions.ts";
import {checkLinkedBudgets} from "./book-actions.ts";
import {pollBooks,type CheckClock} from "./book-poll.ts";

type Options={budgets?:boolean;paused?:boolean;revision?:string|null;today?:string};

/** Pause through the entire edit, including when a sheet opens mid-request. */
export function useLiveBooks({budgets=false,paused=false,revision,today}:Options){
 const router=useRouter();
 const clock=useRef<CheckClock>({});
 const [issue,status]=useState("");
 useEffect(()=>{
  if(paused)return;
  let stopped=false,running=false,last=0;
  const ready=()=>!stopped&&document.visibilityState==="visible"&&
   !document.activeElement?.matches("input,select,textarea,[contenteditable]:not([contenteditable=false])")&&
   !document.querySelector('dialog[open],[role="dialog"][aria-modal="true"]:not([hidden])');
  const tick=async()=>{
   const now=Date.now();
   if(!ready()||running||now-last<2000)return;
   running=true;last=now;
   try{
    if(!budgets){router.refresh();return}
    await pollBooks({clock:clock.current,now,ready,revision,catchUp:catchUpBooks,
     linked:checkLinkedBudgets,latest:currentBookRevision,status,refresh:()=>router.refresh(),
     rollDay:()=>!!today&&new Intl.DateTimeFormat("en-CA",{timeZone:"America/Boise",year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date())!==today});
   }finally{running=false}
  };
  if(budgets)void tick();
  const timer=window.setInterval(tick,30000);
  document.addEventListener("visibilitychange",tick);
  window.addEventListener("focus",tick);
  window.addEventListener("pageshow",tick);
  return ()=>{stopped=true;clearInterval(timer);document.removeEventListener("visibilitychange",tick);
   window.removeEventListener("focus",tick);window.removeEventListener("pageshow",tick)};
 },[budgets,paused,revision,today,router]);
 return issue;
}

export function LiveBooks(options:Options){
 const issue=useLiveBooks(options);
 return issue?<p role="alert" className="mp-warning">{issue}</p>:null;
}
