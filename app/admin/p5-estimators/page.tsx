"use client";
import P5IntakeQueue from '@/components/P5IntakeQueue';
import P5EstimateDetails from '@/components/P5EstimateDetails';
import estimateStyles from '@/components/P5Estimator.module.css';
import {useEffect,useState} from "react";
import {P5OverheadReview} from "@/components/P5OverheadReview";
import {P5LinePricing} from "@/components/P5LinePricing";
import {P5PriceReferences} from "@/components/P5PriceReferences";
import ProjectServiceEditor from "@/components/ProjectServiceEditor";
import ProjectServiceDefaultsEditor from "@/components/ProjectServiceDefaultsEditor";
import {projectServiceDefaults,PROJECT_SERVICE_ROLES} from "@/lib/p5/projectServices";
import {projectServiceCode,documentProjectServiceBasis,validateProjectServices,type ProjectServiceBasis} from "@/lib/p5/projectServices";
type Tab="costs"|"hours"|"requests"|"estimates"|"more";
const TABS:[Tab,string][]=[["costs","Costs"],["hours","Hours"],["requests","Requests"],["estimates","Estimates"],["more","More"]];
const STATUS_WORDS:Record<string,string>={draft:"Draft",submitted:"Sent in",reviewed:"Reviewed",published:"Published","needs-review":"Needs review",sent:"Sent",pending:"Waiting",failed:"Failed",processing:"Sending"};
const words=(value:unknown)=>STATUS_WORDS[String(value)]??String(value??"").replaceAll("-"," ").replace(/^./,c=>c.toUpperCase());
const tone=(value:unknown)=>/fail|needs-review|block/.test(String(value))?"app-badge-bad":/sent|published|confirmed/.test(String(value))?"app-badge-good":"app-badge-wait";
/**
 * Estimator setup, as a phone app: five tabs, one job each, and a saved
 * estimate opens as its own screen with a way back. Every action and field of
 * the long page it replaces is still here; nothing posts anything new.
 */
