"use client";
import {useState,useRef,useTransition,useEffect} from "react";
import {useRouter} from "next/navigation";
import type {ReviewData,ReviewAnswer} from "../../../lib/finance/qbo/review.ts";
import {reviewChange,checkDraw,saveCostAnswers} from "./review-actions.ts";
import {refreshBooks} from "./actions.ts";
import {correctionProof} from "./review-guide.ts";
import {money,type Snapshot} from "./model.ts";
import {stamp} from "./FlowChart.tsx";
import "./inbox.css";
import {rowKey,reviewGroups,jobShortcuts,needsOwner} from "./review-groups.ts";

type Entry=ReviewData["rows"][number];
function GroupReview({rows,busy,save,data,stage}:{
 rows:Entry[];busy:boolean;save:(rows:Entry[])=>void;data:ReviewData;stage:(rows:Entry[],job:string)=>void
}){
 const [exceptions,except]=useState<string[]>([]);
 const [job,select]=useState("");
 const selected=rows.filter(r=>!exceptions.includes(rowKey(r)));
 const total=selected.reduce((n,r)=>n+r.amount,0);
 const jobOk=!!job&&data.jobs.some(j=>j.id===job);
 return <details className="cp-detail">
  <summary>{rows[0].title} · {rows.length} charges · {money(rows.reduce((n,r)=>n+r.amount,0))}</summary>
  <p><b>Which costs go together?</b> Uncheck any exceptions. Anything unchecked stays in Questions.</p>
  <small>{rows[0].cat}</small>
  {rows.map(r=><label key={rowKey(r)} className="br-row" style={{gridTemplateColumns:"auto minmax(0,1fr) auto",cursor:"pointer",minHeight:44}}>
    <input type="checkbox" style={{width:20,height:20,minHeight:20}} disabled={busy} checked={!exceptions.includes(rowKey(r))}
     onChange={e=>except(e.target.checked?exceptions.filter(k=>k!==rowKey(r)):[...exceptions,rowKey(r)])}/>
    <span>{stamp(r.date)}<small>{r.kind} #{r.id} · Line {r.line}</small>{r.label&&r.label!==r.title&&<small>{r.label}</small>}</span>
    <strong>{money(r.amount)}</strong>
  </label>)}
  <p>{selected.length} selected · {money(total)}</p>
  <button className="cp-primary" disabled={!selected.length||busy} onClick={()=>save(selected)}>Mark {selected.length} shared in P5</button>
  <small>These costs stay in company spending. QuickBooks stays the same. Undo under Shared.</small>
  <details className="cp-detail"><summary>All for one job?</summary>
   <label>Pick the job once<select disabled={busy} value={job} onChange={e=>select(e.target.value)}>
    <option value="">Choose a job</option>
    {data.jobs.map(j=><option key={j.id} value={j.id}>{j.name}</option>)}
   </select></label>
   <small>Finance checks each line separately before saving to QuickBooks.</small>
   <button disabled={busy||!jobOk||!selected.length} onClick={()=>stage(selected,job)}>Save job for {selected.length} in P5</button>
  </details>
 </details>
}

