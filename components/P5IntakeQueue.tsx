'use client';
import {useEffect,useState} from 'react';
import type {IntakeSnapshot} from '../lib/p5/intakeContract';
import {intakeReference} from '../lib/p5/intakeContract';
import {INTAKE_SITES,INTAKE_RECIPIENTS,type IntakeSite,type IntakeRouting} from '../lib/p5/intakePolicy';
import {deliveryReason} from '../lib/p5/intakeDeliveryPolicy';
import {SCOPE_FIELDS} from '../lib/p5/scope';
type Summary=Pick<IntakeSnapshot,'draftId'|'projectId'|'reference'|'originSite'|'currentSite'|'revision'|'contact'|'savedAt'>&{routing:IntakeRouting;fileCount:number};
type Detail={snapshot:IntakeSnapshot;delivery:Record<string,{status?:string;recipient?:string;providerId?:string;reason?:string;attempts?:number;nextAttemptAt?:string}>};
async function read(url:string){const response=await fetch(url,{cache:'no-store'});const body=await response.json();if(!response.ok)throw new Error(body.error||'The saved project requests could not be loaded.');return body;}
export default function P5IntakeQueue(){
 const [requests,setRequests]=useState<Summary[]>([]),[selected,setSelected]=useState<Detail|null>(null),[error,setError]=useState(''),[busy,setBusy]=useState(true),[nextCursor,setNextCursor]=useState<string|null>(null);
 async function load(cursor:string|null=null){setBusy(true);setError('');try{const body=await read('/api/admin/p5-intake'+(cursor?'?cursor='+encodeURIComponent(cursor):''));setRequests(previous=>cursor?[...previous,...body.requests.filter((r:Summary)=>!previous.some(saved=>saved.draftId===r.draftId))]:body.requests);setNextCursor(body.nextCursor);}catch(e){setError(e instanceof Error?e.message:'Requests could not be loaded.');}finally{setBusy(false);}}
 async function inspect(draftId:string,revision:number){setBusy(true);setError('');try{setSelected(await read(`/api/admin/p5-intake?draftId=${encodeURIComponent(draftId)}&revision=${revision}`));}catch(e){setError(e instanceof Error?e.message:'The saved project could not be loaded.');}finally{setBusy(false);}}
 useEffect(()=>{let active=true;void read('/api/admin/p5-intake').then(body=>{if(active){setRequests(body.requests);setNextCursor(body.nextCursor);}}).catch(e=>{if(active)setError(e instanceof Error?e.message:'Requests could not be loaded.');}).finally(()=>{if(active)setBusy(false);});return()=>{active=false;};},[]);
 const saved=selected?.snapshot;
 const name=(site:IntakeSite)=>INTAKE_SITES[site].name;
 const when=(value:string)=>new Date(value).toLocaleString('en-US',{month:'short',day:'numeric',year:'numeric',hour:'numeric',minute:'2-digit'});
 return <section aria-labelledby="p5-intake-queue-heading" style={{overflowWrap:'anywhere'}}>
  {saved&&<button type="button" className="app-back" onClick={()=>setSelected(null)}>All project requests</button>}
  <h2 id="p5-intake-queue-heading">{saved?'Project request':'Project requests'}</h2>
  {!saved&&<p className="app-muted">Tap a request to read what the customer sent.</p>}
  {error&&<p role="alert" className="app-banner app-banner-bad">{error}</p>}
  {!saved&&!requests.length&&!busy&&!error&&<p className="app-muted">No project requests yet.</p>}
  {!saved&&requests.length>0&&<ul className="app-nav-list">{requests.map(r=><li key={r.projectId}><button type="button" className="app-nav-row" disabled={busy} onClick={()=>void inspect(r.draftId,r.revision)}>
    <span><b>{r.contact.name}</b><small>{r.routing.teamName} · {when(r.savedAt)}</small><small>{intakeReference(r.projectId,r.reference)} · {r.fileCount===1?'1 file':`${r.fileCount} files`} · Revision {r.revision}</small></span>
    <span aria-hidden="true" className="app-muted">Open</span></button></li>)}</ul>}
  {!saved&&<div className="app-btns">
   {nextCursor&&<button type="button" className="app-btn app-btn-quiet" disabled={busy} onClick={()=>void load(nextCursor)}>Show older requests</button>}
   <button type="button" className="app-btn app-btn-quiet" disabled={busy} onClick={()=>void load()}>{busy?'Checking':'Check for new requests'}</button>
  </div>}
  {saved&&<article aria-label="Submitted project details" style={{display:'grid',gap:12}}>
   <div className="app-card">
    <h2>{intakeReference(saved.projectId,saved.reference)} · Revision {saved.revision}</h2>
    <p className="app-big">{saved.contact.name}</p>
    <p className="app-muted">{saved.routing.teamName} · Preferred contact: {saved.contact.preferredContact}</p>
    <div className="app-btns">
     {saved.contact.phone&&<a className="app-btn" href={`tel:${saved.contact.phone}`}>Call {saved.contact.phone}</a>}
     {saved.contact.email&&<a className="app-btn app-btn-quiet" href={`mailto:${saved.contact.email}`}>Email</a>}
    </div>
    {!saved.contact.phone&&!saved.contact.email&&<p className="app-muted">No phone or email was provided.</p>}
   </div>
   <div className="app-card">
    <h2>What they asked for</h2>
    <p style={{whiteSpace:'pre-wrap'}}>{saved.scope.text}</p>
    <ul className="app-list">{([['Desired outcome',saved.details.desiredOutcome],['Project context',saved.details.workContext],['Budget',saved.details.budget],...Object.entries(saved.scope.answers).map(([field,value])=>[SCOPE_FIELDS[field as keyof typeof SCOPE_FIELDS]?.label||field,value])] as Array<[string,string|undefined]>).filter(([,value])=>value).map(([label,value])=><li key={label}><b>{label}</b><span style={{whiteSpace:'pre-wrap'}}>{value}</span></li>)}</ul>
   </div>
   <div className="app-card">
    <h2>Details to resolve</h2>
    {saved.unresolved.length?<ul className="app-list">{saved.unresolved.map((note,i)=><li key={i}>{note}</li>)}</ul>:<p className="app-muted">Nothing was left open at submission. Read the full scope before preparing an estimate.</p>}
   </div>
   <div className="app-card">
    <h2>Files they sent</h2>
    {saved.scope.uploads.length?<ul className="app-list">{saved.scope.uploads.map(f=><li key={f.id}><a href={`/api/admin/p5-intake/file?draftId=${encodeURIComponent(saved.draftId)}&revision=${saved.revision}&fileId=${encodeURIComponent(f.id)}`}><b>{f.name}</b></a><small>{f.size>=1048576?`${(f.size/1048576).toFixed(1)} MB`:`${Math.max(1,Math.round(f.size/1024))} KB`}</small></li>)}</ul>:<p className="app-muted">No files were sent with this request.</p>}
    <p className="app-muted">A download needs an administrator sign-in and checks the saved file for this revision.</p>
   </div>
   <div className="app-card">
    <h2>Where it went</h2>
    <ul className="app-list">{(['customer','team','crm'] as const).map(channel=>{const d=selected?.delivery[channel];const status=d?.status||'unconfirmed';
     return <li key={channel}><b>{channel==='customer'?'Customer confirmation':channel==='team'?'Team email':'P5 lead and HubSpot'}</b>
      <span className={`app-badge ${/sent|delivered|accepted|complete/i.test(status)?'app-badge-good':/fail|error|review/i.test(status)?'app-badge-bad':'app-badge-wait'}`}>{status}</span>
      {d?.reason&&<small>{deliveryReason(d.reason)}</small>}
      <small>Attempts: {d?.attempts||0}{d?.nextAttemptAt?` · Eligible after: ${new Date(d.nextAttemptAt).toLocaleString()}`:''}</small></li>;})}</ul>
    <p className="app-muted">Origin: {name(saved.originSite)}. Receiving site: {name(saved.currentSite)}. Team recipient: {INTAKE_RECIPIENTS[saved.currentSite]}. Supporting work: {saved.routing.supportingServices.join(', ')||'none selected'}.</p>
   </div>
   <details className="app-details"><summary>The whole conversation</summary><ul className="app-list">{saved.details.transcript.map((m,i)=><li key={`${m.id}:${i}`}><b>{m.role==='user'?'Customer':'Project assistant'}</b>{m.caption&&<small>{m.caption}</small>}{m.label&&<small><strong>{m.label}</strong></small>}<span style={{whiteSpace:'pre-wrap'}}>{m.text}</span>{m.files?.length?<small>{m.files.join(', ')}</small>:null}</li>)}</ul></details>
   <details className="app-details"><summary>What was read from the files</summary><pre style={{whiteSpace:'pre-wrap',overflowWrap:'anywhere',fontSize:12,margin:0,padding:'0 12px 12px'}}>{JSON.stringify(saved.scope.extraction,null,2)}</pre></details>
  </article>}
 </section>;
}
