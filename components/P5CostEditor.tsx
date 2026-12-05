"use client";
/* eslint-disable @typescript-eslint/no-explicit-any -- the cost record is free-form saved JSON, carried through field for field */
/**
 * The costs of one estimate, line by line (owner, 4 December 2026: the raw
 * text box is replaced by a real editor). It reads and writes the same record
 * the text box did, field for field, so the server sees nothing new: a line's
 * unknown fields are carried through untouched, and "Edit as text" still shows
 * the whole record for the few things with no field here (builder and private
 * bid terms).
 */
import {useState} from "react";
import {ESTIMATOR_BRAND as brand} from "@/lib/p5/brand";

// Kept equal to COST_CATEGORIES and RISK_FACTORS in lib/p5/pricing.ts by tests/p5-cost-editor.test.ts.
export const CATEGORY_WORDS:[string,string][]=[["materials","Materials"],["field-labor","Field labor"],["owner-production","An owner working on the job"],["subcontractors","Subcontractors"],["permits-inspections","Permits and inspections"],["engineering-design","Engineering and design"],["equipment-rentals","Equipment and rentals"],["disposal","Disposal"],["travel-mobilization","Travel and setup"],["protection-cleanup","Protection and cleanup"],["project-supervision","Project supervision"],["closeout","Closeout"],["other-direct","Other direct costs"]];
export const RISK_WORDS:[string,string][]=[["incomplete-plans","Plans are incomplete"],["hidden-conditions","Hidden conditions"],["occupied-home","People living in the home"],["limited-access","Limited access"],["unknown-utilities","Utilities not located"],["soil-slope","Soil or slope"],["long-lead-times","Long lead times"],["material-escalation","Material prices rising"],["jurisdiction-uncertain","Permit office not certain"],["difficult-sequencing","Difficult sequencing"],["compressed-schedule","Compressed schedule"],["incomplete-sub-quotes","Subcontractor quotes incomplete"]];
export const BASIS_WORDS:[string,string][]=[["written-quote","A written quote"],["payroll","Payroll"],["market-replacement","Market replacement rate"],["approved-cost-book","The approved cost book"],["owner-estimating-schedule","Owner estimating schedule"],["sourced-market-average","A sourced market average"],["regional-planning-average","A regional planning average"],["owner-budget-allowance","Owner budget allowance"],["planning-assumption","A planning assumption, not confirmed"]];
const LANDED:[string,string][]=[["netPurchase","Net purchase"],["tax","Tax"],["freight","Freight"],["delivery","Delivery"],["waste","Waste"],["storage","Storage"],["handling","Handling"]];
const LABOR:[string,string][]=[["wage","Wage"],["payrollTaxes","Payroll taxes"],["workersComp","Workers comp"],["benefits","Benefits"],["paidNonproductiveTime","Paid time not on the job"],["directLaborExpenses","Direct labor expenses"]];
const TREATMENTS:[string,string][]=[["tax","Tax"],["freight","Freight"],["delivery","Delivery"],["installation","Installation"],["waste","Waste"]];
const money=(n:number)=>(Number.isFinite(n)?n:0).toLocaleString("en-US",{style:"currency",currency:"USD"});
const word=(pairs:[string,string][],key:unknown)=>pairs.find(p=>p[0]===key)?.[1]??String(key??"");
const day=(value:unknown)=>String(value??"").slice(0,10);
const sumOf=(parts:any,keys:[string,string][])=>keys.reduce((n,[k])=>n+(Number(parts?.[k])||0),0);
/** A line the "Our hours" card owns: shown, never edited here. */
const serviceLine=(id:unknown)=>/^(PB-)?01-31-0[345]$/.test(String(id).trim());

/** A number box that can be emptied while typing; an empty box is 0. */
function Num({label,value,onChange,step="any",disabled}:{label:string;value:number;onChange:(n:number)=>void;step?:string;disabled?:boolean}){
  const [text,setText]=useState(String(value??""));
  const [seen,setSeen]=useState(value);
  if(seen!==value){setSeen(value);if(Number(text||0)!==Number(value||0))setText(String(value??""));}
  return <label className="app-label">{label}<input className="app-input" type="number" inputMode="decimal" min="0" step={step} disabled={disabled} value={text}
    onChange={e=>{setText(e.target.value);const n=Number(e.target.value);onChange(Number.isFinite(n)?n:0);}}/></label>;
}
function Lines({label,value,onChange,hint}:{label:string;value:string[];onChange:(v:string[])=>void;hint?:string}){
  const [text,setText]=useState((value??[]).join("\n"));
  const joined=(value??[]).join("\n");const [seen,setSeen]=useState(joined);
  if(seen!==joined){setSeen(joined);if(text.split("\n").map(s=>s.trim()).filter(Boolean).join("\n")!==joined)setText(joined);}
  return <label className="app-label">{label}<textarea className="app-input" rows={Math.max(2,Math.min(8,(value?.length??0)+1))} value={text} placeholder={hint??"One on each line"}
    onChange={e=>{setText(e.target.value);onChange(e.target.value.split("\n").map(s=>s.trim()).filter(Boolean));}}/></label>;
}

