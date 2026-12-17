"use client";
import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { checkLinkedBudgets } from "./book-actions.ts";

/** Let the server ingest signed notifications. Refresh the visible snapshot
 * without tearing down forms, the active editor, or a scenario draft. */
export function LiveBooks({budgets=false,paused=false}:{budgets?:boolean;paused?:boolean}){
 const router=useRouter();
 useEffect(()=>{
  if(paused)return;
  let latest=0,disposed=false,running=false;
  const tick=async()=>{
   if(running||document.visibilityState!=="visible"||document.activeElement?.matches("input,select,textarea")||document.querySelector("dialog[open]"))return;
   running=true;
   try{
    if(budgets&&Date.now()-latest>=59000){
     latest=Date.now();
     await checkLinkedBudgets().catch(()=>null);
    }
    if(!disposed&&document.visibilityState==="visible"&&!document.activeElement?.matches("input,select,textarea"))router.refresh();
   }finally{running=false}
  };
  const timer=window.setInterval(tick,30000);
  document.addEventListener("visibilitychange",tick);
  return ()=>{disposed=true;clearInterval(timer);document.removeEventListener("visibilitychange",tick)};
 },[budgets,paused,router]);
 return null;
}
