"use client";

import { useEffect, useRef, useState } from "react";
import { trackerView, type GroupView } from "./group-view.ts";

const clock = (date: string) => new Date(date).toLocaleString("en-US", {
  timeZone:"America/Boise", month:"short",day:"numeric",hour:"numeric",minute:"2-digit",
});
const count = (raw: string) => /^\d+$/.test(raw) ? Number(raw).toLocaleString("en-US") : raw || "Unknown";

function ActivityRow({row,today}:{row: GroupView["activity"][number];today:string}) {
  const due = row.deadline && row.deadline<=today;
  const status = row.draft ? "Needs your approval" : row.status==="Pending" ? "In moderation" : row.status;
  return <details className="growth-row">
    <summary>
      <span><small>{row.type} · {row.date} · {status}</small>{row.name}
        {row.lead && row.lead!=="None" && <small>{row.lead} lead</small>}
      </span>
      {row.due && <span className={due?"fg-due":""}>{due?"Due ":"Follow up "}{row.due}</span>}
    </summary>
    {row.context && <p>{row.context}</p>}
    {row.copy && <blockquote>{row.copy}</blockquote>}
    {row.draft && <p>Review this exact wording and destination in your private approval request. This screen cannot publish.</p>}
    {row.next && <p><strong>Next action</strong> · {row.next}</p>}
    <p>{[row.owner,row.replies!=="" && "Replies "+count(row.replies),row.reactions!=="" && "Reactions "+count(row.reactions)].filter(Boolean).join(" · ")}</p>
    <div className="fg-links">
      {row.url && <a href={row.url} target="_blank" rel="noopener noreferrer">Open conversation</a>}
      {row.crm && <a href={row.crm} target="_blank" rel="noopener noreferrer">Open HubSpot record</a>}
      {row.lead==="Qualified" && !row.crm && <strong>CRM link unverified</strong>}
    </div>
  </details>;
}

function Directory({data}:{data:GroupView}) {
  const [query,setQuery]=useState("");
  const [status,setStatus]=useState("All");
  const needle=query.trim().toLowerCase();
  const groups=data.groups.filter(g=>(status==="All" || g.status===status ||
      (status==="Participation" && g.restricted) || (status==="Profile" && g.access==="Profile only")) &&
      [g.name,g.plan,g.rules,g.limits].some(field=>field.toLowerCase().includes(needle)));
  return <section className="app-card">
    <h2>Group directory</h2>
    <div className="fg-filters">
      <label>Search names and rules
        <input type="search" value={query} onChange={e=>setQuery(e.target.value)}/>
      </label>
      <label>Membership or access
        <select value={status} onChange={e=>setStatus(e.target.value)}>
          <option value="All">All groups</option>
          <option>Joined</option><option value="Pending">Membership pending</option>
          <option value="Participation">Participation pending</option><option>Hold</option>
          <option value="Profile">Personal profile required</option>
          <option>Identified</option><option>Declined</option>
        </select>
      </label>
    </div>
    <p role="status">{groups.length} of {data.groups.length} groups</p>
    {groups.map(g=><details className="growth-row" key={g.url || g.name}>
      <summary><span>{g.name}<small>{g.privacy} · {count(g.members)} members · {count(g.month)} posts last month</small></span>
        <span>{g.restricted?"Joined · participation pending":g.status}</span></summary>
      <p><strong>Page access</strong> · {g.access || "Unverified"}</p>
      <p>{g.plan}</p>
      <p><strong>Rules</strong> · {g.rules || "Check with the group before participating."}</p>
      <p><strong>Promotion</strong> · {g.limits || "Unverified"}</p>
      <p>Checked {g.checked || "date unknown"} · {count(g.posts)} posts on that day</p>
      <p>Last feed review · {g.reviewed || "Not recorded"}</p>
      {g.url && <div className="fg-links"><a href={g.url} target="_blank" rel="noopener noreferrer">View group</a></div>}
    </details>)}
  </section>;
}

