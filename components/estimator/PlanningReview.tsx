import { cabinetFragment, readCabinets } from "@/app/lib/estimator/cabinetChoices";
import { useState } from "react";
import { TIER_LABELS, isVisible, resolveAnswers, type ProjectFlow, type PropertyFacts, type Tier } from "@/app/lib/estimator/types";
import { display, projectLink, usePrices, type Selection } from "./planning";
import s from "./GuidedEstimator.module.css";

const labels:Record<string,string>={sqft:"Area",size:"Size",floor:"Flooring",scope:"Layout",type:"Type",counter:"Counter",bar:"Bar",uppers:"Uppers",extras:"Storage",method:"Method",width:"Width",existing:"Existing floor"};
export function PlanningReview({item,flow,brand,property,edit,choose,address,cabinet=""}:{cabinet?:string;item:Selection;flow:ProjectFlow;brand:string;property:PropertyFacts|null;edit:(id:string)=>void;choose:(a:Selection)=>void;address:string}){
  const [tab,setTab]=useState("main");
  const [page,setPage]=useState(0);
  const rows=[{id:"address",name:"Address",value:address||"Skipped"}];
  for (const look of readCabinets(cabinet)) rows.push({id:"address",name:"Cabinet preference",value:look.label});
  const options:{label:string;item:Selection}[]=[];
  for(const q of flow.questions){
    if(!isVisible(q,item.answers)) continue;
    const v=item.answers[q.id];
    const value=q.kind==="tasks"?q.options.filter(o=>typeof v==="object"&&v[o.id]).map(o=>String((v as Record<string,number>)[o.id])+" × "+o.label).join(", "):q.kind==="number"?v+" "+q.unit:q.options.find(o=>o.id===v)?.label;
    rows.push({id:q.id,name:labels[q.id]||q.id[0].toUpperCase()+q.id.slice(1),value:value||"Review"});
    if(q.kind==="choice" && ["scope","island","floor","appliances","counter","extras","garage","basement","type"].includes(q.id)){
      for(const o of q.options) if(o.id!==v)options.push({label:o.label,item:{...item,answers:resolveAnswers(flow,{...item.answers,[q.id]:o.id})}});
    }
  }
  if(flow.usesFinish)rows.push({id:"finish",name:"Finish",value:TIER_LABELS[item.tier].label});
  const tiers=(Object.keys(TIER_LABELS) as Tier[]).map(tier=>({label:TIER_LABELS[tier].label,item:{...item,tier}}));
  const variants=tab==="compare"?tiers:tab==="reduce"?[...tiers.slice(0,1).filter(t=>flow.usesFinish&&t.item.tier!==item.tier),...options].slice(0,7):[];
  const {prices,error}=usePrices(brand,[item,...variants.map(x=>x.item)],property);
  const range=prices?.ranges[0];
  const lower=variants.map((v,i)=>({...v,r:prices?.ranges[i+1]})).filter(v=>tab!=="reduce" || (v.r && range && v.r.high<range.high));
  const parts=rows.flatMap(r=>r.id==="tasks"?r.value.split(", ").map(value=>({...r,value})):r);
  const n=tab==="edit"?parts.length:lower.length;
  const start=page*2;
  function switchTab(t:string){setPage(0);setTab(t)}
  return <div className={s.review}>
    <strong role="status">{error?"Range unavailable":prices?display(range):"Checking your range…"}</strong>
    {tab==="main"?<>
      <p>{error?"You can still send your choices to our team.":prices&&!range?"We need to check this combination before quoting.":"For planning only. We confirm scope and measurements before final pricing."}</p>
      <button type="button" onClick={()=>switchTab("edit")}>Review and edit choices <span>›</span></button>
      {flow.usesFinish&&<button type="button" onClick={()=>switchTab("compare")}>Compare finish levels <span>›</span></button>}
      {(options.length>0||flow.usesFinish)&&range&&<button type="button" onClick={()=>switchTab("reduce")}>Explore lower costs <span>›</span></button>}
      <a target="_blank" rel="noopener noreferrer" href={projectLink(item)+cabinetFragment(cabinet,true)}>Save to My Project at P5</a>
    </>:<>
      <button type="button" onClick={()=>switchTab("main")}>‹ Return to summary</button>
      {tab==="edit"?parts.slice(start,start+2).map(r=><button type="button" key={r.id+r.value} onClick={()=>edit(r.id)}>{r.name} · {r.value}<span className={s.editAction}>Edit</span></button>):<>
        {prices&&!lower.length&&<p>No lower range found. You can still edit your choices.</p>}
        {lower.slice(start,start+2).map(({item:a,r,label})=><button type="button" disabled={!r} key={label} onClick={()=>{choose(a);switchTab("main")}}>{label}{tab==="compare"&&a.tier===item.tier?" ✓":""}<span>{prices?display(r):"…"}</span></button>)}
      </>}
      {n>2&&<div><button type="button" disabled={!page} onClick={()=>setPage(page-1)}>Previous</button>{page+1} / {Math.ceil(n/2)}<button type="button" disabled={start+2>=n} onClick={()=>setPage(page+1)}>More</button></div>}
    </>}
  </div>
}

export function Measure({apply,min,max}:{min:number;max:number;apply:(area:number)=>void}){
  const [l,setL]=useState(""),[w,setW]=useState("");
  const area=Math.round(Number(l)*Number(w));
  return <div className={s.review}><p>Measure wall to wall in feet. Use the longest and widest sides of a rectangular area. For multiple rooms, add each area.</p>
    <div>{[l,w].map((v,i)=><label key={i}>{i?"Width":"Length"} (ft)<input type="number" min="0" step="any" inputMode="decimal" value={v} onChange={e=>(i?setW:setL)(e.target.value)}/></label>)}</div>
    <button type="button" disabled={!(+l>0&&+w>0&&area>=min&&area<=max&&Number.isFinite(area))} onClick={()=>apply(area)}>Use {area>0?area:0} sq ft</button></div>
}
