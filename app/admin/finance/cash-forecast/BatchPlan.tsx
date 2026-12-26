"use client";
import {useDeferredValue, useMemo, useState} from "react";
import {cadences, day, kinds, money, periodEnd, plan, type Book, type Cadence, type Forecast, type Mode, type Move, type Scenario, type Snapshot} from "./model.ts";
import {adoptable, canDivide, canMove, canResize, editableSeries, seriesOf, emptyBatch, incoming, pasteBatch, previewBatch, type Batch, type BatchEdit, type BatchJob, type BatchRow} from "./batch-plan.ts";
import {reserveCheck} from "./reserve-check.ts";
import "./batch-plan.css";

type Props={
    d:Snapshot; book:Book; scenario?:Scenario; mode:Mode; busy:boolean; version:string;
    previewOnly?:boolean; onApply:(book:Book,id:string,message:string)=>void;
};
const uid=()=>crypto.randomUUID();
const fmt=(date:string)=>date?new Date(date+"T12:00:00Z").toLocaleDateString("en-US",{month:"short",day:"numeric",year:"numeric",timeZone:"UTC"}):"None in view";
const problem=(e:unknown)=>e instanceof Error?e.message:"Check the dates and amounts.";
const amount=(cents:number)=>(Math.abs(cents)/100).toFixed(2);
type Review={result:ReturnType<typeof previewBatch>;source:Book;data:Snapshot;version:string};

export function BatchPlan(props:Props) {
    const [used,open]=useState(false);
    return <details className="cp-detail bp-panel" onToggle={e=>{if(e.currentTarget.open)open(true)}}>
        <summary>Plan several changes at once</summary>
        {used&&(props.mode!=="Expected"||props.previewOnly?
            <p>Choose Expected and turn off temporary previews to change the original dates.</p>:
            <BatchEditor {...props}/>)}
    </details>;
}

function Comparison({title,f}:{title:string;f:Forecast}) {
    const yearEnd=String(Number(f.start.slice(0,4))+1)+"-12-31";
    const check=reserveCheck(f,yearEnd,f.end);
    return <div className="bp-result"><strong>{title}</strong>
        <span>Least cash, before deposits</span><b className={f.low<=0?"bp-warning":""}>{money(f.low)} · {fmt(f.lowDate)}</b>
        <span>First day at $0 or less</span><b>{fmt(f.zero)}</b>
        <span>First day below goal after job holds</span><b>{fmt(check.firstReserve??"")}</b>
        <span>Cash after job holds · {fmt(yearEnd)}</span><b>{check.deadline?money(check.deadline.available):"Outside forecast"}</b>
        <span>Largest gap to goal after holds</span><b>{money(check.worstGoal.short)}</b>
        <span>Cash after 36 months</span><b>{money(f.cash)}</b></div>;
}