function Records({data}:{data:GroupView}) {
  const [list,setList]=useState("follow");
  const drafts = data.activity.filter(row=>row.draft);
  const rows=list==="drafts"?drafts:list==="follow"?data.follow:data.activity;
  return <>
    <dl className="growth-stats">
      {[["Groups joined",data.joined],["Drafts to approve",data.drafts],["Possible leads",data.possible],["Qualified leads",data.qualified]]
        .map(([label,value])=><div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
    </dl>
    <div className="fg-grid">
      <section className="app-card">
        <h2>Conversations</h2>
        <p>{data.due} follow-ups due · {data.published} published</p>
        <div className="fg-switch" role="group" aria-label="Show conversations">
          {([["follow","Follow-ups"],["drafts","Your approval"],["all","All activity"]]).map(([id,label])=>
            <button key={id} type="button" aria-pressed={id===list} onClick={()=>setList(id)}>{label}</button>)}
        </div>
        {!rows.length && <p>{list==="drafts"?"No group drafts waiting for you.":list==="follow"?"No open follow-ups.":"No activity recorded."}</p>}
        {rows.map(row=><ActivityRow key={row.index+":"+row.name+":"+row.date+":"+row.type} row={row} today={data.today}/>)}
        <div className="fg-links"><a href="/admin/lead-manager">Open Lead Manager</a></div>
      </section>
      <section className="app-card">
        <h2>Access &amp; reviews</h2>
        <p><strong>{data.groups.length} tracked</strong> · {data.waiting} membership pending</p>
        <p>{data.restricted} joined groups still require permission to participate.</p>
        <p>Latest feed review · {data.lastReview || "Not recorded"}</p>
        {data.reviewedToday>0 && <p>{data.reviewedToday} of {data.joined} joined groups checked today.</p>}
        {(!data.lastReview || data.lastReview<data.today) && <p className="fg-due">No feed review recorded today.</p>}
        <p>Facebook checks run around 8 am and 4 pm Boise time. The tracker refreshes every minute while open.</p>
      </section>
    </div>
    <Directory data={data}/>
  </>;
}

export default function GroupTracker() {
  const [data,setData]=useState<GroupView|null>(null);
  const [warning,setWarning]=useState("");
  const [busy,setBusy]=useState(true);
  const refresh=useRef<()=>void>(()=>{});

  useEffect(()=>{
    let active=true;
    let request:AbortController|null=null;
    async function load() {
      if(!active || request || document.hidden)return;
      const current=new AbortController();
      request=current;
      const timeout=window.setTimeout(()=>current.abort(),45000);
      setBusy(true);
      try {
        const result=await fetch("/api/admin/growth/groups",{cache:"no-store",credentials:"same-origin",redirect:"error",signal:current.signal});
        if(!active)return;
        if(result.status===401 || result.status===403) {
          setData(null);
          setWarning("Access unavailable. Sign in with your authorized P5 account.");
          return;
        }
        if(!result.ok)throw Error("Unavailable");
        const view=trackerView(await result.json());
        if(active){setData(view);setWarning("");}
      } catch {
        if(active){
          setData(null);
          setWarning("Group tracking is unavailable. Check the private P5 Drive connection and try again.");
        }
      } finally {
        window.clearTimeout(timeout);
        request=null;
        if(active)setBusy(false);
      }
    }
    refresh.current=load;
    void load();
    const interval=window.setInterval(load,60000);
    document.addEventListener("visibilitychange",load);
    window.addEventListener("online",load);
    window.addEventListener("pageshow",load);
    return ()=>{
      active=false;
      request?.abort();
      window.clearInterval(interval);
      document.removeEventListener("visibilitychange",load);
      window.removeEventListener("online",load);
      window.removeEventListener("pageshow",load);
    };
  },[]);

  return <section className="fg" aria-labelledby="fg-title">
    <div className="fg-head">
      <div><h2 id="fg-title">Facebook groups</h2>
        <small>All posts and replies need your approval. Nothing publishes here.</small>
      </div>
      <button type="button" className="app-btn app-btn-quiet" disabled={busy} onClick={()=>refresh.current()}>{busy?"Refreshing…":"Refresh"}</button>
    </div>
    {warning && <p className="admin-notice" role="alert">{warning}</p>}
    {data && <>
      <div className="fg-time">
        <small>Refreshed {clock(data.readAt)} Boise time</small>
        {data.modifiedAt && <small>Last edit {clock(data.modifiedAt)}</small>}
      </div>
      <Records data={data}/>
    </>}
  </section>;
}
