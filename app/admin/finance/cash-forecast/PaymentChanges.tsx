import {useDeferredValue,useEffect,useMemo,useRef,useState} from "react";
import {cadences,kinds,money,plan,type Book,type Mode,type Scenario,type Snapshot} from "./model.ts";
import {incoming,parseAmount,type BatchRow} from "./batch-plan.ts";
import {dateText,moveTogether,originalEdit,paymentPreview,paymentRows,type PaymentDraft,type PaymentEdit} from "./payment-changes.ts";
import "./payment-changes.css";

type Props={d:Snapshot;book:Book;scenario?:Scenario;mode:Mode;busy:boolean;initialId?:string;dirtyRef?:{current:boolean};onPreview:(next:Scenario)=>void};
const uid=()=>crypto.randomUUID();
const problem=(e:unknown)=>e instanceof Error?e.message:"Check the payment details.";
const signed=(n:number)=>(n>0?"+":"")+money(n);
function amount(raw:string,income:boolean){
  if(!raw)return "Amount needed";
  try{return signed(parseAmount(raw)*(income?1:-1))}
  catch{return "Check amount"}
}
const matches=(text:string,values:(string|undefined)[])=>values.join(" ").toLowerCase().includes(text.trim().toLowerCase());
const empty=():PaymentDraft=>({id:uid(),edits:[],added:[]});