function PickChange({row,data,finish,cancel,suggested}:{row:Entry;data:ReviewData;suggested?:string;finish:(s:string)=>void;cancel:()=>void}){
 const [account,setAccount]=useState(row.account),[job,setJob]=useState(suggested||row.job);
 const [confirmed,confirm]=useState(false),[standalone,verify]=useState(false);
 const [reason,note]=useState(""),[reply,set]=useState<ReviewAnswer|null>(null),[waiting,wait]=useState(false);
 const lock=useRef(false);
 const options=row.kind==="Deposit"?data.income:data.expenses;
 const valid=(row.kind!=="Deposit"||standalone)&&(account!==row.account||job!==row.job)&&(row.item||options.some(a=>a.id===account))&&reason.trim().length>=3;
 const preview=reply?.preview;
 async function submit(){
   if(lock.current||!valid||(preview&&!confirmed))return;
   lock.current=true;wait(true);
   try{
     const answer=await reviewChange({id:row.id,kind:row.kind,version:row.version,line:row.line,account,job,reason,preview,standalone:standalone||undefined});
     confirm(false);
     if(answer.preview&&(!answer.before||!answer.after||answer.amount!==row.amount)){
       set({message:"This line changed. Refresh QuickBooks and check it again."});
       return;
     }
     if(answer.updated)finish(answer.message);
     else set(answer);
   }catch{confirm(false);set({message:"We lost the connection. Check the original in QuickBooks before trying again."})}
   finally{wait(false);lock.current=false}
 }
 return <section className="br-edit">
 <b>{row.title} · {money(row.amount)}</b>
 <small>{stamp(row.date)} · {row.kind} #{row.id} · Line {row.line}</small>
 <p>{row.label}</p>
 {suggested&&<p>Job suggested in P5 · {data.jobs.find(j=>j.id===suggested)?.name}</p>}
 {!preview?<><p>Now in QuickBooks · {row.cat}{row.kind!=="Deposit"?" · "+row.jobName:""}</p>
 {row.kind==="Deposit"&&<p>Only use this for income paid straight into the bank. If the money pays an invoice, is a client advance, or came from another account, open QuickBooks to match it.</p>}
 {row.kind==="Deposit"&&<label className="in-check"><input type="checkbox" disabled={waiting} checked={standalone} onChange={e=>verify(e.target.checked)}/>I verified this is direct income.</label>}
 {!row.item&&<label>What was this money for?
 <select value={account} disabled={waiting} onChange={e=>{setAccount(e.target.value);set(null)}}>
 {!options.some(a=>a.id===row.account)&&<option value={row.account}>Choose a category</option>}
 {options.map(a=><option key={a.id} value={a.id}>{a.name}</option>)}</select></label>}
 {row.kind!=="Deposit"&&<label>Which job does it belong to?
 <select value={job} disabled={waiting} onChange={e=>{setJob(e.target.value);set(null)}}>
 {!row.job&&<option value="">Leave off jobs</option>}
 {data.jobs.map(a=><option key={a.id} value={a.id}>{a.name}</option>)}</select></label>}
 <div className="cp-actions" aria-label="Choose how you checked">
 {["Checked receipt","Checked invoice",...(suggested?["Verified job answer"]:[]),...(row.kind==="Deposit"?["Checked bank record"]:["Worked on this job"])].map(v=>
    <button key={v} disabled={waiting} aria-pressed={reason===v} onClick={()=>{note(v);set(null)}}>{v}</button>)}
 </div>
 <label>How do you know?<input value={reason} disabled={waiting} maxLength={180} placeholder="For example, I checked the receipt" onChange={e=>{note(e.target.value);set(null)}}/></label>
 <small>We’ll keep your note in the change history.</small></>:<>
 <h3>Does this look right?</h3>
 <p>From · {reply.before}</p><p><b>To · {reply.after}</b></p><p>Reason · {reason}</p>
 <p>This will update the original {row.kind.toLowerCase()} in QuickBooks. This line stays at {money(row.amount)}. No one gets paid or billed.</p>
 <label className="cp-line"><input type="checkbox" disabled={waiting} style={{width:20,height:20,minHeight:20}} checked={confirmed} onChange={e=>confirm(e.target.checked)}/>I checked this line and the period is open. Update QuickBooks.</label></>}
 <p role="status">{waiting?preview?"Saving and checking QuickBooks…":"Checking the original…":reply?.message}</p>
 <div className="cp-actions">
 <button className="cp-primary" disabled={!valid||waiting||!!preview&&!confirmed} onClick={submit}>{preview?"Save in QuickBooks":"Review change"}</button>
 {preview&&<button disabled={waiting} onClick={()=>{confirm(false);set(null)}}>Go back</button>}
 <button disabled={waiting} onClick={cancel}>Cancel</button>
 <a href={row.link} target="_blank" rel="noreferrer">Open original</a>
 </div></section>;
}