type Props={json:string;onChange:(json:string)=>void};
export function P5CostEditor({json,onChange}:Props){
  let input:any=null;try{input=JSON.parse(json);}catch{/* shown below */}
  const readable=input&&typeof input==="object"&&Array.isArray(input.lines);
  const asText=<details className="app-details" open={!readable}><summary>Edit as text</summary><div className="app-details-body">
    <label className="app-label" htmlFor="p5-review-costs">The whole cost record, as saved</label>
    <textarea id="p5-review-costs" rows={14} className="app-input app-code" value={json} onChange={e=>onChange(e.target.value)}/>
    <p>Builder and private bid pricing has no fields above. In reviewedJobTerms, record the job class, allocated costs, cost source and all five competitive checks with a reason. For stock cabinets, set builder.priorBookedProjects and builder.steady. Project three or steady status qualifies, and a production builder qualifies from the first bid when builder.production is true and builder.dealerCostRef names the attached dealer-portal cost. For a single bundled repair visit set bundledVisit to true. Mark rush work with rush. For an eligible private bid, a signed-in owner may add ownerConcession with a netTarget such as 0.16. The server records the approving owner.</p>
  </div></details>;
  if(!readable)return <><p role="alert" className="app-banner app-banner-bad">The cost record cannot be read as it stands. Correct the text below and the line editor comes back.</p>{asText}</>;

  const set=(patch:Record<string,unknown>)=>onChange(JSON.stringify({...input,...patch},null,2));
  const lines:any[]=input.lines;const allowances:any[]=Array.isArray(input.allowances)?input.allowances:[];
  const adjustments:any[]=Array.isArray(input.manualAdjustments)?input.manualAdjustments:[];
  const coverage:any[]=Array.isArray(input.coverage)?input.coverage:[];const risks:string[]=Array.isArray(input.risks)?input.risks:[];
  const setLine=(index:number,patch:Record<string,unknown>)=>set({lines:lines.map((l,i)=>i===index?{...l,...patch}:l)});
  const setEvidence=(index:number,patch:Record<string,unknown>)=>setLine(index,{evidence:{basis:"written-quote",reference:"",verifiedAt:"",validUntil:"",...lines[index].evidence,...patch}});
  /** A breakdown and its unit cost are one figure: the parts always add up to it. */
  const setParts=(index:number,key:"landed"|"labor",keys:[string,string][],part:string,amount:number)=>{
    const parts={...Object.fromEntries(keys.map(([k])=>[k,0])),...lines[index][key],[part]:amount};
    setLine(index,{[key]:parts,unitCost:Number(sumOf(parts,keys).toFixed(6))});
  };
  const addLine=()=>{
    const taken=new Set(lines.map(l=>String(l.id)));let n=lines.length+1;while(taken.has(`line-${n}`))n++;
    const today=new Date().toISOString().slice(0,10);
    set({lines:[...lines,{id:`line-${n}`,category:"materials",description:"",quantity:1,unit:"each",unitCost:0,quantitySource:"",evidence:{basis:"written-quote",reference:"",verifiedAt:today,validUntil:""}}]});
  };
  /** Removing a line takes it out of any allowance and hand adjustment too, so nothing points at a line that is gone. */
  const removeLine=(index:number)=>{
    const id=lines[index].id;const rest=lines.filter((_,i)=>i!==index);
    set({lines:rest,manualAdjustments:adjustments.filter(a=>a.costLineId!==id),
      allowances:allowances.map(a=>({...a,costLineIds:(a.costLineIds??[]).filter((x:string)=>x!==id)})).filter(a=>a.costLineIds.length).map(a=>({...a,directAmount:amountOf(a.costLineIds,rest)}))});
  };
  const amountOf=(ids:string[],from:any[]=lines)=>from.filter(l=>ids.includes(l.id)).reduce((n,l)=>n+(Number(l.quantity)||0)*(Number(l.unitCost)||0),0);
  const setAllowance=(index:number,patch:Record<string,unknown>)=>set({allowances:allowances.map((a,i)=>{if(i!==index)return a;const next={...a,...patch};return {...next,directAmount:amountOf(next.costLineIds??[])};})});
  const adjustmentFor=(id:string)=>adjustments.find(a=>a.costLineId===id)?.reason??"";
  const setAdjustment=(id:string,reason:string)=>set({manualAdjustments:reason?[...adjustments.filter(a=>a.costLineId!==id),{costLineId:id,reason}]:adjustments.filter(a=>a.costLineId!==id)});
  const coverageOf=(category:string)=>coverage.find(c=>c.category===category)??{category,status:"missing",reason:""};
  const setCoverage=(category:string,patch:Record<string,unknown>)=>set({coverage:CATEGORY_WORDS.map(([c])=>c===category?{...coverageOf(c),...patch}:coverageOf(c))});
  const spent=(category:string)=>lines.filter(l=>l.category===category).reduce((n,l)=>n+(Number(l.quantity)||0)*(Number(l.unitCost)||0),0);
  const direct=lines.reduce((n,l)=>n+(Number(l.quantity)||0)*(Number(l.unitCost)||0),0);
  const uncovered=CATEGORY_WORDS.filter(([c])=>{const v=coverageOf(c);return v.status==="missing"||!String(v.reason??"").trim()||(v.status==="included")!==(spent(c)>0);}).length;
  const inAllowance=(id:string,except:number)=>allowances.some((a,i)=>i!==except&&(a.costLineIds??[]).includes(id));

  return <div className="app-stack app-cost" data-clarity-mask="true">
    <div>
      <p className="app-hero">{money(direct)}</p>
      <p className="app-muted">Direct cost of {lines.length} {lines.length===1?"line":"lines"}, before overhead, contingency and profit.</p>
    </div>
    <label className="app-label">Kind of job<select className="app-input" value={input.service??""} onChange={e=>set({service:e.target.value})}>
      {!(brand.services as readonly string[]).includes(input.service)&&<option value={input.service??""}>{input.service?`${String(input.service).replaceAll("-"," ")} (choose one below)`:"Choose"}</option>}
      {brand.services.map(service=><option key={service} value={service}>{service.replaceAll("-"," ").replace(/^./,c=>c.toUpperCase()).replace(/^Re10$/,"RE-10 repairs").replace(/^Adu$/,"ADU")}</option>)}
    </select></label>
    <label className="app-label">The work, in a sentence or two<textarea className="app-input" rows={3} value={input.scopeSummary??""} onChange={e=>set({scopeSummary:e.target.value})}/></label>

    <ul className="app-list app-open-rows" aria-label="Cost lines">{lines.map((line,index)=>{
      const total=(Number(line.quantity)||0)*(Number(line.unitCost)||0);const owned=serviceLine(line.id);
      const broken=line.category==="materials"?"landed":line.category==="field-labor"?"labor":null;
      const parts=broken==="landed"?LANDED:LABOR;const fixed=line.fixedSaleUnitPrice!==undefined;
      return <li key={`${line.id}:${index}`}><details className="app-details app-open-row">
        <summary><span><b>{line.description||"New cost line"}</b><small>{word(CATEGORY_WORDS,line.category)} · {Number(line.quantity)||0} {line.unit} at {money(Number(line.unitCost)||0)}</small></span><span className="app-cost-total">{money(total)}</span></summary>
        <div className="app-details-body">
          {owned?<p className="app-muted">This is our own time on the job. Change it in the hours card above.</p>:<>
            <label className="app-label">What it is<input className="app-input" value={line.description??""} onChange={e=>setLine(index,{description:e.target.value})}/></label>
            <label className="app-label">Kind of cost<select className="app-input" value={line.category} onChange={e=>setLine(index,{category:e.target.value})}>{CATEGORY_WORDS.map(([v,l])=><option key={v} value={v}>{l}</option>)}</select></label>
            <div className="app-two">
              <Num label="Quantity" value={line.quantity} onChange={n=>setLine(index,{quantity:n})}/>
              <label className="app-label">Unit<input className="app-input" value={line.unit??""} placeholder="each, hour, sq ft" onChange={e=>setLine(index,{unit:e.target.value})}/></label>
            </div>
            {fixed?<p className="app-muted">Sold at a fixed price of {money(Number(line.fixedSaleUnitPrice))} each. Its cost is not entered here.</p>:
              broken&&line[broken]?<p className="app-muted">Cost for one: <b>{money(Number(line.unitCost)||0)}</b>, the sum of the parts below.</p>:
              <Num label={`Cost for one ${line.unit||"unit"} ($)`} value={line.unitCost} step="0.01" onChange={n=>setLine(index,{unitCost:n})}/>}
            {broken&&!fixed&&<details className="app-details" open={Boolean(line[broken])}><summary>{broken==="landed"?"What one costs delivered":"What an hour really costs"}</summary><div className="app-details-body">
              <p>{broken==="landed"?"A firm proposal needs the purchase price, tax, freight, delivery, waste, storage and handling apart.":"A firm proposal needs the wage and its burden apart, with the unit set to hour."} The parts add up to the cost for one.</p>
              <div className="app-two">{parts.map(([k,l])=><Num key={k} label={`${l} ($)`} step="0.01" value={Number(line[broken]?.[k])||0} onChange={n=>setParts(index,broken,parts,k,n)}/>)}</div>
              {line[broken]&&<div className="app-btns"><button type="button" className="app-btn app-btn-quiet" onClick={()=>{const next={...line};delete next[broken];set({lines:lines.map((l,i)=>i===index?next:l)});}}>Remove the breakdown</button></div>}
            </div></details>}
            {line.category==="owner-production"&&<label className="app-label">Is this owner time already in overhead?<select className="app-input" value={line.ownerLaborTreatment??""} onChange={e=>setLine(index,{ownerLaborTreatment:e.target.value||undefined})}><option value="">Choose</option><option value="additional-project-labor">No, it is extra labor on this job</option><option value="included-in-overhead">Yes, it is in the overhead budget</option></select></label>}
            <label className="app-label">Where the quantity comes from<input className="app-input" value={line.quantitySource??""} placeholder="Sheet A2, the walkthrough, the customer" onChange={e=>setLine(index,{quantitySource:e.target.value})}/></label>
            <div className="app-group"><h3>Where the cost comes from</h3>
              <label className="app-label">Source<select className="app-input" value={line.evidence?.basis??"written-quote"} onChange={e=>setEvidence(index,{basis:e.target.value})}>{BASIS_WORDS.map(([v,l])=><option key={v} value={v}>{l}</option>)}</select></label>
              <label className="app-label">Quote number, supplier or document<input className="app-input" value={line.evidence?.reference??""} onChange={e=>setEvidence(index,{reference:e.target.value})}/></label>
              <div className="app-two">
                <label className="app-label">Checked on<input className="app-input" type="date" value={day(line.evidence?.verifiedAt)} onChange={e=>setEvidence(index,{verifiedAt:e.target.value})}/></label>
                <label className="app-label">Good until<input className="app-input" type="date" value={day(line.evidence?.validUntil)} onChange={e=>setEvidence(index,{validUntil:e.target.value})}/></label>
              </div>
            </div>
            <label className="app-label">Changed by hand? Say why (optional)<input className="app-input" value={adjustmentFor(line.id)} onChange={e=>setAdjustment(line.id,e.target.value)}/></label>
            <div className="app-btns"><button type="button" className="app-btn app-btn-quiet" onClick={()=>removeLine(index)}>Remove this line</button></div>
          </>}
        </div>
      </details></li>;})}</ul>
    <div className="app-btns"><button type="button" className="app-btn app-btn-quiet" onClick={addLine}>Add a cost line</button></div>

    <details className="app-details"><summary><span>Every kind of cost answered</span>{uncovered>0&&<span className="app-badge app-badge-wait">{uncovered} to answer</span>}</summary><div className="app-details-body">
      <p>Each kind of cost is either in the lines above or does not apply, with a reason. Nothing is left unanswered.</p>
      {CATEGORY_WORDS.map(([category,label])=>{const c=coverageOf(category);const cost=spent(category);return <div key={category} className="app-group">
        <div className="app-row"><h3>{label}</h3><span className="app-muted">{cost>0?money(cost):"No lines"}</span></div>
        <label className="app-label">Answer<select className="app-input" value={c.status} onChange={e=>setCoverage(category,{status:e.target.value})}><option value="missing">Not answered yet</option><option value="included">In the lines above</option><option value="not-applicable">Does not apply</option></select></label>
        <label className="app-label">{c.status==="not-applicable"?"Why it does not apply":"Note"}<input className="app-input" value={c.reason??""} onChange={e=>setCoverage(category,{reason:e.target.value})}/></label>
        {c.status==="included"&&cost<=0&&<p className="app-muted">No line of this kind is priced yet.</p>}
        {c.status==="not-applicable"&&cost>0&&<p className="app-muted">Lines of this kind are priced above, so it cannot be marked as not applying.</p>}
      </div>;})}
    </div></details>

    <details className="app-details"><summary><span>Risks</span><span className="app-muted">{risks.length||"None"}</span></summary><div className="app-details-body">
      {RISK_WORDS.map(([risk,label])=><label key={risk} className="app-check"><input type="checkbox" checked={risks.includes(risk)} onChange={e=>set({risks:e.target.checked?[...risks,risk]:risks.filter(r=>r!==risk)})}/><span>{label}</span></label>)}
      <div className="app-two">
        <label className="app-label">How sure are the figures<select className="app-input" value={input.uncertainty??"high"} onChange={e=>set({uncertainty:e.target.value})}><option value="low">Very sure</option><option value="medium">Fairly sure</option><option value="high">Not sure yet</option></select></label>
        <label className="app-label">How soon<select className="app-input" value={input.urgency??"standard"} onChange={e=>set({urgency:e.target.value})}><option value="standard">Normal schedule</option><option value="priority">Priority</option><option value="emergency">Emergency</option></select></label>
      </div>
    </div></details>

    <details className="app-details"><summary>Assumptions, exclusions and open questions</summary><div className="app-details-body">
      <Lines label="What this price assumes" value={input.assumptions??[]} onChange={v=>set({assumptions:v})}/>
      <Lines label="What is not included" value={input.exclusions??[]} onChange={v=>set({exclusions:v})}/>
      <Lines label="What we still need to know" value={input.missingInformation??[]} onChange={v=>set({missingInformation:v})}/>
    </div></details>

    <details className="app-details"><summary><span>Allowances</span><span className="app-muted">{allowances.length||"None"}</span></summary><div className="app-details-body">
      <p>An allowance is a budget for something the customer has not chosen yet. It is made of cost lines above, so its amount is never added a second time.</p>
      {allowances.map((a,index)=><div key={`${a.id}:${index}`} className="app-group">
        <div className="app-row"><h3>{a.description||"New allowance"}</h3><b>{money(Number(a.directAmount)||0)}</b></div>
        <label className="app-label">What it is for<input className="app-input" value={a.description??""} onChange={e=>setAllowance(index,{description:e.target.value})}/></label>
        <p className="app-label">The cost lines it is made of</p>
        {lines.filter(l=>!serviceLine(l.id)).map(l=><label key={l.id} className="app-check"><input type="checkbox" disabled={inAllowance(l.id,index)} checked={(a.costLineIds??[]).includes(l.id)} onChange={e=>setAllowance(index,{costLineIds:e.target.checked?[...(a.costLineIds??[]),l.id]:(a.costLineIds??[]).filter((x:string)=>x!==l.id)})}/><span>{l.description||l.id}{inAllowance(l.id,index)?" (in another allowance)":""}</span></label>)}
        <Lines label="What the allowance includes" value={a.includes??[]} onChange={v=>setAllowance(index,{includes:v})}/>
        <p className="app-label">The amount covers</p>
        {TREATMENTS.map(([k,l])=><label key={k} className="app-check"><input type="checkbox" checked={a[k]===true} onChange={e=>setAllowance(index,{[k]:e.target.checked})}/><span>{l}</span></label>)}
        <label className="app-label">Customer chooses by<input className="app-input" type="date" value={day(a.selectionDeadline)} onChange={e=>setAllowance(index,{selectionDeadline:e.target.value})}/></label>
        <div className="app-btns"><button type="button" className="app-btn app-btn-quiet" onClick={()=>set({allowances:allowances.filter((_,i)=>i!==index)})}>Remove this allowance</button></div>
      </div>)}
      <div className="app-btns"><button type="button" className="app-btn app-btn-quiet" onClick={()=>{const taken=new Set(allowances.map(a=>String(a.id)));let n=allowances.length+1;while(taken.has(`allowance-${n}`))n++;set({allowances:[...allowances,{id:`allowance-${n}`,description:"",directAmount:0,costLineIds:[],includes:[],tax:false,freight:false,delivery:false,installation:false,waste:false,selectionDeadline:""}]});}}>Add an allowance</button></div>
    </div></details>
    {asText}
  </div>;
}