export function PaymentChanges({d,book,scenario,mode,busy,initialId,dirtyRef,onPreview}:Props){
  const f=useMemo(()=>plan(d,book,"Expected",scenario),[d,book,scenario]);
  const rows=useMemo(()=>paymentRows(f,book,scenario),[f,book,scenario]);
  const names=useMemo(()=>new Map(f.jobs.map(j=>[j.id,j.name])),[f.jobs]);
  const activeJobs=f.jobs.filter(j=>f.selected.has(j.id));
  const [draft,setDraft]=useState(empty);
  const [search,find]=useState(""),[filter,show]=useState("All payments"),[limit,more]=useState(12);
  const [open,expand]=useState(initialId??"");
  const [options,configure]=useState("");
  const [invalid,explain]=useState("");
  const adding=draft.added.some(r=>r.id===open);
  const secondary=adding&&open===options;
  const [bulk,select]=useState(false),[picked,pick]=useState<string[]>([]);
  const [date,setDate]=useState(""),[days,setDays]=useState("7"),[action,setAction]=useState("Move to date");
  const [bulkError,fail]=useState("");
  const [source]=useState({d,book,scenario});
  const count=draft.edits.length+draft.added.length;
  const dirty=count>0;
  const activeRow=useRef<HTMLDivElement>(null);
  const group=useRef<HTMLDivElement>(null);
  useEffect(()=>{
    if(!dirty)return;
    if(dirtyRef)dirtyRef.current=true;
    const warn=(e:BeforeUnloadEvent)=>{e.preventDefault();e.returnValue=""};
    window.addEventListener("beforeunload",warn);
    return ()=>{
      if(dirtyRef)dirtyRef.current=false;
      window.removeEventListener("beforeunload",warn);
    };
  },[dirty,dirtyRef]);
  useEffect(()=>{
    if(!open&&!bulk)return;
    const frame=requestAnimationFrame(()=>(bulk?group:activeRow).current?.scrollIntoView({block:"start"}));
    return ()=>cancelAnimationFrame(frame);
  },[open,bulk,secondary]);
  const deferred=useDeferredValue(draft);
  const stale=source.d!==d||source.book!==book||source.scenario!==scenario;
  const result=useMemo(()=>{
    if(!deferred.added.length&&!deferred.edits.length)return null;
    try{return paymentPreview(d,book,scenario,deferred,mode,f)}
    catch(e){return {error:problem(e)}}
  },[d,book,scenario,deferred,mode,f]);
  const ready=!stale&&deferred===draft&&result&&!("error" in result)?result:null;
  const edits=new Map(draft.edits.map(e=>[e.id,e]));
  const displayed=rows.filter(({m,removed,pending})=>{
    if(filter==="Money in"&&m.amount<0||filter==="Money out"&&m.amount>0||filter==="Needs a date"&&!pending||
       filter==="Removed"&&!removed&&!edits.get(m.id)?.remove||filter==="My changes"&&!edits.has(m.id))return false;
    if(bulk&&(edits.get(m.id)?.remove??removed))return false;
    return !search.trim()||matches(search,[m.label,m.kind,m.source,m.milestoneName,m.party,m.date,dateText(m.date),names.get(m.job)??"Company",
      String(Math.abs(m.amount)/100),money(Math.abs(m.amount))]);
  });
  const top=displayed.find(r=>r.m.id===initialId);
  const visible=top?[top,...displayed.filter(r=>r!==top)]:displayed;
  const selection=rows.filter(({m})=>picked.includes(m.id));
  const resetSelection=(on=false)=>{select(on);pick([]);fail("");expand("")};
  const add=(income:boolean)=>{
    const id=uid();
    const row:BatchRow={id,label:"",job:0,kind:income?"Client payment":"Other expense",dollars:"",date:f.start,repeat:"Once",end:""};
    configure("");explain("");setDraft({...draft,added:[row,...draft.added]});resetSelection();expand(id);
  };
  const update=(row:BatchRow,patch:Partial<BatchRow>)=>{
    explain("");setDraft({...draft,added:draft.added.map(r=>r===row?{...r,...patch}:r)});
  };
  const finish=(row:BatchRow)=>{
    if(!row.label.trim())return explain("Enter a payment name.");
    try{parseAmount(row.dollars)}catch{return explain("Enter an amount greater than zero.")}
    if(!row.date||row.date<f.start||row.date>f.end)return explain("Choose a date in the forecast.");
    if(row.repeat!=="Once"&&row.end&&(row.end<row.date||row.end>f.end)){
      configure(row.id);explain("Check the last payment date.");return;
    }
    explain("");expand("");
  };
  const undo=(id:string)=>{
    setDraft({...draft,added:draft.added.filter(r=>r.id!==id),edits:draft.edits.filter(e=>e.id!==id)});expand("");
  };
  const replace=(items:PaymentEdit[])=>{
    const next=new Map(edits);
    for(const e of items)next.set(e.id,e);
    setDraft({...draft,edits:[...next.values()]});
  };
  const batch=()=>{
    try{
      if(!selection.length)throw Error("Select payments to change.");
      const list=selection.map(r=>edits.get(r.m.id)??originalEdit(r));
      if(action==="Remove"){
        if(selection.some(r=>r.fixed))throw Error("Bills and invoices must stay in the forecast. Deselect them to remove other payments.");
        replace(list.map(e=>({...e,remove:true})));
      }else replace(moveTogether(f,list,action==="Move by days"?{days:Number(days)}:{date}));
      resetSelection();find("");show("My changes");
    }catch(e){fail(problem(e))}
  };
  const dateInput=(label:string,value:string,set:(v:string)=>void)=><label>{label}
    <input type="date" min={f.start} max={f.end} value={value} onChange={e=>set(e.target.value)}/>
  </label>;
  const amountInput=(value:string,set:(v:string)=>void)=><label>Amount ($)
    <input inputMode="decimal" value={value} placeholder="0.00" onFocus={e=>e.target.select()} onChange={e=>set(e.target.value)}/>
  </label>;
  return <div className="pm-change">
    <p>Preview only. Your books, project records and actual payments stay unchanged.</p>
    {mode!=="Expected"&&<p>Edit planned dates and amounts here. The {mode.toLowerCase()} forecast applies its timing and cost assumptions afterward.</p>}
    <div className="pm-add">
      <button type="button" onClick={()=>add(true)}>Add income</button>
      <button type="button" onClick={()=>add(false)}>Add expense</button>
    </div>
    {draft.added.map(r=><div className="pm-box" key={r.id} ref={open===r.id?activeRow:null}>
      {open===r.id?<div className="pm-body pm-new">
        {secondary?<><b>Payment details</b>
          <div className="pm-inputs">
            <label>Project<select value={r.job} onChange={e=>{
              const job=Number(e.target.value);
              update(r,{job,kind:job&&r.kind==="Other expense"?"Project cost":!job&&r.kind==="Project cost"?"Other expense":r.kind});
            }}><option value={0}>Company</option>{activeJobs.map(j=><option key={j.id} value={j.id}>{j.name}</option>)}</select></label>
            <label>Category<select value={r.kind} onChange={e=>update(r,{kind:e.target.value})}>
              {kinds.filter(k=>incoming(k)===incoming(r.kind)).map(k=><option key={k}>{k}</option>)}
            </select></label>
            <label>Repeat<select value={r.repeat} onChange={e=>update(r,{repeat:e.target.value as BatchRow["repeat"]})}>
              {cadences.map(k=><option key={k}>{k}</option>)}
            </select></label>
            {r.repeat!=="Once"&&dateInput("Last date (optional)",r.end,v=>update(r,{end:v}))}
          </div>
          {invalid&&<p role="alert">{invalid}</p>}
          <button type="button" onClick={()=>{configure("");explain("")}}>Back to payment</button>
        </>:<>
          <b>{incoming(r.kind)?"New income":"New expense"}</b>
          <div className="pm-inputs">
            <label className="pm-name">Payment name<input value={r.label} maxLength={120} placeholder={incoming(r.kind)?"Client deposit":"Materials"} onChange={e=>update(r,{label:e.target.value})}/></label>
            {amountInput(r.dollars,v=>update(r,{dollars:v}))}
            {dateInput("Expected date",r.date,v=>update(r,{date:v}))}
          </div>
          <button type="button" className="pm-settings" onClick={()=>{configure(r.id);explain("")}}>
            Project, category &amp; repeat ›
            {(!!r.job||r.repeat!=="Once"||!["Client payment","Other expense"].includes(r.kind))&&<small>{[names.get(r.job)??"Company",r.kind,r.repeat].join(" · ")}</small>}
          </button>
          {invalid&&<p role="alert">{invalid}</p>}
          <div className="pm-actions"><button type="button" onClick={()=>undo(r.id)}>Remove</button>
            <button type="button" className="cp-primary" onClick={()=>finish(r)}>Done</button></div>
        </>}
      </div>:<button type="button" className="pm-row" onClick={()=>{configure("");explain("");expand(r.id)}}>
        <span>{r.label||"New payment"}<small>{names.get(r.job)??"Company"} · {dateText(r.date)} · {r.repeat}</small></span>
        <b>{amount(r.dollars,incoming(r.kind))}</b>
      </button>}
    </div>)}
    <div className="pm-inputs pm-search">
      <label>Find a payment<input type="search" placeholder="Project, name, date or amount" value={search} onChange={e=>{find(e.target.value);more(12)}}/></label>
      <label>Show<select value={filter} onChange={e=>{show(e.target.value);more(12)}}>
        {["All payments","Money in","Money out","Needs a date","Removed","My changes"].map(t=><option key={t}>{t}</option>)}
      </select></label>
    </div>
    <div className="pm-actions">
      <small>{bulk?picked.length+" selected":visible.length.toLocaleString("en-US")+(visible.length===1?" payment":" payments")}</small>
      <button type="button" onClick={()=>{resetSelection(!bulk);if(!bulk&&filter==="Removed")show("All payments")}}>{bulk?"Cancel selection":"Select several"}</button>
    </div>
    {bulk&&<div className="pm-box pm-body" ref={group}>
      <div className="pm-actions">
        <button type="button" disabled={!visible.length||visible.length>500} onClick={()=>{pick(visible.map(r=>r.m.id));fail("")}}>Select all {visible.length}</button>
        <button type="button" disabled={!picked.length} onClick={()=>{pick([]);fail("")}}>Clear</button>
      </div>
      {visible.length>500&&<small>Use search to select up to 500 payments together.</small>}
      <div className="pm-inputs">
        <label>Change<select value={action} onChange={e=>{setAction(e.target.value);fail("")}}>
          {["Move to date","Move by days","Remove"].map(t=><option key={t}>{t}</option>)}
        </select></label>
        {action==="Move to date"&&dateInput("New date",date,setDate)}
        {action==="Move by days"&&<label>Days (negative for earlier)<input type="number" step={1} value={days} onChange={e=>setDays(e.target.value)}/></label>}
      </div>
      {bulkError&&<p role="alert">{bulkError}</p>}
      <button type="button" disabled={!selection.length} onClick={batch}>{action==="Remove"?"Remove from forecast":"Move selected payments"}</button>
    </div>}
    {initialId&&!rows.some(r=>r.m.id===initialId)&&<small>This payment can’t be edited here. Choose another forecast payment.</small>}
    {!visible.length&&<p>No matching payments.</p>}
    <div className="pm-list">{visible.slice(0,limit).map(row=>{
      const {m,fixed,pending,removed}=row;
      const edited=edits.get(m.id),e=edited??originalEdit(row),active=open===m.id;
      const name=names.get(m.job)??"Company";
      const summary=<>
        <span>{m.label}<small>{name} · {dateText(e.date)}</small>
          {!active&&(e.remove||edited||pending||fixed)&&<small>{e.remove?"Removed":edited?"Changed":pending?"Check date":fixed?"Date only":""}</small>}
        </span>
        <b className={m.amount>0?"pm-in":""}>{edited?amount(e.dollars,m.amount>0):signed(m.amount)}</b>
      </>;
      if(bulk)return <label key={m.id} className="pm-row pm-choice">
        <input type="checkbox" checked={picked.includes(m.id)} onChange={ev=>{pick(ev.target.checked?[...picked,m.id]:picked.filter(id=>id!==m.id));fail("")}}/>
        {summary}
      </label>;
      return <div key={m.id} className={active?"pm-open":""} ref={active?activeRow:null}>
        <button type="button" className="pm-row" aria-expanded={active} onClick={()=>expand(active?"":m.id)}>{summary}</button>
        {active&&<div className="pm-body">
          {e.remove?<p>This payment is left out of the forecast.</p>:<>
            <div className="pm-inputs">
              {!fixed&&amountInput(e.dollars,dollars=>replace([{...e,dollars}]))}
              {dateInput("Expected date",e.date,date=>replace([{...e,date}]))}
            </div>
            {edited&&<small>Previous estimate · {money(Math.abs(m.amount))} on {dateText(m.date)}</small>}
            {fixed&&<small>Only the expected date can change. The recorded amount stays fixed.</small>}
            {m.progress&&!!(m.progress.direct||m.progress.credit)&&<small>Enter only the money reaching your bank, after credits and direct payments.</small>}
          </>}
          <div className="pm-actions">
            {edited&&<button type="button" onClick={()=>undo(m.id)}>Undo</button>}
            {!fixed&&(!e.remove||removed)&&<button type="button" onClick={()=>{replace([{...e,remove:!e.remove}]);if(!e.remove)expand("")}}>
              {e.remove?"Restore payment":"Remove from forecast"}</button>}
            <button type="button" onClick={()=>expand("")}>Done</button>
          </div>
        </div>}
      </div>;
    })}</div>
    {visible.length>limit&&<button type="button" onClick={()=>more(limit+24)}>Show more payments</button>}
    {bulk&&!!selection.length&&<div className="pm-preview pm-selected">
      <button type="button" className="cp-primary" onClick={()=>{
        group.current?.scrollIntoView({block:"start"});
        group.current?.querySelector("select")?.focus({preventScroll:true});
      }}>Review selection ({selection.length})</button>
    </div>}
    {!bulk&&dirty&&!adding&&<div className="pm-preview">
      <div role="status">
        {stale?<p>Payments changed. Reopen the editor to review updated dates and amounts.</p>:
         deferred!==draft?<small>Updating…</small>:result&&"error" in result?<p>{result.error}</p>:
         ready&&<>
          {ready.impact.first&&<b>Bank change · {signed(ready.impact.first.change)} on {dateText(ready.impact.first.date)}</b>}
          <small>Bank balance on {dateText(ready.impact.end)} · {money(ready.impact.closing)} ({signed(ready.impact.change)})</small>
          {ready.adjusted&&<small>Related estimates changed with the budget.</small>}
          {ready.warning&&<small>{ready.warning}</small>}
         </>}
      </div>
      <div className="pm-actions">
        <button type="button" onClick={()=>{setDraft(empty());resetSelection();show("All payments")}}>Undo all</button>
        <button type="button" className="cp-primary" disabled={busy||!ready} onClick={()=>{if(ready)onPreview(ready.next)}}>Preview changes</button>
      </div>
    </div>}
  </div>;
}