type SaveAnswer=(rows:Entry[],answer:"job"|"shared"|"unsure"|"undo",job?:string)=>void;
function QuickQuestion({row,jobs,busy,answer}:{row:Entry;jobs:ReviewData["jobs"];busy:boolean;answer:SaveAnswer}){
 const [other,show]=useState(false);
 const options=jobShortcuts(jobs);
 return <section className="in-card">
   <div aria-live="polite">
    <small>{stamp(row.date)} · {row.kind} #{row.id} · Line {row.line}</small>
    <div className="in-amount"><b>{row.title}</b><strong>{money(row.amount)}</strong></div>
    {row.label&&row.title!==row.label&&<small>{row.label}</small>}
    {row.answer==="changed"&&<p>QuickBooks changed or the suggested job closed. Please check this line again.</p>}
   </div>
   <h3>Which job was this for?</h3>
   <div className="in-answers">
    {other?<>
      {jobs.map(j=><button disabled={busy} key={j.id} onClick={()=>answer([row],"job",j.id)}>{j.name}</button>)}
      <button disabled={busy} onClick={()=>show(false)}>Back</button>
    </>:<>
     {options.map(j=><button disabled={busy} key={j.id} onClick={()=>answer([row],"job",j.id)}>
      {j.title}{j.title!==j.name&&<small>{j.name}</small>}</button>)}
     <button disabled={busy} onClick={()=>answer([row],"shared")}>Shared<small>For the whole business</small></button>
     {jobs.length>options.length&&<button disabled={busy} onClick={()=>show(true)}>Other job<small>See all jobs</small></button>}
     <button disabled={busy} onClick={()=>answer([row],"unsure")}>Unsure<small>Ask Finance to check</small></button>
    </>}
   </div>
   <small>One tap saves in P5. Only Finance can approve a change in QuickBooks.</small>
 </section>;
}
function lineStatus(r:Entry,data:ReviewData){
 if(r.blocked)return "Check the last save in QuickBooks before doing anything else.";
 if(r.possibleRepeat&&r.flag)return "Same place, amount and day. Check for a duplicate in QuickBooks.";
 if(r.shared)return r.shared==="note"?"Shared · QuickBooks note or category":"Shared · Saved in P5";
 if(r.answer==="job")return "Check suggested job · "+data.jobs.find(j=>j.id===r.suggestedJob)?.name;
 if(r.answer==="unsure")return "Unsure · Finance to check the receipt";
 if(r.answer==="changed")return "Check again · Transaction or job changed";
 return r.flag;
}

