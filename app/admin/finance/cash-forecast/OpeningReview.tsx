import {useState,useRef,useEffect} from "react";
import {money,type Snapshot} from "./model.ts";
import {parseOpening,type Opening} from "./bank-opening.ts";
import {readMoney} from "./statement.ts";
import {stamp} from "./MapChart.tsx";

const fields=[
 ["current","Current balance","Include all bank accounts shown, even money on hold."],
 ["available","Available now","Use the same accounts. Leave out credit lines and funds on hold."],
 ["tax","Available tax savings","How much of that available cash is for taxes? Enter 0 if none."],
 ["operating","Available operating savings","Exclude any membership share you can’t withdraw. Enter 0 if none."]
] as const;
type Props={session:string;release?:string;changeRelease:(date:string)=>void;source:Snapshot;value?:Opening;apply:(v:Opening|null)=>void};

export function OpeningReview({session,source,value,apply,release,changeRelease}:Props){
 const [error,setError]=useState("");
 const keyName=session+":opening";
 const [draftStep]=useState(()=>{
   try{
     const v=JSON.parse(sessionStorage.getItem(keyName)??"null");
     if(v&&Date.now()-v.at<1800000&&v.at<=Date.now()&&Number.isInteger(v.step)&&v.step>=0&&v.step<=fields.length&&
        Array.isArray(v.inputs)&&v.inputs.length===fields.length&&v.inputs.every((a:unknown)=>typeof a==="string"&&a.length<=32)){
       const [current,available,tax,operating]=v.inputs.map(readMoney);
       if(v.step<fields.length||parseOpening({date:source.today,current,available,tax,operating},source.today))
         return v as {step:number;inputs:string[]};
     }
   }catch{}
 });
 const [step,move]=useState(draftStep?.step??0);
 const [inputs,setInputs]=useState(()=>draftStep?.inputs??fields.map(([key])=>value?(value[key]/100).toFixed(2):""));
 const target=useRef<HTMLInputElement>(null);
 const preview=useRef<HTMLElement>(null);
 const clear=()=>{try{sessionStorage.removeItem(keyName)}catch{}};
 useEffect(()=>{
   if(step<0)return;
   try{sessionStorage.setItem(keyName,JSON.stringify({inputs,step,at:Date.now()}))}catch{}
 },[keyName,step,inputs]);
 const showStep=(to:number)=>{
   setError("");move(to);
   requestAnimationFrame(()=>{
    const el=to===fields.length?preview.current:target.current;
    el?.closest("[data-map-scroll]")?.scrollTo({top:0,behavior:"instant"});
    el?.focus({preventScroll:true});
   });
 };
 useEffect(()=>{
   const restore=(event:PopStateEvent)=>{
     const selected=event.state?.cashOpeningStep;
     let to=Number.isInteger(selected)&&selected>=0&&selected<=fields.length?selected:0;
     if(selected===-1&&source.bankRecord&&release)to=-1;
     // A user can change a previous answer before navigating forward again.
     const values=inputs.map(readMoney);
     for(let i=0;i<to;i++){
       const amount=values[i];
       if(amount===null||Math.abs(amount)>1e11||
          (i>=2&&(amount<0||amount+(i===3?values[2]??0:0)>Math.max(0,values[1]??0))))to=i;
     }
     showStep(to);
   };
   window.addEventListener("popstate",restore);
   return ()=>window.removeEventListener("popstate",restore);
 },[inputs,source.bankRecord,release]);
 const next=(to:number)=>{
   if((to>step&&step>=0)||to<0){
     history.replaceState({...history.state,cashOpeningStep:step},"",location.href);
     history.pushState({...history.state,cashOpeningStep:to},"",location.href);
   }else history.replaceState({...history.state,cashOpeningStep:to},"",location.href);
   showStep(to);
 };
 const bank=source.bankRecord;
 if(step<0&&bank&&release)return <form className="cr-form" onSubmit={e=>{
   e.preventDefault();const date=String(new FormData(e.currentTarget).get("release"));
   if(date>=source.today&&/^\d{4}-\d{2}-\d{2}$/.test(date)){clear();changeRelease(date)}
 }}>
   <label>Expected release · {money(bank.hold)}<input ref={target} type="date" name="release" required min={source.today} defaultValue={release}/></label>
   <div className="cr-actions"><button type="button" onClick={()=>next(0)}>Back</button>
    <button type="submit" className="cp-primary">Preview date</button></div>
   <small>This frees up cash already in checking. Previewing the date uses the bank snapshot.</small>
 </form>;
 const [current,available,tax,operating]=inputs.map(readMoney);
 const draft=parseOpening({date:source.today,current,available,tax,operating},source.today);
 if(step===fields.length&&draft)return <div className="cr-form">
    <b tabIndex={-1} ref={preview}>Preview · {stamp(source.today,true)}</b>
    <div className="cr-result">
      <span>Current <b>{money(draft.current)}</b></span>
      <span>Available <b>{money(draft.available)}</b></span>
      <span>Set aside <b>{money(draft.tax+draft.operating)}</b></span>
      <span>After savings <b>{money(draft.available-draft.tax-draft.operating)}</b></span>
    </div>
    <div className="cr-actions"><button onClick={()=>next(0)}>Edit</button>
      <button className="cp-primary" onClick={()=>{clear();apply(draft)}}>Preview with bank figures</button></div>
    <small>Check for payments already deducted. This preview keeps scheduled payments and never changes QuickBooks.</small>
 </div>;
 const [key,label,hint]=fields[step];
 const amount=readMoney(inputs[step]);
 const problem=amount===null||Math.abs(amount)>1e11?"Enter a dollar amount up to $1 billion.":
   step>1&&(amount<0||amount+(step===3?tax??0:0)>Math.max(0,available??0))?"Savings must fit within available cash.":"";
 return <form className="cr-form cr-step" key={key} onSubmit={event=>{
   event.preventDefault();
   if(problem)return setError(problem);
   next(step+1);
 }}>
   <label>{step+1} of 4 · {label} ($)
    <input ref={target} onBlur={()=>setError(problem)} name={key} inputMode="decimal" enterKeyHint="next" required autoComplete="off" value={inputs[step]}
     onChange={e=>{setError("");setInputs(inputs.map((v,i)=>i===step?e.target.value:v))}}/>
   </label>

   <div className="cr-actions">
    {step>0&&<button type="button" onClick={()=>next(step-1)}>Back</button>}
    <button disabled={!!problem} className="cp-primary">{step===3?"Review balances":"Continue"}</button>
   </div>
   {error?<small role="alert">{error}</small>:<small>{hint}</small>}
   {step===0&&<>
    {bank&&release&&<button type="button" onClick={()=>next(-1)}>Edit hold release · {stamp(release)}</button>}
    <small>{bank?"Bank review · "+stamp(bank.date,true):"QuickBooks total · "+money(source.bank)}. Preview only.</small>
    {value&&<button type="button" onClick={()=>{clear();apply(null)}}>Reset starting cash</button>}
   </>}
 </form>;
}
