"use client";
import {useState,useRef,useTransition} from "react";
import {useRouter} from "next/navigation";
import type {ReviewData,ReviewAnswer} from "../../../lib/finance/qbo/review.ts";
import {reviewChange,checkDraw,setSharedCost} from "./review-actions.ts";
import {refreshBooks} from "./actions.ts";
import {money,type Snapshot} from "./model.ts";
import {stamp} from "./FlowChart.tsx";
import {rowKey,reviewGroups} from "./review-groups.ts";

type Entry=ReviewData["rows"][number];
function GroupReview({rows,busy,save,data,stage}:{
 rows:Entry[];busy:boolean;save:(rows:Entry[])=>void;data:ReviewData;stage:(rows:Entry[],job:string)=>void
}){
 const [exceptions,except]=useState<string[]>([]);
 const [job,select]=useState("");
 const selected=rows.filter(r=>!exceptions.includes(rowKey(r)));
 const total=selected.reduce((n,r)=>n+r.amount,0);
 const jobOk=!!job&&selected.every(r=>r.allowed)&&data.jobs.some(j=>j.id===job);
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
   <small>We’ll fill in the job. You approve each QuickBooks change separately.</small>
   {selected.some(r=>!r.allowed)&&<p>Uncheck entries that must be reviewed in QuickBooks.</p>}
   <button disabled={busy||!jobOk||!selected.length} onClick={()=>stage(selected,job)}>Review one at a time</button>
  </details>
 </details>
}

