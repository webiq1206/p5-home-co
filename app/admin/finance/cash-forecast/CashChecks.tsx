"use client";
import {useEffect,useState,useRef} from "react";
import {useRouter} from "next/navigation";
import {currentBookRevision} from "./actions.ts";
import {readPosted,recordBankCheck} from "./statement-actions.ts";
import {compareStatement,readStatement,readMoney,type Ledger,type StatementLine,type CheckLog} from "./statement.ts";
import {money,day,type Snapshot} from "./model.ts";
import {InfoTip} from "../../InfoTip.tsx";
import {BudgetCoverage} from "./BudgetCoverage.tsx";
import "./cash-checks.css";

const when=(at?:string|null)=>at?new Date(at).toLocaleString("en-US",{month:"short",day:"numeric",hour:"numeric",minute:"2-digit",timeZone:"America/Boise"})+" MT":"No complete check";
const labels={balance:"Bank and cards",transactions:"QuickBooks entries",recurring:"Repeating costs",labor:"Time entries",profit:"Profit and loss"};

export function DraftStatus({revision}:{revision?:string}){
 const [changed,set]=useState(false);
 useEffect(()=>{
  let active=true;
  const tick=async()=>{
   if(document.visibilityState!=="visible")return;
   const current=await currentBookRevision().catch(()=>null);
   if(active)set(!revision||!current||revision!==current);
  };
  const timer=setInterval(tick,30000);
  document.addEventListener("visibilitychange",tick);window.addEventListener("focus",tick);window.addEventListener("pageshow",tick);
  return ()=>{active=false;clearInterval(timer);document.removeEventListener("visibilitychange",tick);window.removeEventListener("focus",tick);window.removeEventListener("pageshow",tick)};
 },[revision]);
 return changed?<p role="status" className="cp-bad">The books changed or couldn’t be checked. Your draft is safe. Save or discard it, then review the updated totals.</p>:null;
}

function RecordReport({check:c,locked}:{check:CheckLog;locked:boolean}){
 const [amount,set]=useState(""),[report,note]=useState(""),[diff,difference]=useState(""),[status,say]=useState("");
 const router=useRouter();
 return <details><summary>Confirm a completed QuickBooks reconciliation</summary>
  <p>Use the final reconciliation report for this account and period. This records your review in P5 only.</p>
  <label>Report reference without account numbers<input maxLength={90} value={report} onChange={e=>note(e.target.value)}/></label>
  <label>Statement ending balance on report<input value={amount} onChange={e=>set(e.target.value)} inputMode="decimal"/></label>
  <label>Difference shown on report<input value={diff} onChange={e=>difference(e.target.value)} inputMode="decimal"/></label>
  <button disabled={locked||status==="Saving…"||readMoney(amount)!==c.closing||readMoney(diff)!==0||report.trim().length<4||/(?:\d[ -]?){8}/.test(report)}
   onClick={async()=>{
    say("Saving…");
    const ok=await recordBankCheck("report",{account:c.account,from:c.from,to:c.to,digest:c.digest,revision:c.revision,report,
       closing:readMoney(amount),difference:readMoney(diff)},null).catch(()=>false);
    say(ok?"Review recorded in P5.":"Couldn’t verify the period. Refresh and compare it again.");
    router.refresh();
   }}>Record my review in P5</button>
   <small role="status">{status}</small>
 </details>
}

