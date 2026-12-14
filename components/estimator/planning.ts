import { FLOWS } from "@/app/lib/estimator/flows";
import { resolveAnswers, TIER_LABELS, type Answers, type Tier } from "@/app/lib/estimator/types";
import { useEffect, useState } from "react";

export type Selection = {project:string; answers:Answers; tier:Tier};
export type Range = {low:number;high:number};
export const cash = (n:number) => "$"+Math.round(n).toLocaleString("en-US");
export const display = (r:Range|null|undefined) => r ? cash(r.low)+" to "+cash(r.high) : "Team review needed";
export function safeSelection(s:Selection):Selection|null {
  const f=FLOWS.find(x=>x.id===s?.project);
  if(!f || !Object.hasOwn(TIER_LABELS,s.tier) || !s.answers || typeof s.answers!=="object") return null;
  const answers=resolveAnswers(f,s.answers);
  if(f.id==="handyman" && !Object.keys(answers.tasks||{}).length)return null;
  return {project:f.id,answers,tier:s.tier};
}
export function projectLink(s:Selection){
  return "https://p5homeco.com/my-project#option="+encodeURIComponent(JSON.stringify(s));
}
type Prices = {version:string;ranges:(Range|null)[]};
export function usePrices(brand:string,items:Selection[],property:unknown=null){
  const key=items.length?JSON.stringify({brand,items,property}):"";
  const [last,set]=useState<{key:string;data?:Prices}>({key:""});
  useEffect(()=>{
    if(!key)return;
    const controller=new AbortController();
    const timer=setTimeout(async()=>{
      try{
        const res=await fetch("/api/estimator/preview",{method:"POST",body:key,headers:{"Content-Type":"application/json"},signal:controller.signal});
        if(!res.ok)throw Error();
        const data=await res.json();
        if(!Array.isArray(data.ranges))throw Error();
        if(!controller.signal.aborted)set({key,data});
      }catch{if(!controller.signal.aborted)set({key})}
    },320);
    return ()=>{clearTimeout(timer);controller.abort()};
  },[key]);
  const current=last.key===key && !!key;
  return {prices:current?last.data:undefined,error:current&&!last.data};
}