function PickChange({row,data,finish,cancel,suggested}:{row:Entry;data:ReviewData;suggested?:string;finish:(s:string)=>void;cancel:()=>void}){
 const [account,setAccount]=useState(row.account),[job,setJob]=useState(suggested||row.job);
 const [confirmed,confirm]=useState(false);
 const [reason,note]=useState(""),[reply,set]=useState<ReviewAnswer|null>(null),[waiting,wait]=useState(false);
 const lock=useRef(false);
 const options=row.kind==="Deposit"?data.income:data.expenses;
 const valid=(account!==row.account||job!==row.job)&&(row.item||options.some(a=>a.id===account))&&reason.trim().length>=3;
 const preview=reply?.preview;
 async function submit(){
   if(lock.current||!valid||(preview&&!confirmed))return;
   lock.current=true;wait(true);
   try{
     const answer=await reviewChange({id:row.id,kind:row.kind,version:row.version,line:row.line,account,job,reason,preview});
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
 {!preview?<><p>Now in QuickBooks · {row.cat}{row.kind!=="Deposit"?" · "+row.jobName:""}</p>
 {row.kind==="Deposit"&&<p>Only use this for income paid straight into the bank. If the money pays an invoice, is a client advance, or came from another account, open QuickBooks to match it.</p>}
 {!row.item&&<label>What was this money for?
 <select value={account} disabled={waiting} onChange={e=>{setAccount(e.target.value);set(null)}}>
 {!options.some(a=>a.id===row.account)&&<option value={row.account}>Choose a category</option>}
 {options.map(a=><option key={a.id} value={a.id}>{a.name}</option>)}</select></label>}
 {row.kind!=="Deposit"&&<label>Which job does it belong to?
 <select value={job} disabled={waiting} onChange={e=>{setJob(e.target.value);set(null)}}>
 {!row.job&&<option value="">Leave off jobs</option>}
 {data.jobs.map(a=><option key={a.id} value={a.id}>{a.name}</option>)}</select></label>}
 <div className="cp-actions" aria-label="Choose how you checked">
 {["Checked receipt","Checked invoice",...(row.kind==="Deposit"?["Checked bank record"]:["Worked on this job"])].map(v=>
    <button key={v} disabled={waiting} aria-pressed={reason===v} onClick={()=>{note(v);set(null)}}>{v}</button>)}
 </div>
 <label>How do you know?<input value={reason} disabled={waiting} maxLength={180} placeholder="For example, I checked the receipt" onChange={e=>{note(e.target.value);set(null)}}/></label>
 <small>We’ll keep your note in the change history.</small></>:<>
 <h3>Does this look right?</h3>
 <p>From · {reply.before}</p><p><b>To · {reply.after}</b></p><p>Reason · {reason}</p>
 <p>This will update the original {row.kind.toLowerCase()} in QuickBooks. This line stays at {money(row.amount)}. No one gets paid or billed.</p>
 <label className="cp-line"><input type="checkbox" disabled={waiting} style={{width:20,height:20,minHeight:20}} checked={confirmed} onChange={e=>confirm(e.target.checked)}/>I checked this line. Update QuickBooks.</label></>}
 <p role="status">{waiting?preview?"Saving and checking QuickBooks…":"Checking the original…":reply?.message}</p>
 <div className="cp-actions">
 <button className="cp-primary" disabled={!valid||waiting||!!preview&&!confirmed} onClick={submit}>{preview?"Save in QuickBooks":"Review change"}</button>
 {preview&&<button disabled={waiting} onClick={()=>{confirm(false);set(null)}}>Go back</button>}
 <button disabled={waiting} onClick={cancel}>Cancel</button>
 <a href={row.link} target="_blank" rel="noreferrer">Open original</a>
 </div></section>;
}

export function BookReview({data,d,locked}:{data:ReviewData|null;d:Snapshot;locked:boolean}){
 const router=useRouter();
 const [key,pick]=useState(""),[search,find]=useState(""),[limit,more]=useState(8);
 const [view,show]=useState<"questions"|"shared"|"all">("questions");
 const [suggestions,suggest]=useState<Record<string,string>>({});
 const [status,tell]=useState(""),[saving,wait]=useState(false);
 const [refreshing,redraw]=useTransition(),sharing=useRef(false);
 const waiting=saving||refreshing;
 const rows=data?.rows??[],flagged=rows.filter(r=>r.flag),sharedRows=rows.filter(r=>r.shared);
 const entry=rows.find(r=>rowKey(r)===key);
 const filtered=(view==="shared"?sharedRows:view==="all"?rows:flagged).filter(r=>
  [r.title,r.label,r.jobName,r.cat,r.kind,r.id,r.date,money(r.amount),String(r.amount/100)].join(" ").toLowerCase().includes(search.toLowerCase().trim()));
 const groups=view==="questions"?reviewGroups(filtered):[];
 const staged=flagged.filter(r=>r.allowed&&!!r.shareToken&&suggestions[r.shareToken]&&data?.jobs.some(j=>j.id===suggestions[r.shareToken]));
 const review=(r:Entry)=>{pick(rowKey(r));tell("");document.querySelector(".br-filter")?.scrollIntoView({block:"start"})};
 const choose=(tab:typeof view)=>{show(tab);find("");more(8)};
 async function saveSharedGroup(selected:Entry[]){
  if(sharing.current||waiting||locked||entry||!d.connected||!selected.length||
    !groups.some(g=>selected.every(r=>g.includes(r))))return;
  sharing.current=true;wait(true);
  let saved=0;
  try{
   for(const r of selected){
    tell("Saving in P5 · "+(saved+1)+" of "+selected.length);
    const result=await setSharedCost({kind:r.kind,id:r.id,line:r.line,version:r.version,prior:"",shared:true,token:r.shareToken});
    if(!result.updated){tell(saved+" confirmed in P5. Stopped to check the next entry. "+result.message);return}
    saved++;
   }
   tell(saved+" marked shared in P5. Undo under Shared. QuickBooks is unchanged.");
  }catch{tell(saved+" confirmed in P5. Check the refreshed list before retrying. QuickBooks is unchanged.")}
  finally{redraw(()=>router.refresh());wait(false);sharing.current=false}
 }
 async function changeShared(row:Entry){
  if(sharing.current||waiting||locked||entry||!d.connected||!row.shareToken)return;
  sharing.current=true;wait(true);tell("Saving in P5…");
  try{
   const result=await setSharedCost({kind:row.kind,id:row.id,line:row.line,version:row.version,
    prior:row.shared,shared:!row.shared,token:row.shareToken});
   tell(result.message);
  }catch{tell("We couldn’t confirm the change. Check the list before trying again.")}
  finally{redraw(()=>router.refresh());wait(false);sharing.current=false}
 }
 const draw=d.ownerDraw;
 const [picked,clear]=useState("");
 const prior=draw?Math.round(draw.cleared*2/draw.total):0;
 const refresh=async()=>{
  wait(true);tell("Checking QuickBooks…");
  try{tell((await refreshBooks()).message);router.refresh()}catch{tell("Couldn’t refresh. Check the connection before making changes.")}
  finally{wait(false)}
 };
 return <details id="book-review" className="cp-detail br">
 <summary><span>Review payments and fix mistakes<small>{data?(flagged.length?flagged.length+(flagged.length===1?" line needs a look":" lines need a look"):"No category or job questions found"):"Check the connection"}{draw?.remaining?" · Owner draws waiting for QuickBooks":""}</small></span></summary>
 <p>Use this for money already in QuickBooks. Edit a forecast date under Calendar.</p>
 {draw&&<section className="br-edit">
 <h3>Owner draws · {stamp(draw.date)}</h3>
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
 </section>}
 <details className="cp-detail"><summary>Can’t find a bank payment or deposit?</summary>
 <ol><li>Open the bank list in QuickBooks. Check the bank account, amount, date and who paid.</li>
 <li>If the payment is already in your books, choose Match. Adding it again counts it twice.</li>
 <li>Come back here and check for updates. If the match is unclear, leave it for review.</li></ol>
 <div className="cp-actions"><a href="https://qbo.intuit.com/app/banking" target="_blank" rel="noreferrer">Open bank transactions</a>
 <button disabled={waiting||locked||!d.connected} onClick={refresh}>Check for updates</button></div></details>
 <p role="status">{status}</p>
 {locked&&<p>Return to Expected in your operating plan and save or cancel your forecast changes before editing the books.</p>}
 {!data||!d.connected?<p role="alert">We can’t verify your books right now. <a href="/admin/finance/health">Check QuickBooks access</a></p>:<>
 <div className="br-filter">
 <div className="cp-actions" role="group" aria-label="Show entries" style={{gridColumn:"1 / -1"}}>
 <button disabled={!!entry} aria-pressed={view==="questions"} onClick={()=>choose("questions")}>Questions ({flagged.length})</button>
 <button disabled={!!entry} aria-pressed={view==="shared"} onClick={()=>choose("shared")}>Shared ({sharedRows.length})</button>
 <button disabled={!!entry} aria-pressed={view==="all"} onClick={()=>choose("all")}>See all entries</button></div>
 <label style={{gridColumn:"1 / -1"}}>{view==="shared"?"Find a shared expense":"Find a payment, bill or deposit"}<input type="search" disabled={!!entry} value={search} placeholder="Name, amount or job" onChange={e=>{find(e.target.value);more(8)}}/></label>
 </div>

 {key&&(!entry||locked)&&<button onClick={()=>pick("")}>Close this review</button>}
 {entry&&!locked&&!waiting&&d.connected?<PickChange key={key} row={entry} data={data} suggested={staged.includes(entry)?suggestions[entry.shareToken]:undefined} cancel={()=>pick("")} finish={s=>{pick("");tell(s);redraw(()=>router.refresh())}}/>:
 <>
 {view==="questions"&&!locked&&staged.length>0&&<section className="br-edit">
   <b>{staged.length} job {staged.length===1?"suggestion":"suggestions"} left</b>
   <p>Each suggestion stays here until you confirm the change in QuickBooks. Changed lines need a fresh review.</p>
   <div className="cp-actions">
     <button disabled={waiting} onClick={()=>review(staged[0])}>Review next line</button>
     <button disabled={waiting} onClick={()=>suggest({})}>Clear suggestions</button>
   </div>
 </section>}
 {groups.length>0&&!locked&&staged.length===0&&<section className="br-edit">
  <b>Same place, same answer?</b>
  <small>Open a group to check the amounts. These are the same entries listed below.</small>
  {groups.map(group=><GroupReview key={group.map(r=>r.shareToken).join(":")} rows={group} data={data} busy={waiting}
    save={saveSharedGroup} stage={(selected,job)=>{
      suggest(Object.fromEntries(selected.map(r=>[r.shareToken,job])));
      review(selected[0]);
    }}/>)}
 </section>}
 {view==="shared"?<p>These costs still count toward P5. If one belongs to a job, choose <b>Return to questions</b>. This leaves QuickBooks unchanged.</p>:
 filtered.some(r=>r.shareToken&&!r.shared)&&<p>For the whole business? Choose <b>Mark shared</b>. It still counts as a P5 cost. QuickBooks stays the same. Undo it under Shared.</p>}
 {!filtered.length&&<p>{search?"No matches here. Choose See all entries to search other items.":view==="shared"?"No shared expenses yet.":"No missing categories or direct job links found here. Check bank matches separately."}</p>}
 {filtered.slice(0,limit).map(r=><div className="br-row" key={rowKey(r)}>
 <div><b>{r.title}</b><small>{stamp(r.date)} · {r.kind} #{r.id}{r.shareToken?" · Line "+r.line:""} · {r.cat}{r.kind!=="Deposit"&&!r.shared?" · "+r.jobName:""}</small>
 {(r.shareToken||r.shared)&&r.label&&r.label!==r.title&&<small>{r.label}</small>}
 {r.shared&&<b>{r.shared==="note"?"Shared · QuickBooks note or category":"Shared · Confirmed in P5"}</b>}
 {r.flag&&<span>{r.flag}</span>}</div>
 <strong>{money(r.amount)}</strong>
 <div className="cp-actions">
 {r.allowed?<button disabled={locked||waiting} onClick={()=>review(r)}>{staged.includes(r)?"Check suggested job":"Review"}</button>:
 <a href={r.link} target="_blank" rel="noreferrer">Check in QuickBooks</a>}
 {r.shareToken&&<button disabled={locked||waiting||!!entry} onClick={()=>changeShared(r)}>{r.shared?"Return to questions":"Mark shared"}</button>}
 </div></div>)}
 {limit<filtered.length&&<button onClick={()=>more(limit+12)}>See more ({filtered.length-limit})</button>}</>}
 <small>Linked payments, transfers and other special cases must be checked in QuickBooks. No automatic payments or new charges.</small>
 <details className="cp-detail"><summary>Recent changes</summary>
 {data.history.length?data.history.map((v,i)=><p key={i}>{v.action==="cost_shared"?"Marked shared in P5":v.action==="cost_reopened"?"Returned to questions":v.action==="review_saved"?"Confirmed":"Requested"} · {v.label}<small>{new Date(v.date).toLocaleString("en-US",{timeZone:"America/Boise"})} MT · {v.reason}</small></p>):<p>No changes from this dashboard yet.</p>}</details></>}
 <a href="/admin/finance/data-quality">See other QuickBooks checks</a>
 </details>;
}