export function CashChecks({d,locked,admin=false}:{d:Snapshot;locked:boolean;admin?:boolean}){
 const router=useRouter();
 const [pending,count]=useState(""),[message,say]=useState(""),[busy,wait]=useState(false);
 const [account,choose]=useState(""),[from,start]=useState(day(d.today,-30)),[to,end]=useState(d.today);
 const [opening,begin]=useState(""),[closing,finish]=useState(""),[ref,note]=useState("");
 const [flip,reverse]=useState(false),[file,select]=useState<File|null>(null);
 const [view,show]=useState<{ledger:Ledger;rows:StatementLine[];digest:string}|null>(null);
 const [limit,more]=useState(8);
 const [stage,step]=useState(0);
 const title=useRef<HTMLHeadingElement>(null);
 const fileInput=useRef<HTMLInputElement>(null);
 const advance=(n:number)=>{
   step(n);say("");
   requestAnimationFrame(()=>{title.current?.focus({preventScroll:true});title.current?.scrollIntoView({block:"start"})});
 };
 const b=d.bankCheck,feed=b?.feed;
 const chosen=d.reconciliation?.find(a=>a.id===account);
 const comparison=view&&compareStatement(view.rows,view.ledger.lines);
 const checks=b?.checks.filter(c=>c.account===account)??[];
 const overlap=checks.some(c=>c.from<=to&&c.to>=from);
 const duplicate=view&&checks.some(c=>c.digest===view.digest&&c.revision===view.ledger.revision);
 const first=readMoney(opening),last=readMoney(closing);
 const ties=first!==null&&last!==null&&comparison&&first+comparison.net===last;
 const periodOk=!!chosen&&!!from&&!!to&&from<=to&&to<=d.today&&Date.parse(to)-Date.parse(from)<100*86400000;
 const referenceOk=ref.trim().length>=2&&!/(?:\d[ -]?){8}/.test(ref);
 const ready=periodOk&&file&&file.size>0&&file.size<=1500000&&first!==null&&last!==null&&referenceOk;
 function clearFile(){
   if(fileInput.current)fileInput.current.value="";
   select(null);reverse(false);begin("");finish("");note("");reset();
 }
 function reset(){say("");more(8);show(null)}
 async function compare(){
   if(!chosen||!file||!ready||busy||locked)return;
   reset();wait(true);
   try{
     if(file.size>1500000)throw Error("Use a smaller CSV file, up to 1.5 MB.");
     const bytes=await file.arrayBuffer();
     const rows=readStatement(new TextDecoder().decode(bytes),flip);
     if(rows.some(r=>r.date<from||r.date>to))throw Error("The file includes dates outside this period. Check the first and last dates.");
     const digest=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes)),n=>n.toString(16).padStart(2,"0")).join("");
     const ledger=await readPosted({account,from,to});
     if(!ledger||ledger.limited)throw Error("Check the connection and try a shorter period.");
     show({ledger,rows,digest});advance(3);
   }catch(e){say(e instanceof Error&&e.message.length<140?e.message:"Couldn’t compare this file. Check the format and try again.")}
   finally{wait(false)}
 }
 async function save(type:"statement"|"feed"){
   if(busy||locked||(type==="statement"&&(!ready||!ties||!view||duplicate)))return;
   wait(true);
   try{
    const values=type==="feed"?Number(pending):{account,from,to,opening:first,closing:last,reference:ref,digest:view?.digest,
      revision:view?.ledger.revision,net:comparison?.net,count:view?.rows.length,unresolved:comparison?.unresolved};
    if(await recordBankCheck(type,values,feed?.at??null)){
      if(type==="statement"){clearFile();choose("");advance(0)}
      else count("");
      say("Check saved in P5. No money moved. QuickBooks is unchanged.");router.refresh();
    }else say("Couldn’t save this check. It may already be saved or the records changed. Refresh and compare again.");
   }catch{say("Check the latest history before trying again.")}
   finally{wait(false)}
 }
 return <details id="cash-checks" className="cp-panel cc">
   <summary>Check the books and bank · {d.integrityChecks?.length?d.integrityChecks.length+" to review":"See sources"}</summary><div data-guide-return=""/>
   <BalanceSources d={d}/>
   <BudgetCoverage d={d}/>
   {d.ownerDraw&&<details><summary>Both owner draws · {d.ownerDraw.date}</summary>
    {["Nick","Other owner"].map(owner=><div key={owner} className="cp-line"><span>{owner} · {money(d.ownerDraw!.total/2)} issued</span>
      <b>{d.ownerDraw!.postedOwners?.includes(owner)?"Found in QuickBooks":"Check payee and draw account"}</b></div>)}
    <p>Bank clearance reported for {money(d.ownerDraw.cleared)} in total. Confirm each withdrawal against checking. Don’t pay either owner again for this period.</p>
    <a href="#book-review">Review the owner draw note in Finance</a>
   </details>}
   <div id="bank-feed" tabIndex={-1}><div data-guide-return=""/><h3>What’s waiting in the QuickBooks bank feed? <InfoTip term="bank feed">These transactions came from the bank. Look for a matching payment or bill before adding a new entry.</InfoTip></h3></div>
   <p>{feed?feed.count+" pending when Finance checked "+when(feed.at)+".":"No bank feed check on file."} The pending list is separate from posted transactions.</p>
   <a href="https://qbo.intuit.com/app/banking" target="_blank" rel="noreferrer">Open bank transactions in QuickBooks</a>
   {locked&&<p>Return to the saved operating plan to record a check.</p>}
   <fieldset disabled={busy||locked||!b}>
    <div className="cp-line"><label>Items still pending across all accounts<input inputMode="numeric" placeholder="Enter the count after checking" value={pending} onChange={e=>count(e.target.value)}/></label>
    <button disabled={!/^\d{1,5}$/.test(pending)} onClick={()=>save("feed")}>Save count in P5</button></div>
    <details id="bank-statement"><summary>Compare a bank or card statement</summary><div data-guide-return=""/>
     <div className="cc-step">
     <h3 ref={title} tabIndex={-1}>Step {stage+1} of 4 · {["Choose the account and dates","Choose the statement file","Enter the statement balances","Check the result"][stage]}</h3>
     {stage>0&&<small>{chosen?.name||"Check account"} · {from} to {to}</small>}
     {stage===0&&<>
      <div className="cc-grid">
       <label>Account<select value={account} onChange={e=>{choose(e.target.value);clearFile()}}><option value="">Select account</option>
        {d.reconciliation?.map(a=><option key={a.id} value={a.id}>{a.name}</option>)}</select></label>
       <label>First day<input type="date" value={from} max={d.today} onChange={e=>{start(e.target.value);reset()}}/></label>
       <label>Last day<input type="date" value={to} max={d.today} onChange={e=>{end(e.target.value);reset()}}/></label>
      </div>
      {!periodOk&&<small>{chosen?"Use the dates printed on the statement, up to 100 days ending today or earlier.":"Select one bank or card account to continue."}</small>}
      {overlap&&<small>These dates overlap an earlier check. Each comparison stays separate.</small>}
      <button type="button" className="cp-primary" disabled={!periodOk} onClick={()=>advance(1)}>Next, choose file</button>
     </>}
     <div hidden={stage!==1}>
      <p>Use a CSV with Date, Description and Amount or Debit and Credit. The file stays on this device. Only the summary and reference are saved.</p>
      <div className="cc-grid">
       <label>Statement CSV<input ref={fileInput} type="file" accept=".csv,text/csv" onChange={e=>{select(e.target.files?.[0]??null);reset()}}/></label>
       <label>File signs<select value={String(flip)} onChange={e=>{reverse(e.target.value==="true");reset()}}>
         <option value="false">{chosen?.card?"Charges are positive":"Deposits are positive"}</option>
         <option value="true">{chosen?.card?"Charges are negative":"Deposits are negative"}</option></select></label>
      </div>
      <small>{!file||!file.size||file.size>1500000?"Choose a CSV up to 1.5 MB.":"Check one known transaction. With separate columns, credits start positive. Reverse signs for card charges in Debit."}</small>
      <div className="cp-actions"><button type="button" onClick={()=>advance(0)}>Back</button>
      <button type="button" className="cp-primary" disabled={!periodOk||!file||!file.size||file.size>1500000} onClick={()=>advance(2)}>Next, balances</button></div>
     </div>
     {stage===2&&<>
      <small>{file?.name}{chosen?.card?" · Enter debt as a positive amount.":""}</small>
      <div className="cc-grid">
       <label>Starting balance ($)<input inputMode="decimal" value={opening} onChange={e=>{begin(e.target.value);reset()}}/></label>
       <label>Ending balance ($)<input inputMode="decimal" value={closing} onChange={e=>{finish(e.target.value);reset()}}/></label>
       <label>Reference without account numbers<input value={ref} maxLength={90} placeholder="Example, December statement" onChange={e=>note(e.target.value)}/></label>
      </div>
      {!ready&&<small>{!periodOk?"Check the account and dates again.":first===null||last===null?"Enter both balances in dollars and cents.":!referenceOk?"Use a short name, such as December checking. Leave out numbers.":"Check the file."}</small>}
      <div className="cp-actions"><button type="button" onClick={()=>advance(1)}>Back</button>
      <button type="button" className="cp-primary" onClick={compare} disabled={!ready}>Compare with QuickBooks</button></div>
     </>}
     {stage===3&&comparison&&view&&<>
      <small>{ref} · {first!==null&&money(first)} to {last!==null&&money(last)} · {file?.name}</small>
      {duplicate&&<p>This comparison is already saved. Check again if the books change.</p>}
      <p>{view.rows.length} statement rows · Change {money(comparison.net)} · QuickBooks change {money(comparison.change)} · Difference {money(comparison.net-comparison.change)}</p>
      <p>{ties?"Statement balances add up.":first===null||last===null?"Enter both statement balances.":"Statement differs by "+money(last-first-comparison.net)+". Check file signs and missing rows."}</p>
      <p>{comparison.unresolved+view.ledger.unsupported} lines need review, including {view.ledger.unsupported} entries to check directly in QuickBooks. Posting dates can cross periods.</p>
      <div className="cp-actions"><button type="button" onClick={()=>advance(2)}>Back</button>
       <button type="button" className="cp-primary" disabled={!ties||!ready||!!duplicate} onClick={()=>save("statement")}>Save comparison in P5</button>
      </div>
      <small>Saving keeps open differences for review. Only QuickBooks can finish the reconciliation.</small>
      {comparison.items.slice(0,limit).map(({row,reason,list,many},i)=><details key={i}><summary>{row.date} · {row.label} · {money(row.amount)} · {reason}</summary>
       {list.map(l=><p key={l.key}>{l.date} · {l.key} · {l.label} · {money(l.amount)}</p>)}
       {many&&<small>More candidates in QuickBooks.</small>}
       <small>Check the account, reference and payee. Finish matching in QuickBooks.</small>
      </details>)}
      {comparison.extra.length>0&&<details><summary>{comparison.extra.length} entries without a unique statement match</summary>
       {comparison.extra.slice(0,limit).map(l=><p key={l.key}>{l.date} · {l.key} · {l.label} · {money(l.amount)}</p>)}</details>}
      {limit<Math.max(comparison.items.length,comparison.extra.length)&&<button onClick={()=>more(limit+30)}>See more rows</button>}
     </>}
     <p role="status">{busy?"Checking…":message}</p>
     </div>
    </details>
   </fieldset>
   <p className="cc-outside" role="status">{busy?"Checking…":message}</p>
   {b&&b.checks.length>0&&<details><summary>Statement comparisons · latest check for each period</summary>
     {b.checks.map(c=><div key={c.account+c.from+c.to+c.at}><p>{d.reconciliation?.find(a=>a.id===c.account)?.name??"Previous account"} · {c.from} to {c.to} · {c.reference}
      <small>{money(c.opening)} to {money(c.closing)} · {c.count} rows · {money(c.delta)} difference · {c.unresolved} to check as of {when(c.at)}</small></p>
       {c.stale?<p className="cp-bad">The entries changed. Compare the same dates again.</p>:c.report?<p>Administrator checked the report · {c.report}</p>:admin?<RecordReport check={c} locked={locked}/>:<p>Finance can record its review of the final QuickBooks report.</p>}
     </div>)}</details>}
   <a href="#cash-proof">Compare today’s account balances</a>
 </details>
}

export function BalanceSources({d}:{d:Snapshot}){
 const ev=d.evidence;
 return <>
   <p>Last complete QuickBooks check · {when(ev?.lastComplete)}</p>
   {d.integrityChecks?.length?<ul>{d.integrityChecks.map(v=><li key={v}>{v}</li>)}</ul>:null}
   <details><summary>When each number was checked</summary>
    {(Object.keys(labels) as (keyof typeof labels)[]).map(k=><div className="cp-line" key={k}><span>{labels[k]}</span><b>{when(ev?.verifiedAt[k])}</b></div>)}
    <a href="/admin/finance/health">Check connection and update history</a>
   </details>
 </>;
}