function BatchEditor({d,book,scenario,busy,version,onApply}:Props) {
    const [draft,set]=useState<Batch>(()=>emptyBatch(scenario));
    const [review,show]=useState<Review|null>(null),[error,fail]=useState("");
    const [search,find]=useState(""),[limit,more]=useState(12),[days,offset]=useState("30");
    const [paste,raw]=useState(""),[common,assign]=useState(""),[filter,scope]=useState("all");
    const base=useMemo(()=>plan(d,book,"Expected"),[d,book]);
    const active=useMemo(()=>scenario?plan(d,book,"Expected",scenario):base,[base,d,book,scenario]);
    const creating=draft.target==="new",adopting=draft.target==="adopt",testing=creating||!!scenario&&!adopting;
    const f=creating?base:active;
    const end=periodEnd(d.today);
    const options=useMemo(()=>scenario?adoptable(scenario,active,base):[],[scenario,active,base]);
    const selected=new Set(draft.edits.map(e=>e.id));
    const available=useMemo(()=>{
        const parts=new Set(f.events.map(m=>m.splitOf).filter(Boolean));
        return f.events.filter(m=>canMove(m)&&!parts.has(m.id)).sort((a,b)=>a.date.localeCompare(b.date));
    },[f]);
    const names=new Map(f.jobs.map(j=>[j.id,j.name]));
    const visible=available.filter(m=>(filter==="all"||filter==="in"&&m.amount>0||filter==="out"&&m.amount<0||filter===String(m.job))&&
        [m.label,m.kind,m.source,names.get(m.job),m.date].join(" ").toLowerCase().includes(search.trim().toLowerCase()));
    const update=(change:Partial<Batch>)=>{set({...draft,...change});fail("");show(null)};
    const reset=(target=draft.target)=>{set({...emptyBatch(scenario),target});raw("");find("");scope("all");assign("");offset("30");more(12);fail("");show(null)};
    const add=(label="",kind="Other expense",repeat:Cadence="Once")=>update({rows:[...draft.rows,{id:uid(),job:0,label,kind,date:d.today,repeat,end:"",dollars:""}]});
    const replace=(r:BatchRow,patch:Partial<BatchRow>)=>update({rows:draft.rows.map(x=>x===r?{...r,...patch}:x)});
    const job=(j:BatchJob,patch:Partial<BatchJob>)=>update({jobs:draft.jobs.map(x=>x===j?{...j,...patch}:x)});
    const edit=(e:BatchEdit,patch:Partial<BatchEdit>)=>update({edits:draft.edits.map(x=>x===e?{...e,...patch}:x)});
    const pick=(rows:Move[])=>update({edits:[...draft.edits,...rows.filter(m=>!selected.has(m.id)).map(m=>({id:m.id,date:m.date}))]});
    const remove=(id:string)=>update({edits:draft.edits.filter(x=>x.id!==id)});
    const shift=(n:number)=>{
        if(!Number.isInteger(n)||Math.abs(n)>1126)return fail("Enter a whole number of days up to 1126.");
        update({edits:draft.edits.map(x=>{
            const m=available.find(m=>m.id===x.id);
            return m?{...x,date:day(m.date,n)}:x;
        })});
    };
    const preview=()=>{
        if(paste.trim())return fail("Add the pasted rows or clear the box before previewing.");
        try{
            const result=previewBatch(d,book,scenario,{...draft,id:uid()});
            show({result,source:book,data:d,version});fail("");
        }catch(e){fail(problem(e))}
    };
    const dateInput=(label:string,value:string,change:(text:string)=>void)=><label>{label}<input type="date" min={d.today} max={end} value={value} onChange={e=>change(e.target.value)}/></label>;
    const dollars=(label:string,value:string,change:(text:string)=>void,placeholder="0.00")=><label>{label}<input inputMode="decimal" value={value} placeholder={placeholder} onChange={e=>change(e.target.value)}/></label>;
    const stale=review&&(review.source!==book||review.version!==version||review.data!==d);
    const touched=!!(draft.rows.length||draft.jobs.length||draft.edits.length||draft.overrun||draft.adopt.length||paste);
    const deferred=useDeferredValue(draft);
    const instant=useMemo(()=>{
        if(!deferred.rows.length&&!deferred.jobs.length&&!deferred.edits.length&&!deferred.overrun&&!deferred.adopt.length)return null;
        try {
            const result=previewBatch(d,book,scenario,{...deferred,id:"draft-preview",name:deferred.name.trim()||"Unsaved preview"});
            return {low:result.after.low,when:result.after.lowDate,delta:result.after.cash-result.before.cash};
        }catch{return null}
    },[deferred,d,book,scenario]);
    const switchTarget=(target:Batch["target"],label:string)=><button type="button" aria-pressed={draft.target===target} disabled={touched&&draft.target!==target} onClick={()=>{if(target!==draft.target)reset(target)}}>{label}</button>;
    if(review) {
        const {after,before,summary,name,next,id}=review.result;
        const concerns=Array.from(new Set([...d.integrityChecks??[],...after.errors,...(after.conditionalReceipts?["Some deposits still depend on funding or approval."]:[]),...(after.incompleteReceipts?["Some job receipts may be missing."]:[]),...after.pending.map(m=>m.label+" needs review · "+money(m.amount))]));
        return <div className="bp-body">
            <strong>Review {name} · Expected · {fmt(after.start)} to {fmt(after.end)}</strong>
            <p>Projections only. We count bills before deposits on the same day.</p>
            <div className="bp-grid">
                {before!==review.result.base&&<Comparison title="Operating plan" f={review.result.base}/>}
                <Comparison title={creating?"Operating plan":"Before"} f={before}/>
                <Comparison title="With your changes" f={after}/>
            </div>
            <p>Change in cash at the end <strong>{money(after.cash-before.cash)}</strong> · Change in least cash <strong>{money(after.low-before.low)}</strong></p>
            {(!d.fresh||!d.connected||concerns.length>0||d.warnings.length>0||after.issues.length>0)&&<details className="bp-warning">
                <summary>Some figures need checking before you spend</summary>
                {(!d.fresh||!d.connected)&&<p>Refresh QuickBooks to update the starting numbers.</p>}
                {after.issues.length>0&&<p>Check project details in Jobs.</p>}
                <ul>{[...d.warnings,...concerns].map((msg,i)=><li key={i}>{msg}</li>)}</ul>
            </details>}
            <details open><summary>{summary.length} changes to review</summary><ul>{summary.map((text,i)=><li key={i}>{text}</li>)}</ul></details>
            <p>{adopting?"These changes move into the operating plan and leave the scenario so they count once. Other scenarios inherit the updated plan.":testing?"Only this scenario changes.":"This changes the operating forecast and flows into its scenarios."} QuickBooks stays unchanged. Use Save plan to keep the draft.</p>
            {stale&&<p role="alert">The data changed. Go back and preview again.</p>}
            <div className="cp-actions"><button type="button" onClick={()=>show(null)}>Back to edits</button>
                <button type="button" className="cp-primary" disabled={busy||!!stale} onClick={()=>{
                    if(stale||busy)return;
                    reset();onApply(next,id,"Updated the draft. Save the plan to keep it, or discard all unsaved changes.");
                }}>{testing?"Apply to scenario draft":"Apply to operating draft"}</button></div>
        </div>;
    }
    return <div className="bp-body">
        <div className="cp-actions">{scenario?switchTarget("current","Edit this scenario"):switchTarget("new","Try a scenario")}
            {scenario?switchTarget("adopt","Keep selected changes"):switchTarget("current","Edit operating plan")}
            {touched&&<button type="button" onClick={()=>reset()}>Clear this group</button>}</div>
        {adopting?<div>
            <p>Choose changes to move from {scenario?.name} into the operating forecast. Only active, independent items are eligible. Test jobs, split payments, exclusions and cost increases stay in the scenario.</p>
            {!options.length&&<p>No eligible changes in this scenario.</p>}
            {options.map(o=><label key={o.key} className="bp-check"><input type="checkbox" checked={draft.adopt.includes(o.key)} onChange={e=>update({adopt:e.target.checked?[...draft.adopt,o.key]:draft.adopt.filter(k=>k!==o.key)})}/>{o.label}</label>)}
        </div>:<>
            {creating?<label>Scenario name<input maxLength={120} value={draft.name} placeholder="Truck and a later draw" onChange={e=>update({name:e.target.value})}/></label>:
                <p>Editing a draft of <b>{scenario?.name??book.base.name}</b>. No QuickBooks records change.</p>}
            <details className="bp-group" open>
                <summary>Add payments or recurring costs ({draft.rows.length})</summary>
                <p>Add only extra amounts. To change a payment we already expect, use the section below.</p>
                <div className="cp-actions">
                    <button type="button" onClick={()=>add()}>+ Expense</button>
                    <button type="button" onClick={()=>add("","Other income")}>+ Money in</button>
                    {([["Truck payment","Debt service"],["Truck running costs","Vehicle"],["New hire with benefits and taxes","Payroll"],["Extra marketing","Advertising"],["Extra owner pay","Owner pay"]] as const).map(([label,kind])=>
                        <button type="button" key={kind} onClick={()=>add(label,kind,"Monthly")}>+ {label}</button>)}
                </div>
                <details><summary>Paste from a spreadsheet</summary><p>Copy three columns without headers. Use YYYY-MM-DD, name and dollars. Expenses need a minus sign. Review each category below.</p>
                    <textarea aria-label="Paste payments" rows={3} value={paste} onChange={e=>raw(e.target.value)}/>
                    <button type="button" onClick={()=>{try{update({rows:[...draft.rows,...pasteBatch(paste,uid)]});raw("")}catch(e){fail(problem(e))}}}>Add pasted rows</button>
                </details>
                {draft.rows.map((r,index)=><div className="bp-row" key={r.id}>
                    <div className="bp-grid">
                        <label>Item {index+1}<input maxLength={120} value={r.label} onChange={e=>replace(r,{label:e.target.value})}/></label>
                        <label>Category<select value={r.kind} onChange={e=>replace(r,{kind:e.target.value})}>{kinds.map(k=><option key={k}>{k}</option>)}</select></label>
                        {dollars(incoming(r.kind)?"Money in ($)":"Money out ($)",r.dollars,x=>replace(r,{dollars:x}))}
                        {dateInput("First date",r.date,x=>replace(r,{date:x}))}
                        <label>For<select value={r.job} onChange={e=>replace(r,{job:Number(e.target.value)})}><option value={0}>Company</option>{f.jobs.filter(j=>f.selected.has(j.id)).map(j=><option key={j.id} value={j.id}>{j.name}</option>)}</select></label>
                        <label>Repeat<select value={r.repeat} onChange={e=>replace(r,{repeat:e.target.value as Cadence})}>{cadences.map(c=><option key={c}>{c}</option>)}</select></label>
                        {r.repeat!=="Once"&&dateInput("Last date (blank keeps repeating)",r.end,x=>replace(r,{end:x}))}
                    </div>
                    <div className="cp-actions"><button type="button" onClick={()=>update({rows:[...draft.rows,{...r,id:uid()}]})}>Copy row</button>
                        <button type="button" onClick={()=>update({rows:draft.rows.filter(x=>x!==r)})}>Remove row</button></div>
                </div>)}
            </details>
            <details className="bp-group">
                <summary>Move or adjust expected payments ({selected.size} picked)</summary>
                <p>Choose future payments. Booked prices stay fixed. Changing an expected date never changes a bill’s due date in QuickBooks.</p>
                <div className="bp-grid">
                    <label>Search<input value={search} onChange={e=>{find(e.target.value);more(12)}} placeholder="Name, category or date"/></label>
                    <label>Show<select value={filter} onChange={e=>{scope(e.target.value);more(12)}}><option value="all">All payments</option><option value="in">Money in</option><option value="out">Money out</option><option value="0">Company</option>{f.jobs.map(j=><option key={j.id} value={j.id}>{j.name}</option>)}</select></label>
                </div>
                <div className="cp-actions"><button type="button" disabled={!visible.length||visible.length>500} onClick={()=>pick(visible)}>Pick all {visible.length} matches</button>
                    <button type="button" onClick={()=>update({edits:[]})}>Clear picks</button></div>
                {visible.length>500&&<small>Narrow the list to pick up to 500 items at once.</small>}
                <div className="bp-list">{visible.slice(0,limit).map(m=><label key={m.id} className="bp-check">
                    <input type="checkbox" checked={selected.has(m.id)} onChange={e=>e.target.checked?pick([m]):remove(m.id)}/>
                    <span>{m.label} · <strong>{money(m.amount)}</strong><small>{fmt(m.date)} · {names.get(m.job)??"Company"} · {m.source}</small></span>
                </label>)}
                {limit<visible.length&&<button type="button" onClick={()=>more(limit+24)}>Show more</button>}</div>
                {!!selected.size&&<>
                    <p>Move all {selected.size} from their original dates. Negative days move them earlier. Each selected occurrence changes separately.</p>
                    <div className="bp-grid">
                        <label>Days<input type="number" step="1" value={days} onChange={e=>offset(e.target.value)}/></label>
                        <button type="button" disabled={!days} onClick={()=>shift(Number(days))}>Move by days</button>
                        {dateInput("Or choose one date",common,assign)}
                        <button type="button" disabled={!common} onClick={()=>update({edits:draft.edits.map(e=>({...e,date:common}))})}>Use this date for all</button>
                    </div>
                    {draft.edits.map(e=>{
                        const m=available.find(x=>x.id===e.id);
                        const owned=m&&!creating?editableSeries(scenario??book.base,f,m):undefined;
                        return <div className="bp-row" key={e.id}>
                            <strong>{m?m.label+" · "+money(m.amount)+" · "+fmt(m.date):"Payment changed. Remove it and choose again."}</strong>
                            <div className="bp-grid">
                                {dateInput("Expected date",e.date,x=>edit(e,{date:x}))}
                                {owned&&<label>Category (entire series)<select value={e.category??owned.kind} onChange={a=>edit(e,{category:a.target.value})}>
                                    {kinds.filter(k=>k!=="Client payment"&&incoming(k)===incoming(owned.kind)).map(k=><option key={k}>{k}</option>)}
                                </select></label>}
                                {m&&canResize(m)&&!e.split&&dollars("New amount ($)",e.dollars??"",x=>edit(e,{dollars:x}),amount(m.amount))}
                                {e.split&&<>
                                    {dollars("First part ($)",e.split.dollars,x=>edit(e,{split:{...e.split!,dollars:x}}))}
                                    {dateInput("Balance due",e.split.date,x=>edit(e,{split:{...e.split!,date:x}}))}
                                </>}
                            </div>
                            <div className="cp-actions">
                                {m&&m.repeat&&m.repeat!=="Once"&&m.id.includes("@")&&<>
                                    <button type="button" onClick={()=>pick(seriesOf(m,available,true))}>Pick this and later dates</button>
                                    <button type="button" onClick={()=>pick(seriesOf(m,available,false))}>Pick whole series</button>
                                </>}
                                {m&&testing&&canDivide(d,m)&&<button type="button" onClick={()=>edit(e,{dollars:"",split:e.split?undefined:{id:uid(),date:"",dollars:""}})}>{e.split?"Keep together":"Split in two"}</button>}
                                <button type="button" onClick={()=>remove(e.id)}>Remove from picks</button>
                            </div>
                        </div>;
                    })}
                </>}
            </details>
            {testing&&<details className="bp-group">
                <summary>Test new work or higher job costs ({draft.jobs.length} phases)</summary>
                <label>Increase estimated job costs by (%)<input inputMode="decimal" value={draft.overrun} placeholder={String(scenario?.overrun??0)} onChange={e=>update({overrun:e.target.value})}/></label>
                <p>Applies to eligible estimates across jobs. Fixed bills and individual price overrides stay unchanged.</p>
                <p>Add one row per draw. Spread that phase’s outside costs weekly. P5 labor is already in payroll, so we subtract it from the phase costs paid out.</p>
                {draft.jobs.map(j=><div className="bp-row" key={j.id}>
                    <div className="bp-grid">
                        <label>Job and phase<input maxLength={120} value={j.name} onChange={e=>job(j,{name:e.target.value})}/></label>
                        {dateInput("Start",j.start,x=>job(j,{start:x}))}
                        {dateInput("Finish",j.finish,x=>job(j,{finish:x}))}
                        {dateInput("Expected payment",j.collect,x=>job(j,{collect:x}))}
                        {dollars("Client payment ($)",j.revenue,x=>job(j,{revenue:x}))}
                        {dollars("Total phase cost ($)",j.cost,x=>job(j,{cost:x}))}
                        {dollars("P5 labor in cost ($)",j.office,x=>job(j,{office:x}))}
                    </div>
                    <button type="button" onClick={()=>update({jobs:draft.jobs.filter(x=>x!==j)})}>Remove phase</button>
                </div>)}
                <button type="button" onClick={()=>update({jobs:[...draft.jobs,{id:uid(),name:"",start:d.today,finish:"",collect:"",revenue:"",cost:"",office:""}]})}>+ Job phase</button>
            </details>}
        </>}
        {instant&&deferred===draft&&!paste.trim()&&<div className="bp-result" role="status">Estimate over 36 months · Before deposits, least cash {money(instant.low)} on {fmt(instant.when)}. Change in ending cash {money(instant.delta)}. Review all checks before relying on it.</div>}
        {error&&<p role="alert" className="bp-warning">{error}</p>}
        <div className="cp-actions"><button type="button" className="cp-primary" disabled={busy||!touched} onClick={preview}>Preview changes</button><small>Nothing is saved until you review it and save the plan.</small></div>
    </div>;
}
