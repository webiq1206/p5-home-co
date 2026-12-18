"use client";

import { useState } from "react";
import "./lead-search.css";

type Entry = {
  id: string; name: string; brand: string; status: string; received: string;
  email?: string; phone?: string; project?: string; city?: string;
  history: null | {
    do_not_contact?: boolean; dnc_reason?: string; preferred_contact_method?: string;
    secondary_phone?: string; property_address?: string; state?: string; zip?: string;
    timeline?: string; desired_start_range?: string; budget_range?: string; budget_max?: string;
    close_outcome?: string; internal_tags?: string[]; project_types?: string[];
    project_scope?: string; project_goals?: string; final_notes?: string; internal_notes?: string;
    notes?: {id: string; created: string; content: string; comments?: string[]}[];
    tasks?: {id: string; title: string; description?: string; due?: string; completed: boolean; comments?: string[]}[];
  };
};

const date = (iso: string) => new Date(iso.slice(0,10) + "T12:00Z").toLocaleDateString("en-US", {timeZone:"UTC", month:"short", day:"numeric", year:"numeric"});
function History({entry}: {entry: Entry}) {
  const h = entry.history!;
  const fields = [
    ["Contact", [entry.phone, h.secondary_phone, entry.email, h.preferred_contact_method].filter(Boolean).join(" · ")],
    ["Location", [h.property_address, entry.city, h.state, h.zip].filter(Boolean).join(", ")],
    ["Project", h.project_types?.join(", ")], ["Scope", h.project_scope],
    ["Goals", h.project_goals], ["Budget", [h.budget_range, h.budget_max].filter(Boolean).join(" · ")],
    ["Timing", h.desired_start_range || h.timeline], ["Customer notes", h.final_notes],
    ["Team notes", h.internal_notes], ["Outcome", h.close_outcome], ["Tags", h.internal_tags?.join(", ")],
  ];
  return <div className="inquiry-record">
    {h.do_not_contact && <strong className="admin-notice admin-notice-error">Do not contact. {h.dnc_reason}</strong>}
    {fields.map(([title, value]) => value ? <div key={title}><b>{title}</b>{value}</div> : null)}
    {h.notes?.map(n => <div key={n.id}><b>Note · {date(n.created)}</b>{[n.content,...(n.comments || [])].join("\n")}</div>)}
    {h.tasks?.map(t => <div key={t.id}><b>{t.completed ? "Completed task" : "Open task at time of transfer"}{t.due && " · " + date(t.due)}</b>
      {[t.title,t.description,...(t.comments || [])].filter(Boolean).join("\n")}</div>)}
  </div>;
}

function revealControls(element: HTMLElement) {
  if ((window.visualViewport?.height ?? innerHeight) > 600) return;
  element.closest(".inquiry-search")?.querySelector(".inquiry-controls")?.scrollIntoView({block:"start",behavior:"instant"});
}

export default function LeadSearch() {
  const [rows,setRows] = useState<Entry[] | null>(null);
  const [error,setError] = useState(false);
  const [term,setTerm] = useState("");
  const [archive,setArchive] = useState(false);
  const [count,setCount] = useState(8);
  const [loading,setLoading] = useState(false);
  async function load() {
    if (loading) return;
    setError(false); setLoading(true);
    try {
      const res = await fetch("/api/admin/lead-history", {cache:"no-store"});
      if (!res.ok) throw new Error();
      const result = await res.json();
      if (!Array.isArray(result)) throw new Error();
      setRows(result);
    } catch { setError(true); }
    finally { setLoading(false); }
  }
  const words = term.toLowerCase().trim().split(/\s+/);
  const digits = term.replace(/\D/g, "");
  const matches = (rows || []).filter(r => {
    if (archive && !r.history) return false;
    const haystack = [r.name,r.brand,r.project,r.status,r.city,r.phone,r.email,r.history?.property_address,
      r.history?.project_types?.join(" "),r.history?.secondary_phone].join(" ").toLowerCase();
    return words.every(w => haystack.includes(w)) || (digits.length >= 3 && !/[a-z]/i.test(term)
      && [r.phone,r.history?.secondary_phone].some(p => p?.replace(/\D/g,"").includes(digits)));
  });
  return <details data-keep="" className="inquiry-search" onToggle={e => {
    if (!e.currentTarget.open) return;
    revealControls(e.currentTarget);
    if (!rows) void load();
  }}>
    <summary>Find a lead</summary>
    <div className="inquiry-controls">
      <label>Search all companies
        <input type="search" onFocus={e => revealControls(e.currentTarget)} value={term} onChange={e => {setTerm(e.target.value); setCount(8);}}
          placeholder="Name, phone, email or project" autoComplete="off" />
      </label>
      <label><input type="checkbox" checked={archive} onChange={e => {setArchive(e.target.checked);setCount(8);}} /> History only</label>
    </div>
    {loading && <p role="status">Loading inquiries…</p>}
    {error && <div role="alert">Couldn’t load inquiries. <button type="button" className="lead-action" onClick={load}>Try again</button></div>}
    {rows && <p role="status">{matches.length} {matches.length === 1 ? "record" : "records"} · History is read-only.</p>}
    {matches.slice(0,count).map(r => {
      const label = <><strong>{r.name || r.email || r.phone || "Unnamed inquiry"}</strong>
        <span>{r.brand} · {date(r.received)}</span>
        <span>{[r.history ? "History" : "",r.project?.replaceAll("_"," "),r.city,r.status?.replaceAll("_"," ")].filter(Boolean).join(" · ")}</span></>;
      return r.history
        ? <details className="history-row" key={"saved"+r.id}><summary>{label}</summary><History entry={r}/></details>
        : <a key={r.id} href={`/admin/lead/${r.id}`}>{label}</a>;
    })}
    {matches.length > count && <button type="button" className="lead-action" onClick={() => setCount(count+8)}>Show more</button>}
  </details>;
}
