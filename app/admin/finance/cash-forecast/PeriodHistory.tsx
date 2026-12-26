"use client";
import {useState} from "react";
import {reviewMonth} from "./history-actions.ts";
import type {MonthHistory} from "./period-store.ts";
import {money} from "./model.ts";
import "./plan-history.css";

function dollars(n?:number|null){return n==null?"Unavailable":money(n)}
const rows=[
  ["opening","Opening bank"],["totalIn","Deposits"],["totalOut","Payments"],["closing","Closing bank"]
] as const;

function Activity({data}:{data:MonthHistory}){
  const [limit,setLimit]=useState(20);
  const [all,showAll]=useState(false);
  const corrections=data.activity.filter(r=>r.changed);
  const visible=all||!corrections.length?data.activity:corrections;
  if(!visible.length)return <p>No bank entries to compare for this month.</p>;
  return <details>
    <summary>Bank entries · {corrections.length?corrections.length+" changed":visible.length+" posted"}</summary>
    {corrections.length>0&&<button type="button" onClick={()=>{showAll(!all);setLimit(20)}}>
      {all?"Show changes only":"Show all entries"}
    </button>}
    <p>Deposits increase cash. Payments appear as negative amounts. Check missing or changed items against the statement.</p>
    {visible.slice(0,limit).map(r=><div className="mm-history-item" key={r.key}>
      <b>{r.status} · {r.label}</b>
      <small>{r.priorDate&&r.priorDate!==r.date&&r.priorDate+" moved to "}{r.date} · {r.key}</small>
      <div className="mm-comparison">
        <span>{r.link&&<a href={r.link} target="_blank" rel="noopener noreferrer">QuickBooks record</a>}</span>
        <span><small>At close</small>{r.before===null?"No entry":money(r.before)}</span>
        <strong><small>Latest</small>{r.now===null?"No entry":money(r.now)}</strong>
      </div>
    </div>)}
    {visible.length>limit&&<button type="button" onClick={()=>setLimit(limit+20)}>Show more entries</button>}
  </details>;
}

export default function PeriodHistory({onAccess}:{onAccess?:(period:string,canEdit:boolean)=>void}={}){
  const [data,setData]=useState<MonthHistory|null>(null);
  const [selected,select]=useState("");
  const [reason,setReason]=useState("");
  const [busy,setBusy]=useState(false);
  const [message,setMessage]=useState("");
  async function check(period?:string,change=false){
    if(busy)return;
    setBusy(true);setMessage("");
    try{
      const result=await reviewMonth(period,change&&data?{
        period:data.period,revision:data.revision,reason,
        change:data.open?"reclose":"reopen"
      }:undefined);
      if(!result)throw Error();
      setData(result);select(result.period);setReason("");
      onAccess?.(result.period,result.administrator&&result.open&&result.mine);
      if(change)setMessage(result.open?"Month reopened. Only you can change past planning inputs.":"Closed. The previous version is preserved.");
    }catch{
      setMessage("Could not verify this month. Check Finance access and refresh to review the latest figures.");
    }finally{setBusy(false)}
  }
  const old=data?.baseline;
  return <details className="cp-detail mm-history" onToggle={e=>{
    if(e.target===e.currentTarget&&e.currentTarget.open)void check(selected||undefined);
  }}>
    <summary>Month history and corrections</summary>
    <p>Past months close automatically in Boise. Changes in QuickBooks appear here for review. Closing a month does not reconcile the bank.</p>
    <div className="mm-history-row">
      <label>Past month
        <input type="month" min="2000-01" max={data?.latest} value={selected} disabled={busy}
          onChange={e=>{select(e.target.value);setReason("");setMessage("")}}/>
      </label>
      <button type="button" disabled={busy} onClick={()=>void check(selected||undefined)}>{data?.period===selected?"Refresh":"View month"}</button>
    </div>
    <p role="status">{busy?"Checking month…":message}</p>
    {data&&data.period===selected&&<>
      <h3>{selected} · {data.open?"Reopened for corrections":"Closed"}</h3>
      {!old&&<p>No archived snapshot exists for this month. Changes are still locked.</p>}
      {data.changed&&<p role="alert">The bank activity or closing balance changed after close. Review the difference and check the source before reclosing.</p>}
      <div className="mm-comparison">
        <span>Bank activity</span><b>At close</b><b>Latest</b>
      </div>
      {rows.map(([k,label])=><div className="mm-comparison" key={k}>
        <span>{label}</span><span>{dollars(old?.[k])}</span><strong>{dollars(data.current[k])}</strong>
      </div>)}
      {old?.closing!=null&&data.current.closing!=null&&<p>Change in closing balance <b>{money(data.current.closing-old.closing)}</b></p>}
      <small>Latest figures use posted bank activity through {data.current.snapshotDate}. Opening and closing balances are reconstructed from current books. Check them against the statements.</small>
      {(data.current.partial||data.current.closing===null)&&<p role="alert">Complete bank data is unavailable. Totals may be partial. No missing balance was assumed.</p>}
      <Activity data={data} key={data.revision}/>
      {old&&<details>
        <summary>Snapshot and reserve details</summary>
        <p>Saved plan {old.version==="0"?"(starting assumptions)":old.version} · Latest plan {data.current.version} · {old.count} posted movements at close, {data.current.count} now.</p>
        <p>On the capture date, {old.snapshotDate}, cash in reserve accounts was {money(old.funded)}. Customer holds were {money(old.hold)}, the operating target was {money(old.target)} and the tax provision was {money(old.tax)}.</p>
      </details>}
      {data.administrator?<div className="mm-history-item">
        {data.open&&<p>{data.mine?"Correct the forecast in Plans and save to P5. Refresh here to compare before reclosing.":"Another administrator reopened this month. Only that administrator can edit it."}</p>}
        <label>Reason to {data.open?"close again":"reopen"} {selected}
          <input disabled={busy} minLength={4} maxLength={240} autoComplete="off" placeholder="Describe the correction"
            value={reason} onChange={e=>setReason(e.target.value)}/>
        </label>
        <button type="button" disabled={busy||reason.trim().length<4} onClick={()=>void check(selected,true)}>
          {data.open?"Close month again":"Reopen month"}
        </button>
        <small>Enter at least four characters. The reason is stored in Finance history. Posted records stay read-only.</small>
      </div>:<p>Only a Finance administrator can reopen a month.</p>}
      {!!data.log.length&&<details><summary>Correction history</summary>
        {data.log.map((item,i)=><div className="mm-history-item" key={i}>
          <b>{item.action==="month_closed"?"Closed":"Reopened"} · {item.at} Boise</b>
          <small>{item.actor?"Staff "+item.actor:"Automatic"} · Plan {item.version} · Close {dollars(item.closing)}</small>
          <p>{item.reason}</p>
        </div>)}
      </details>}
    </>}
  </details>;
}