export default function EstimatorAdministration(){
  const [data,setData]=useState<any>(null);const [selected,setSelected]=useState<any>(null);const [config,setConfig]=useState("");const [error,setError]=useState("");const [busy,setBusy]=useState(false);
  const [costInput,setCostInput]=useState("");const [reviewNotes,setReviewNotes]=useState("");const [review,setReview]=useState<any>(null);const [confirmed,setConfirmed]=useState(false);
  const [exception,setException]=useState("strategic-value");const [reason,setReason]=useState("");const [evidence,setEvidence]=useState("");const [providerId,setProviderId]=useState("");const [status,setStatus]=useState("");
  const [tab,setTab]=useState<Tab>("costs");const [saved,setSaved]=useState("");
  async function load(){const response=await fetch("/api/admin/p5-estimators");const body=await response.json();if(!response.ok)throw new Error(body.error);setData(body);setConfig(JSON.stringify(body.configuration,null,2));}
  useEffect(()=>{load().then(()=>{
    const params=new URLSearchParams(window.location.search);const requestedDraft=params.get("id");const requestedRevision=params.get("revision");
    if(requestedDraft)return inspect(requestedDraft,requestedRevision===null?undefined:requestedRevision);
  }).catch(e=>setError(e.message));},[]);
  async function persistConfiguration(){const parsed=JSON.parse(config);const configuration={...parsed,projectServiceDefaults:projectServiceDefaults(parsed.projectServiceDefaults)};const response=await fetch("/api/admin/p5-estimators",{method:"PUT",headers:{"Content-Type":"application/json"},body:JSON.stringify({version:data.version,configuration})});const body=await response.json();if(!response.ok)throw new Error(body.error);await load();}
  async function persistServiceDefaults(){
    const parsed=JSON.parse(config);
    const response=await fetch("/api/admin/p5-estimators",{method:"PUT",headers:{"Content-Type":"application/json"},
      body:JSON.stringify({version:data.version,projectServiceDefaults:projectServiceDefaults(parsed.projectServiceDefaults)})});
    const body=await response.json();if(!response.ok)throw new Error(body.error);
    const readback=projectServiceDefaults(body.projectServiceDefaults);
    setData((current:any)=>({...current,version:body.version,configuration:{...current.configuration,projectServiceDefaults:readback}}));
    setConfig(current=>JSON.stringify({...JSON.parse(current),projectServiceDefaults:readback},null,2));
  }
  async function save(){setBusy(true);setError("");setSaved("");try{await persistConfiguration();setSaved("Saved. New estimates use these figures.");}catch(e){setError(e instanceof Error?e.message:"Save failed");}finally{setBusy(false);}}
  async function inspect(id:string,revision?:string|number){if(!/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(id))throw new Error("Invalid estimate reference.");const revisionValue=revision===undefined?undefined:String(revision);if(revisionValue!==undefined&&!/^[1-9]\d*$/.test(revisionValue))throw new Error("Invalid estimate revision.");
    const query=`id=${encodeURIComponent(id)}${revisionValue===undefined?"":`&revision=${encodeURIComponent(revisionValue)}`}`;const response=await fetch(`/api/admin/p5-estimators?${query}`);const body=await response.json();if(!response.ok)throw new Error(body.error);setSelected(body);setTab("estimates");window.scrollTo(0,0);setReview(null);setConfirmed(false);setStatus("");
    const e=body.estimate.internal_estimate;const prior=body.reviews?.find((r:any)=>r.source_revision===body.estimate.revision);const service=body.estimate.payload.answers.service;
    const input=prior?.input||e?.manualReview?.input||{service,revision:"assigned-by-server",scopeSummary:e?.scope?.text||body.estimate.payload.text||"",lines:e?.lines||[],coverage:e?.coverage||["materials","field-labor","owner-production","subcontractors","permits-inspections","engineering-design","equipment-rentals","disposal","travel-mobilization","protection-cleanup","project-supervision","closeout","other-direct"].map(category=>({category,status:"missing",reason:""})),risks:e?.riskFactors||[],assumptions:e?.assumptions||[],exclusions:e?.exclusions||[],missingInformation:e?.missingInformation||[],allowances:e?.allowances||[],uncertainty:"high",urgency:body.estimate.payload.answers.urgency||"standard",locationProvided:Boolean(body.estimate.payload.answers.location||body.estimate.payload.answers.address),manualAdjustments:[]};
    setCostInput(JSON.stringify(input,null,2));setReviewNotes(prior?.notes||"");setReason("");setEvidence("");setProviderId("");
  }
  async function action(body:any){setBusy(true);setError("");setStatus("");try{const response=await fetch("/api/admin/p5-estimators",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)});const result=await response.json();if(!response.ok)throw new Error(result.error||"The action could not be completed.");return result;}catch(e){setError(e instanceof Error?e.message:"Review failed");return null;}finally{setBusy(false);}}
  async function reviewCosts(){try{const result=await action({action:"save-review",id:selected.estimate.id,expectedRevision:selected.estimate.revision,input:JSON.parse(costInput),notes:reviewNotes});if(result){setReview(result);setConfirmed(false);setStatus("Saved this cost review. Changed scope, costs or financial policy require a new review and approvals.");}}catch(e){setError(e instanceof Error?e.message:"Invalid cost data");}}
  async function publish(){const result=await action({action:"publish-review",reviewId:review?.reviewId,confirmed});if(result){await inspect(selected.estimate.id);await load();setStatus(`Published revision ${result.revision}. ${result.crmNeedsReview?"Update the existing CRM record and reconcile it below.":"Deliveries are queued; check their status below."}`);}}
  let serviceInput:any=null;let serviceBasis:ProjectServiceBasis|null=null;
  try{serviceInput=JSON.parse(costInput);if(serviceInput?.projectServices)validateProjectServices(serviceInput.projectServices);
    serviceBasis=documentProjectServiceBasis(serviceInput?.lines??[]);
  }catch{/* The JSON editor displays its own save validation; invalid costs must not crash the editor. */}
  let defaults=projectServiceDefaults();let configurationReadable=true;
  try{const parsed=JSON.parse(config);if(parsed.projectServiceDefaults&&PROJECT_SERVICE_ROLES.every(r=>parsed.projectServiceDefaults[r.code]&&typeof parsed.projectServiceDefaults[r.code]==="object"))defaults=parsed.projectServiceDefaults;}
  catch{configurationReadable=false;}
  const open=(id:string)=>inspect(id).catch(e=>setError(e.message));
  const waiting=(data?.delivery as {status:string;count:number}[]|undefined)?.filter(d=>/needs-review|failed/.test(d.status)).reduce((n,d)=>n+Number(d.count),0)??0;
  return <main><div className="app-stack app-screen" data-keep>
    {selected?<button type="button" className="app-back" onClick={()=>{setSelected(null);setReview(null);setStatus("");}}>Estimates</button>:<>
      <h1 className="app-title">Estimator setup</h1>
      <div className="app-tabs" role="tablist" aria-label="Estimator setup">{TABS.map(([id,label])=><button key={id} type="button" role="tab" id={`p5-tab-${id}`} aria-selected={tab===id} aria-controls="p5-tab-panel" className="app-tab" onClick={()=>{setTab(id);setError("");setSaved("");}}>{label}{id==="requests"&&data?.reviewRequests?.length?<span className="app-tab-count">{data.reviewRequests.length}</span>:null}{id==="more"&&waiting?<span className="app-tab-count">{waiting}</span>:null}</button>)}</div>
    </>}
    {error&&<p role="alert" className="app-banner app-banner-bad">{error}</p>}
    {saved&&!selected&&<p role="status" className="app-banner app-banner-good">{saved}</p>}
    {!data&&!error&&<p className="app-card app-muted" role="status">Loading</p>}
    {data&&!selected&&<div className="app-stack" role="tabpanel" id="p5-tab-panel" aria-labelledby={`p5-tab-${tab}`}>
      {tab==="costs"&&<P5OverheadReview configuration={config} onChange={setConfig} onSave={save} busy={busy} rate={data.allocation.total} warnings={data.allocation.warnings}/>}
      {tab==="hours"&&(configurationReadable?<ProjectServiceDefaultsEditor value={defaults} busy={busy}
        onChange={value=>setConfig(JSON.stringify({...JSON.parse(config),projectServiceDefaults:value},null,2))}
        onSave={async()=>{setBusy(true);setError("");try{await persistServiceDefaults();}catch(e){setError(e instanceof Error?e.message:"Save failed");throw e;}finally{setBusy(false);}}}/>:
        <p role="alert" className="app-banner app-banner-bad">The saved settings cannot be read. Open More, then Advanced settings, and correct them.</p>)}
      {tab==="requests"&&<>
        <section className="app-card"><h2>Asked for a review</h2>
          {data.reviewRequests?.length?<ul className="app-list">{data.reviewRequests.map((r:any)=><li key={`${r.draft_id}:${r.revision}`}>
            <div className="app-row"><b>{r.contact.name}</b><span className={`app-badge ${r.status==="sent"?"app-badge-good":"app-badge-bad"}`}>{r.status==="sent"?"Team told":"Team not told"}</span></div>
            <small>{[r.contact.email,r.contact.phone].filter(Boolean).join(" · ")}</small>
            <small>{new Date(r.created_at).toLocaleString()} · Revision {r.revision}</small>
            <details className="app-details"><summary>What they sent</summary><div className="app-details-body"><p className="app-pre">{r.scope.text}</p><dl className="app-facts">{Object.entries(r.scope.answers||{}).map(([key,value])=><div key={key}><dt>{key}</dt><dd>{String(value)}</dd></div>)}</dl>{r.scope.uploads?.length?<ul className="app-links">{r.scope.uploads.map((f:any)=><li key={f.id}><a href={`/api/admin/p5-estimators/upload?id=${encodeURIComponent(f.id)}`}>{f.name}</a></li>)}</ul>:null}</div></details>
            <div className="app-btns"><button type="button" className="app-btn app-btn-quiet" onClick={()=>open(r.draft_id)}>Open this project</button></div>
          </li>)}</ul>:<p className="app-muted">Nobody is waiting.</p>}
        </section>
        <div className="app-card app-plain"><P5IntakeQueue/></div>
      </>}
      {tab==="estimates"&&<section className="app-card"><h2>Saved estimates</h2>
        {data.drafts.length?<ul className="app-nav-list">{data.drafts.map((d:any)=><li key={d.id}><button type="button" className="app-nav-row" onClick={()=>open(d.id)}>
          <span><b>{d.contact?.name||"No name yet"}</b><small>{[d.service?words(d.service):"No service chosen",d.contact?.email].filter(Boolean).join(" · ")}</small></span>
          <span className={`app-badge ${tone(d.status)}`}>{words(d.status)}</span></button></li>)}</ul>:<p className="app-muted">Nothing saved yet.</p>}
      </section>}
      {tab==="more"&&<>
        <section className="app-card"><h2>Emails and CRM updates</h2>
          {data.delivery.length?<div className="app-counts">{data.delivery.map((d:any)=><div key={d.status} className="app-count"><b>{d.count}</b><span>{words(d.status)}</span></div>)}</div>:<p className="app-muted">Nothing queued.</p>}
          <div className="app-btns"><button type="button" className="app-btn app-btn-quiet" onClick={async()=>{setBusy(true);try{const r=await fetch("/api/admin/p5-estimators",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({action:"process-delivery"})});if(!r.ok)throw new Error((await r.json()).error);await load();}catch(e){setError(String(e));}finally{setBusy(false);}}} disabled={busy}>Send what is due now</button></div>
        </section>
        <details className="app-details app-details-card"><summary>Past prices to compare</summary><div className="app-details-body app-plain"><P5PriceReferences review={review}/></div></details>
        <details className="app-details app-details-card"><summary>Advanced settings</summary><div className="app-details-body">
          <label className="app-label" htmlFor="p5-admin-config">Forecast, cost evidence, quantity rules and scope coverage, as saved</label>
          <textarea id="p5-admin-config" className="app-input app-code" value={config} onChange={e=>setConfig(e.target.value)} rows={18}/>
          <div className="app-btns"><button type="button" className="app-btn app-btn-quiet" onClick={save} disabled={busy}>Save advanced settings</button></div>
        </div></details>
        <a className="app-nav-row app-card" href="/admin/p5-estimators/project-review"><span><b>Project record checks</b><small>The qualification workspace</small></span></a>
      </>}
    </div>}
    {selected&&<section className="app-stack" aria-label="Estimate">
      <div className="app-card">
        <div className="app-row"><h1 className="app-title app-title-sm">{selected.estimate.payload?.contact?.name||"Estimate"}</h1><span className={`app-badge ${tone(selected.estimate.status)}`}>{words(selected.estimate.status)}</span></div>
        {selected.reference?.historical&&<p role="status" className="app-banner app-banner-info">This is saved revision {selected.reference.resolvedRevision}. It can be read, not changed.</p>}
        <div className="app-btns app-btns-two"><a className="app-btn app-btn-quiet" href={`/api/admin/p5-estimators?id=${encodeURIComponent(selected.estimate.id)}&revision=${selected.reference.resolvedRevision}&pdf=administrative`}>Team PDF</a>{selected.estimate.customer_estimate&&<a className="app-btn app-btn-quiet" href={`/api/admin/p5-estimators?id=${encodeURIComponent(selected.estimate.id)}&revision=${selected.reference.resolvedRevision}&pdf=customer`}>Customer PDF</a>}</div>
        {selected.uploads.length>0&&<details className="app-details"><summary>Files ({selected.uploads.length})</summary><ul className="app-links">{selected.uploads.map((f:any)=><li key={f.id}><a href={`/api/admin/p5-estimators/upload?id=${f.id}`}>{f.name}</a></li>)}</ul></details>}
      </div>
      {status&&<p role="status" className="app-banner app-banner-good">{status}</p>}
      {selected.estimate.customer_estimate&&<details className="app-details app-details-card"><summary>What the customer sees</summary><div className="app-details-body"><div className={estimateStyles.root}><P5EstimateDetails result={selected.estimate.customer_estimate}/></div></div></details>}
      {selected.estimate.payload.projectServices&&serviceInput&&serviceBasis&&<ProjectServiceEditor
        key={`${selected.estimate.id}:${selected.estimate.revision}`}
        plan={serviceInput.projectServices??selected.estimate.payload.projectServices}
        directCost={serviceBasis.outsideDirectCost}
        milestoneOutsideCosts={serviceBasis.milestoneOutsideCosts}
        taskCount={(serviceInput.lines??[]).filter((l:any)=>!projectServiceCode(l.id)).length}
        disabled={busy||selected.reference?.historical||selected.estimate.status==="submitted"}
        onSave={plan=>{setCostInput(JSON.stringify({...serviceInput,projectServices:plan},null,2));setReview(null);setConfirmed(false);setStatus("Hours updated below. Save and price the costs to keep them; nothing already published has changed.");}}/>}
      <fieldset disabled={busy||selected.reference?.historical} className="app-fieldset app-stack">
        <div className="app-card"><h2>Step 1 · Costs</h2>
          <p className="app-muted">List today&rsquo;s direct costs with quantities and where each figure comes from. Say why any cost category does not apply. Overhead, contingency and profit are added for you.</p>
          <label className="app-label" htmlFor="p5-review-costs">Itemized costs and assumptions</label><textarea id="p5-review-costs" rows={14} className="app-input app-code" value={costInput} onChange={e=>{setCostInput(e.target.value);setReview(null);setConfirmed(false);}}/>
          <label className="app-label" htmlFor="p5-review-notes">Notes on scope, files, risks and warnings</label><textarea id="p5-review-notes" rows={3} className="app-input" value={reviewNotes} onChange={e=>{setReviewNotes(e.target.value);setReview(null);setConfirmed(false);}}/>
          <details className="app-details"><summary>Builder and private bid pricing</summary><div className="app-details-body"><p>In reviewedJobTerms, record the job class, allocated costs, cost source and all five competitive checks with a reason. For stock cabinets, set builder.priorBookedProjects and builder.steady. Project three or steady status qualifies. For a single bundled repair visit set bundledVisit to true. Mark rush work with rush. For an eligible private bid, a signed-in owner may add ownerConcession with a netTarget such as 0.16. The server records the approving owner.</p></div></details>
          <div className="app-btns"><button type="button" className="app-btn app-btn-primary" onClick={reviewCosts}>Save and price these costs</button></div>
        </div>
        {review&&<div className="app-card"><h2>Step 2 · Check the price</h2>
          <p className="app-hero">{review.estimate.contractPrice.toLocaleString("en-US",{style:"currency",currency:"USD"})}</p>
          <p className="app-muted">Profit {(review.estimate.targetOperatingProfit*100).toFixed(2)}% · Divisor {review.estimate.divisor}</p>
          {review.estimate.warnings.length>0&&<ul className="app-list">{review.estimate.warnings.map((w:any,i:number)=><li key={i}><b>{w.severity==="block"?"Must fix":"Check"}</b>{w.message}</li>)}</ul>}
          <details className="app-details"><summary>Every line</summary><div className="app-details-body app-plain"><P5LinePricing estimate={review.estimate}/></div></details>
          {tab!=="more"&&<details className="app-details"><summary>Past prices to compare</summary><div className="app-details-body app-plain"><P5PriceReferences review={review}/></div></details>}
          {review.estimate.warnings.some((w:any)=>w.code==="owner-approval-required")&&<div className="app-group"><h3>Owner approval</h3><p className="app-muted">Nick and Jared each sign in and approve this saved revision. Any change clears both approvals.</p><label className="app-label" htmlFor="p5-exception">Why the exception</label><select id="p5-exception" className="app-input" value={exception} onChange={e=>setException(e.target.value)}>{["strategic-value","low-risk","repeatable-scope","supplier-pricing","pipeline-benefit"].map(v=><option key={v} value={v}>{v.replaceAll("-"," ")}</option>)}</select><label className="app-label" htmlFor="p5-owner-reason">The evidence, in writing</label><textarea id="p5-owner-reason" className="app-input" rows={3} value={reason} onChange={e=>setReason(e.target.value)}/><div className="app-btns"><button type="button" className="app-btn app-btn-quiet" onClick={async()=>{const result=await action({action:"approve-review",reviewId:review.reviewId,exception,reason});if(result)setReview(result);}}>Record my approval</button></div></div>}
        </div>}
        {review&&<div className="app-card"><h2>Step 3 · Send it</h2>
          <label className="app-check"><input type="checkbox" checked={confirmed} onChange={e=>setConfirmed(e.target.checked)}/><span>I checked the scope, files, costs, allowances, exclusions, quantities, risks and warnings. Send this preliminary result to the customer and the team.</span></label>
          <div className="app-btns"><button type="button" className="app-btn app-btn-primary" disabled={!review.estimate.publishable||!confirmed} onClick={publish}>Publish to the customer</button></div>
        </div>}
        {selected.deliveries.some((d:any)=>d.status==="needs-review")&&<div className="app-card"><h2>A send needs checking</h2><p className="app-muted">Look in the provider first. For a lead already in the CRM, update that record and confirm its id. Never make a second lead.</p><label className="app-label" htmlFor="p5-delivery-evidence">What you found</label><textarea id="p5-delivery-evidence" className="app-input" rows={3} value={evidence} onChange={e=>setEvidence(e.target.value)}/><label className="app-label" htmlFor="p5-provider-id">Message or CRM record id</label><input id="p5-provider-id" className="app-input" value={providerId} onChange={e=>setProviderId(e.target.value)}/>{selected.deliveries.filter((d:any)=>d.status==="needs-review").map((d:any)=><div key={d.id} className="app-group"><p><b>{d.destination}</b> {d.last_error}</p><div className="app-btns">{([['confirmed-sent','It arrived'],['confirmed-not-sent','It did not arrive, send it']] as const).map(([decision,label])=><button type="button" key={decision} className="app-btn app-btn-quiet" onClick={async()=>{const result=await action({action:"reconcile-delivery",deliveryId:d.id,decision,evidence,providerId});if(result){await inspect(selected.estimate.id);await load();setStatus("Recorded.");}}}>{label}</button>)}</div></div>)}</div>}
      </fieldset>
      <details className="app-details app-details-card"><summary>Full saved record</summary><div className="app-details-body"><pre className="app-pre app-code">{JSON.stringify(selected,null,2)}</pre></div></details>
    </section>}
  </div></main>;
}