const changeLabels:Record<string,string>={
 cost_shared:"Shared in P5",cost_reopened:"Returned to questions",cost_unsure:"Sent to Finance",
 cost_job:"Job suggested in P5",review_saved:"Verified in QuickBooks",review_requested:"QuickBooks update requested"
};
export function BookReview({data,d,locked}:{data:ReviewData|null;d:Snapshot;locked:boolean}){
 const router=useRouter();
 const [key,pick]=useState(""),[search,find]=useState(""),[limit,more]=useState(8);
 const [mode,switchMode]=useState<"questions"|"finance">("questions");
 const [view,show]=useState<"questions"|"shared"|"all">("questions");
 const [status,tell]=useState(""),[saving,wait]=useState(false);
 const [last,setLast]=useState<string[]>([]);
 const [refreshing,redraw]=useTransition(),sharing=useRef(false);
 useEffect(()=>{
   const bill=new URLSearchParams(window.location.search).get("bill");
   if(!bill||!/^\d{1,30}$/.test(bill))return;
   const frame=requestAnimationFrame(()=>{switchMode("finance");show("all");find("Bill #"+bill)});
   return ()=>cancelAnimationFrame(frame);
 },[]);
 const waiting=saving||refreshing;
 useEffect(()=>{
   const jump=(event:Event)=>{
     if(waiting||key)return;
     const side=(event as CustomEvent).detail;
     switchMode(side==="finance"?"finance":"questions");show("questions");find("");more(8);
   };
   window.addEventListener("p5:inbox",jump);
   return ()=>window.removeEventListener("p5:inbox",jump);
 },[key,waiting]);
 const busy=locked||waiting||!d.connected;
 const rows=data?.rows??[],flagged=rows.filter(r=>r.flag),sharedRows=rows.filter(r=>r.shared);
 const questions=flagged.filter(needsOwner);
 const groups=reviewGroups(questions);
 const undo=rows.filter(r=>r.answerId&&last.includes(r.answerId)&&r.shareToken&&
   (r.shared==="confirmed"||r.answer==="job"||r.answer==="unsure"));
 const entry=rows.find(r=>rowKey(r)===key&&r.allowed&&!r.possibleRepeat&&data?.canPost);
 const queue=[...flagged.filter(r=>!needsOwner(r)),...questions];
 const billFilter=search.trim().match(/^bill #(\d{1,30})$/i)?.[1];
 const filtered=(view==="shared"?sharedRows:view==="all"?rows:queue).filter(r=>
  billFilter?r.kind==="Bill"&&r.id===billFilter:[r.title,r.label,r.jobName,r.cat,r.kind,r.id,r.date,money(r.amount),String(r.amount/100),data&&lineStatus(r,data)].join(" ").toLowerCase().includes(search.toLowerCase().trim()));
 const review=(r:Entry)=>{pick(rowKey(r));tell("");document.querySelector(".br-filter")?.scrollIntoView({block:"start"})};
 const choose=(tab:typeof view)=>{show(tab);find("");more(8)};
 const answer:SaveAnswer=async(selected,value,job)=>{
  if(sharing.current||busy||entry||!selected.length)return;
  sharing.current=true;wait(true);tell("Saving in P5…");
  try{
    const lines=selected.map(r=>({kind:r.kind,id:r.id,line:r.line,version:r.version,prior:r.shared,token:r.shareToken}));
    const result=await saveCostAnswers({lines,answer:value,job});
    tell(result.message);
    if(result.updated)setLast(value==="undo"?[]:result.answerIds??[]);
  }catch{tell("Couldn’t confirm your answer. Check the list before trying again.")}
  finally{redraw(()=>router.refresh());wait(false);sharing.current=false}
 };
 const draw=d.ownerDraw;
 const [picked,clear]=useState("");
 const prior=draw?Math.round(draw.cleared*2/draw.total):0;
 const refresh=async()=>{
  wait(true);tell("Checking QuickBooks…");
  try{tell((await refreshBooks()).message);router.refresh()}catch{tell("Couldn’t refresh. Check the connection before making changes.")}
  finally{wait(false)}
 };
 return <details id="book-review" className="cp-detail br in-panel">
 <summary><span>Review payments and fix mistakes<small>{data&&d.connected?
  questions.length+" quick questions · "+(flagged.length-questions.length)+" with Finance":"Check the connection"}{draw?.remaining?" · Owner draws pending":""}</small></span></summary><div data-guide-return=""/>
 {locked&&<p>Return to Expected and save or cancel your forecast changes before editing the books.</p>}
 {!data||!d.connected?<p role="alert">We can’t verify your books right now. <a href="/admin/finance/health">Check QuickBooks access</a></p>:<>
 <div className="in-tabs" role="group" aria-label="Review inbox">
 <button disabled={!!entry||waiting} aria-pressed={mode==="questions"} onClick={()=>switchMode("questions")}>Quick questions ({questions.length})</button>
 <button disabled={!!entry||waiting} aria-pressed={mode==="finance"} onClick={()=>{choose("questions");switchMode("finance")}}>Finance review ({flagged.length-questions.length})</button>
 </div>
 <div role="status" className="in-status">{status}
 {undo.length>0&&undo.length===last.length&&!entry&&<button disabled={busy} onClick={()=>answer(undo,"undo")}>Undo{undo.length>1?" ("+undo.length+")":""}</button>}</div>
 {mode==="questions"?<>
   {questions.length?<QuickQuestion key={questions[0].shareToken} row={questions[0]} jobs={data.jobs} busy={busy} answer={answer}/>:
     <p>No quick questions left. Finance still checks the bank and any open items.</p>}
   {groups.length>0&&<details className="cp-detail"><summary>Same answer for several purchases?</summary>
    <p>Open a group and uncheck anything that belongs elsewhere.</p>
    {groups.map(group=><GroupReview key={group.map(r=>r.shareToken).join(":")} rows={group} data={data} busy={busy}
     save={selected=>answer(selected,"shared")} stage={(selected,job)=>answer(selected,"job",job)}/>)}
   </details>}
   <small>See shared costs and past answers in Finance review.</small>
 </>:<>
 {data.paused?.length>0&&<p role="status">Direct changes paused for {data.paused.join(", ")}. Finish those corrections in QuickBooks.</p>}
 <p>Check job answers, uncertain entries and possible duplicates here. Move forecast dates in Calendar.</p>
 <details className="cp-detail"><summary>What reached QuickBooks?</summary>
   <p>{correctionProof(data)}</p>
   <small>Only corrections this dashboard has checked in QuickBooks appear in this count. A job suggestion stays in P5. Match bank transactions in QuickBooks.</small>
   <a href="/admin/finance/health?tab=activity">Check for changes waiting on QuickBooks</a>
 </details>
 {!data.canPost&&<p>You can save answers in P5. A Finance administrator must approve any QuickBooks change.</p>}
 <div className="br-filter">
 <div className="cp-actions" role="group" aria-label="Show entries" style={{gridColumn:"1 / -1"}}>
 <button disabled={!!entry} aria-pressed={view==="questions"} onClick={()=>choose("questions")}>All open ({flagged.length})</button>
 <button disabled={!!entry} aria-pressed={view==="shared"} onClick={()=>choose("shared")}>Shared ({sharedRows.length})</button>
 <button disabled={!!entry} aria-pressed={view==="all"} onClick={()=>choose("all")}>All entries</button></div>
 <label style={{gridColumn:"1 / -1"}}>{view==="shared"?"Find a shared expense":"Find a payment, bill or deposit"}<input type="search" disabled={!!entry} value={search} placeholder="Name, amount or job" onChange={e=>{find(e.target.value);more(8)}}/></label>
 </div>
 {key&&(!entry||locked)&&<button onClick={()=>pick("")}>Close this review</button>}
 {entry&&!busy?<PickChange key={key+entry.shareToken} row={entry} data={data} suggested={entry.suggestedJob} cancel={()=>pick("")} finish={s=>{pick("");tell(s);redraw(()=>router.refresh())}}/>:
 <>
 {billFilter&&<p>Showing bill #{billFilter} · <a href={"https://qbo.intuit.com/app/bill?txnId="+billFilter} target="_blank" rel="noreferrer">Open original in QuickBooks</a></p>}
 {view==="shared"&&<p>These costs still count toward P5. If one belongs to a job, choose <b>Return to questions</b>.</p>}
 {!filtered.length&&<p>{search?"No matches. Choose All entries to search the other items.":view==="shared"?"No shared expenses yet.":"No missing categories or direct job links found here. Check bank matches separately."}</p>}
 {filtered.slice(0,limit).map(r=><div className="br-row" key={rowKey(r)}>
 <div><b>{r.title}</b><small>{stamp(r.date)} · {r.kind} #{r.id} · Line {r.line} · {r.cat}{r.kind!=="Deposit"&&!r.shared?" · "+r.jobName:""}</small>
 {r.label&&r.label!==r.title&&<small>{r.label}</small>}
 <span>{lineStatus(r,data)}</span></div>
 <strong>{money(r.amount)}</strong>
 <div className="cp-actions">
 {data.canPost&&r.allowed&&!r.possibleRepeat?<button disabled={busy} onClick={()=>review(r)}>{r.answer==="job"?"Check suggested job":"Review"}</button>:
 <a href={r.link} target="_blank" rel="noreferrer">Open in QuickBooks</a>}
 {r.shareToken&&!r.possibleRepeat&&(r.shared||r.answer==="unsure"||r.answer==="job"?
 <button disabled={busy} onClick={()=>answer([r],"undo")}>Return to questions</button>:
 <button disabled={busy} onClick={()=>answer([r],"shared")}>Mark shared in P5</button>)}
 </div></div>)}
 {limit<filtered.length&&<button onClick={()=>more(limit+12)}>See more ({filtered.length-limit})</button>}</>}
 <small>Review linked payments and transfers in QuickBooks. No automatic payments or new charges.</small>
 <details className="cp-detail"><summary>Recent changes</summary>
 {data.history.length?data.history.map((v,i)=><p key={i}>{changeLabels[v.action]??"Review"} · {v.label}<small>{v.actor} · {new Date(v.date).toLocaleString("en-US",{timeZone:"America/Boise"})} MT · {v.reason}</small></p>):<p>No changes from this dashboard yet.</p>}</details>
 {draw&&<details className="cp-detail"><summary>Owner draws · {stamp(draw.date)}</summary>
 <a href="#cash-checks">Check each owner’s payment</a>
 <p><b>{money(draw.total)} paid.</b> Don’t send another payment.</p>
 <div className="cp-line"><span>Cleared the bank when last checked</span><b>{money(draw.cleared)}</b></div>
 <div className="cp-line"><span>Waiting to clear at that check</span><b>{money(draw.total-draw.cleared)}</b></div>
 <div className="cp-line"><span>Found in QuickBooks</span><b>{money(draw.total-draw.remaining)}</b></div>
 <p>{draw.remaining?money(draw.remaining)+" stays set aside until QuickBooks shows the draws. Bank and QuickBooks can update on different days.":"Both draws are recorded. We don’t subtract them again."}</p>
 <details className="cp-detail"><summary>Update what the bank shows</summary>
 <label>How many of the two draws have cleared?<select value={picked} onChange={e=>clear(e.target.value)} disabled={locked||waiting}>
 <option value="">Choose after checking the bank</option><option value="0">Neither</option><option value="1">One</option><option value="2">Both</option>
 </select></label>
 <p>This updates the bank note in P5 only. Match the withdrawals in QuickBooks to update the books.</p>
 <button disabled={locked||waiting||!picked||prior===Number(picked)} onClick={async()=>{
   wait(true);
   try{const ok=await checkDraw(draw.date,prior,Number(picked));tell(ok?"Bank note updated. No payment was made.":"This note changed. Refresh before reviewing it again.");clear("");router.refresh()}
   catch{tell("Couldn’t verify the bank note. Refresh before trying again.")}finally{wait(false)}
 }}>Confirm bank note</button></details>
 </details>}
 <details className="cp-detail"><summary>Can’t find a bank payment or deposit?</summary>
 <ol><li>Open the bank list in QuickBooks. Check the bank account, amount, date and who paid.</li>
 <li>If the payment is already in your books, choose Match. Adding it again counts it twice.</li>
 <li>Come back here and check for updates. If the match is unclear, leave it for review.</li></ol>
 <div className="cp-actions"><a href="https://qbo.intuit.com/app/banking" target="_blank" rel="noreferrer">Open bank transactions</a>
 <button disabled={waiting||locked||!d.connected} onClick={refresh}>Check for updates</button></div></details>
 <a href="/admin/finance/data-quality">See other QuickBooks checks</a>
 </>}</>}
 </details>;
}
