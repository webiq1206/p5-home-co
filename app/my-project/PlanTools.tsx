"use client";
import {useState,useEffect} from "react";
import {TIER_LABELS,type Tier,type Answers} from "@/app/lib/estimator/types";
import {safeSelection,cash,display,usePrices,type Selection} from "@/components/estimator/planning";
import s from "./Board.module.css";
type Save={save:(text:string)=>void};
const option=(project:string,answers:Answers={},tier:Tier="mid")=>safeSelection({project,tier,answers})!;
function Amount({name,n,set,min=0,max=99999999}:{name:string;n:number;set:(n:number)=>void;min?:number;max?:number}){
 return <label>{name}<input type="number" inputMode="decimal" value={n||""} min={min} max={max} onChange={e=>set(Math.min(max,Math.max(0,+e.target.value)))}/></label>
}
export function PlanTools({topic,budget,add,save,chooseRoom}:Save&{chooseRoom:(id:string)=>void;topic:number;budget:number;add:(a:Selection[])=>void}){
 const [finish,level]=useState<Tier>("mid"),[land,L]=useState(0),[site,S]=useState(0),[extra,E]=useState(0);
 const [room,R]=useState("kitchen-remodel"),[target,T]=useState(budget),[garage,G]=useState("two");
 const [checked,C]=useState<string[]>([]),[sizes,A]=useState([2000,300,2400]);
 const [moves,M]=useState(["Keep","Replace","Keep","Keep"]);
 const [show,view]=useState(false);
 const [extras,expand]=useState(false);

 const home=[800,1200,1600,2000,2400,3000,3600,4500].map(sqft=>option("custom-home",{sqft,garage},finish));
 const kitchen=room==="kitchen-remodel";
 const costs=land+site+extra;
 const scope=moves.includes("Relocate")?(kitchen?"redesign":"relocate"):moves[0]==="Keep"?"refresh":kitchen?"replace":"full";
 const choices=topic===0?[option("whole-home",{sqft:sizes[0]},finish),option("addition",{sqft:sizes[1]},finish),option("custom-home",{sqft:sizes[2]},finish)]:
 topic===1?home:topic===2?(["builder","mid","high"] as Tier[]).map(t=>option(room,{scope,...kitchen?{floor:moves[2]==="Keep"?"keep":"lvp",appliances:moves[3]==="Replace"?"package":"own"}:{}},t)):
 topic===5?["detached","attached","garage"].map(type=>option("adu",{type},finish)):[];
 const {prices,error}=usePrices("p5",show?choices:[]);
 const within=prices?.ranges.map((v,i)=>v&&v.high+costs<=target?i:-1).filter(i=>i>=0).pop();
 const reasons=["Survey and access checked","Slope and grading reviewed","Utilities confirmed","Excavation reviewed"];
 const fields=kitchen?["Cabinets","Countertops","Flooring","Appliances"]:["Vanity","Tub or shower","Toilet","Plumbing"];
 const priority=["Room layout","Storage","Flooring","Lighting","Fixtures","Surfaces"];
 const list=topic===1?reasons:priority;
 const names=["Renovate, add or build","Build within budget","Plan a remodel","Design cabinetry","Organize repairs","Compare ADU types"];
 return <>
 {choices.length>0&&<details open={topic!==5}><summary>{names[topic]}</summary>
 {topic!==2&&!extras&&<label>Finish level<select value={finish} onChange={e=>level(e.target.value as Tier)}>{(Object.keys(TIER_LABELS) as Tier[]).map(t=><option value={t} key={t}>{TIER_LABELS[t].label}</option>)}</select></label>}
 {topic===0&&<><p>Area of work (sq ft)</p>
 <div className={s.cards}>{["Renovate","Add","Build"].map((t,i)=><Amount key={i} name={t} n={sizes[i]} max={[8000,2000,8000][i]} set={v=>A(sizes.map((n,j)=>i===j?v:n))}/>)}</div>{show&&<p>Areas are rounded to supported sizes.</p>}</>}
 {topic===1&&<>{!extras&&<><Amount name="Total target ($)" n={target} set={T}/><label>Garage<select value={garage} onChange={e=>G(e.target.value)}><option value="none">None</option><option value="two">Two cars</option><option value="three">Three cars</option></select></label></>}
 <details open={extras} onToggle={e=>expand(e.currentTarget.open)}><summary>Other investment costs{costs>0?" · "+cash(costs):""}</summary><p>Only add costs outside the build scope.</p><div className={s.cards}>
 <Amount name="Land ($)" n={land} set={L}/><Amount name="Extra site work ($)" n={site} set={S}/><Amount name="Other costs ($)" n={extra} set={E}/></div><button onClick={()=>expand(false)}>Return to budget</button></details>
 {show&&!extras&&<p>Eight sizes from 800 to 4,500 sq ft. No basement, plans needed.</p>}</>}
 {topic===2&&<><label>Room<select value={room} onChange={e=>{R(e.target.value);chooseRoom(e.target.value);M(["Keep","Replace","Keep","Keep"])}}><option value="kitchen-remodel">Kitchen</option><option value="bathroom-remodel">Bathroom</option></select></label>

 <div className={s.cards}>{fields.map((f,i)=><label key={f}>{f}<select value={moves[i]} onChange={e=>M(moves.map((m,j)=>i===j?e.target.value:m))}>{["Keep","Replace","Relocate"].map(k=><option key={k}>{k}</option>)}</select></label>)}
 </div><button onClick={()=>save(room+" · "+fields.map((f,i)=>f+" "+moves[i].toLowerCase()).join(", "))}>Save room preferences</button>
 {show&&<p>{scope==="refresh"?(kitchen?"Refresh assumes painted cabinets and new counters.":"Refresh includes new vanity, toilet and fixtures."):moves.includes("Relocate")?"Compare new layouts.":"Compare full replacements in place."} Open each saved option to check every assumption.</p>}</>}
 {topic===5&&<p>Compare the standard detached cottage (about 600 sq ft), an attached unit and a garage conversion. Custom footprints require review.</p>}
 {extras?null:!show?<button className={s.main} onClick={()=>view(true)}>Compare ranges</button>:error?<p>Pricing is unavailable. Ask the team to review your plan.</p>:!prices?<p role="status">Checking the current price book…</p>:<>
 {topic===1&&<p role="status">{!target?"Set a target to find a fit.":within===undefined?"No tested size fits at the high end.":String(home[within].answers.sqft)+" sq ft is the largest tested size within your target at the high end."}</p>}
 {choices.map((a,i)=>{
   const range=prices.ranges[i];
   const label=topic===0?["Renovation","Room addition","New home"][i]+" · "+a.answers.sqft+" sq ft":topic===1?a.answers.sqft+" sq ft":topic===2?["Essential","Signature","Premium"][i]:["Detached","Attached","Garage conversion"][i];
   return <article key={i}><b>{label}</b><p>{display(range)}</p>{topic===1&&range&&costs>0&&<p>Including extras · {display({low:range.low+costs,high:range.high+costs})}</p>}<button onClick={()=>add([a])}>Save this option</button></article>
 })}
 {topic!==1&&<button onClick={()=>add(choices)}>Compare together on board</button>}
 </>}</details>}
 {topic===1&&<a href="https://boiseconstruction.co/#compare-layouts">Compare floor plans ↗</a>}
 {(topic===1||topic===2)&&<details><summary>{topic===1?"Lot readiness":"Set priorities"}</summary>
 <p>{topic===1?"Check what you have verified.":"Check must-haves. Leave flexible items unchecked."}</p>
 {list.map(l=><label key={l}><input type="checkbox" checked={checked.includes(l)} onChange={()=>C(checked.includes(l)?checked.filter(x=>x!==l):[...checked,l])}/>{l}</label>)}
 <button onClick={()=>save((topic===1?"Verified by owner":"Must have")+" · "+(checked.join(", ")||"None")+"\n"+(topic===1?"To verify":"Flexible")+" · "+list.filter(x=>!checked.includes(x)).join(", "))}>Save checklist</button>
 <p>{topic===1?"For site review":"Flexible"} · {list.filter(x=>!checked.includes(x)).join(", ")||"None listed"}</p></details>}
 {topic===3&&<><a href="https://boisecabinet.co/catalog/door-visualizer">Compare doors and request samples ↗</a><Cabinets save={save}/></>}
 {topic===4&&<a href="https://boisehandyman.co/#repair-workspace">Build a room list or review an inspection ↗</a>}
 {topic===5&&<Yard save={save}/>}
 <details><summary>{topic===2?"Timeline & living through work":"Build a project timeline"}</summary><Timeline topic={topic} kitchen={kitchen} save={save}/></details>
 </>;
}
function Timeline({topic,kitchen,save}:Save&{topic:number;kitchen:boolean}){
 const [later,change]=useState(false);
 const [date,D]=useState(""),[weeks,W]=useState([0,0,0,0]);
 const phases=topic===4?["Review repairs","Order materials","Repair visit","Final checks"]:topic===3?["Measure","Approve design","Order cabinets","Installation"]:topic===2?["Selections & approvals","Site preparation","Rough work","Finishes & walkthrough"]:["Design & engineering","Permit review","Site work & construction","Finishes & walkthrough"];
 const days=new Date(date+"T12:00:00");
 const rows=phases.map((text,i)=>{const start=days.toLocaleDateString("en-US");days.setDate(days.getDate()+weeks[i]*7);return text+" · "+start+" to "+days.toLocaleDateString("en-US")});
 return <><p>Try your own dates and durations. A working plan only, subject to permits and crew availability.</p>{!later&&<label>Desired start<input type="date" value={date} onChange={e=>D(e.target.value)}/></label>}
 {phases.map((p,i)=>(i>=2)===later&&<Amount key={p} name={p+" (weeks)"} n={weeks[i]} max={156} set={v=>W(weeks.map((w,j)=>i===j?Math.round(v):w))}/>)}
 <button onClick={()=>change(!later)}>{later?"‹ Edit start and preparation":"Work & completion ›"}</button>
 {date&&weeks.every(Boolean)&&<><button onClick={()=>save(rows.join("\n"))}>Save timeline</button><ol>{rows.map(r=><li key={r}>{r}</li>)}</ol></>}
 {topic===2&&<p>{kitchen?"Set up temporary cooking and cold storage before demolition.":"Confirm a working bathroom before demolition."} Plan for noise, dust barriers and pet access during rough work. Confirm when utilities and surfaces will be usable again.</p>}</>
}

function Yard({save}:Save){
 const [stage,step]=useState(0),[finance,second]=useState(0);
 const [town,U]=useState(""),[width,W]=useState(60),[depth,D]=useState(45),[x,X]=useState(5),[y,Y]=useState(5),[w,A]=useState(30);
 const [cost,C]=useState(0),[down,P]=useState(0),[rate,R]=useState(0),[years,T]=useState(30),[rent,L]=useState(0),[expenses,E]=useState(0),[months,M]=useState(12);
 const loan=Math.max(0,cost-down),n=Math.round(years)*12,r=rate/1200;
 const payment=r?loan*r/(1-Math.pow(1+r,-n)):loan/n;
 const income=rent*months-(expenses+payment)*12;
 const fits=x+w<=width&&y+20<=depth;
 const line=w*20+" sq ft · "+w+" × 20 ft · "+x+" ft from left, "+y+" ft from back. "+(fits?"Inside sketch only.":"Outside available rectangle.");
 return <>
 <details><summary>Sketch a backyard location</summary>
 {stage===0&&<p>Measure clear space. This sketch cannot confirm site approval.</p>}
 {stage===0&&<><label>Planning jurisdiction<select value={town} onChange={e=>U(e.target.value)}><option value="">Not sure</option><option>Boise</option><option>Meridian</option><option>Unincorporated Ada County</option><option>Other</option></select></label>
 <details><summary>Local planning checks</summary>{town==="Boise"?<a href="https://www.cityofboise.org/media/17923/202411-adu-checklist.pdf" target="_blank" rel="noreferrer">Review Boise’s ADU application checklist ↗</a>:<p>{town==="Meridian"?"Ask Meridian Planning":town==="Unincorporated Ada County"?"Ask Ada County Development Services":"Confirm the governing city or county"} about zoning, easements, utilities and setbacks before using this sketch.</p>}</details>
 <div className={s.cards}><Amount name="Yard width (ft)" n={width} set={W} max={500}/><Amount name="Depth (ft)" n={depth} set={D} max={500}/></div>
 <label>Footprint<select value={w} onChange={e=>A(+e.target.value)}>{[20,30,40].map(k=><option key={k} value={k}>{k*20} sq ft</option>)}</select></label>
 </>}{stage===1&&<svg className={s.sketch} role="img" aria-label={line} viewBox={'-1 -1 '+(Math.max(width,x+w)+2)+' '+(Math.max(depth,y+20)+2)} width="100%" height="124"><rect width={width} height={depth} fill="#d0ddcc" stroke="#383837"/><rect x={x} y={y} width={w} height={20} fill={fits?"#37504a":"#843324"}/><text x={x+w/2} y={y+11} fill="white" textAnchor="middle" fontSize="3">{w*20} ft²</text></svg>}
 {stage===1&&<><label>From left · {x} ft<input type="range" min="0" max={width} value={x} onChange={e=>X(+e.target.value)}/></label><label>From back · {y} ft<input type="range" min="0" max={depth} value={y} onChange={e=>Y(+e.target.value)}/></label>
 </>}<button onClick={()=>step(1-stage)}>{stage?"‹ Edit dimensions":"Position footprint ›"}</button>{stage===1&&<><p role="status">{fits?"Inside sketch only.":"Outside available rectangle."}</p><button onClick={()=>save("ADU · "+town+" · "+width+" × "+depth+" ft available · "+line)}>Save sketch dimensions</button></>}
 <a href="/adu">Compare layouts and explore in 3D</a></details>
 <details><summary>Rental cash flow</summary><details><summary>What to include</summary><p>Use your own loan terms. Include property taxes, insurance and upkeep in expenses. Excludes income taxes, appreciation and loan fees.</p></details>
 {finance===0?<div className={s.cards}><Amount name="Cost ($)" n={cost} set={C}/><Amount name="Cash ($)" n={down} set={P}/><Amount name="Annual interest (%)" n={rate} max={100} set={R}/><Amount name="Loan term (years)" n={years} max={50} set={T}/>
 </div>:finance===1?<div className={s.cards}><Amount name="Monthly rent ($)" n={rent} set={L}/><Amount name="Monthly expenses ($)" n={expenses} set={E}/><Amount name="Occupied months per year" max={12} n={months} set={M}/>
 </div>:null}
 <div className={s.row}>{finance>0&&<button onClick={()=>second(finance-1)}>‹ Back</button>}{finance<2&&<button disabled={!cost||n<1||down>cost} onClick={()=>second(finance+1)}>{finance?"See results ›":"Add rent ›"}</button>}</div>
 {finance===0&&(!cost||n<1||down>cost)&&<p>Enter a positive cost and term. Cash cannot exceed cost.</p>}
 {finance===2&&cost>0&&years>0&&n>0&&down<=cost?<><p>Monthly principal and interest · {cash(payment)}</p><strong>Annual cash flow · {cash(income)}</strong><button onClick={()=>save("ADU cash flow scenario · "+cash(cost)+" cost, "+cash(down)+" cash, "+rate+"% over "+n+" months. "+cash(rent)+" rent for "+months+" months, "+cash(expenses)+" monthly expenses. "+cash(income)+" annual balance.")}>Save scenario</button></>:null}</details></>
}

function Cabinets({save}:Save){
 const [step,go]=useState(0);
 const [walls,set]=useState([120,96,120,96]),[side,choose]=useState(0);
 const [features,F]=useState<{wall:number;kind:string;start:number;size:number}[]>([]);
 const [kind,K]=useState("Window"),[offset,O]=useState(0),[size,S]=useState(30);
 const [counts,N]=useState([0,0,0,0]);
 const names=["Drawer stacks","Pantry cabinets","Island cabinets","Pull-outs"];
 const edges=["A","B","C","D"];
 const max=walls[side],ok=size>0&&offset+size<=max&&!features.some(f=>f.wall===side&&offset<f.start+f.size&&offset+size>f.start);
 const [a,b]=walls;
 return <details><summary>Measure & configure a kitchen</summary>
 <details><summary>Measuring tips</summary><p>Face the back wall. Work clockwise from its left corner. Use inches, including trim. Check a rectangular room by measuring both opposite walls.</p></details>
 <div className={s.tabs}>{["Walls","Openings","Storage"].map((label,i)=><button key={i} aria-pressed={step===i} onClick={()=>go(i)}>{label}</button>)}</div>
 {step===0&&<div className={s.cards}>{["Back wall (A)","Right wall (B)"].map((l,i)=><Amount key={l} name={l} max={960} n={walls[i]} set={v=>set(walls.map((n,j)=>j%2===i?v:n))}/>)}</div>
 }{step===0&&<svg className={s.diagram} viewBox={[-18,-18,a+36,b+36].join(" ")} width="100%" height="180" role="img" aria-label="Room with walls A through D clockwise from top">
 <rect width={a} height={b} fill="#f2ede3" stroke="#383837" strokeWidth="2"/>
 {edges.map((l,i)=><g key={l} transform={["","translate("+a+" 0) rotate(90)","translate("+a+" "+b+") rotate(180)","translate(0 "+b+") rotate(270)"][i]}><text x={walls[i]/2} y={-5} fontSize={10}>{l}</text>
 {features.map((f,j)=>f.wall===i?<rect key={j} x={f.start} y={-2} height={6} width={f.size} fill={f.kind==="Door"?"#87542c":f.kind==="Window"?"#305774":"#3d6454"}/>:null)}</g>)}</svg>}
 {step===1&&<><div className={s.cards}><label>Wall<select value={side} onChange={e=>choose(+e.target.value)}>{edges.map((l,i)=><option key={i} value={i}>{l}</option>)}</select></label><label>Opening<select value={kind} onChange={e=>K(e.target.value)}>{["Window","Door","Appliance"].map(k=><option key={k}>{k}</option>)}</select></label>
 <Amount name="Offset (in)" n={offset} set={O}/><Amount name="Width (in)" n={size} set={S}/></div>
 <button disabled={!ok} onClick={()=>{F([...features,{wall:side,kind,start:offset,size}]);O(offset+size)}}>Add to layout</button>
 {!ok&&<p>Check width or overlap.</p>}
 </>}{step===2&&<><p>Wish list, subject to fit.</p><div className={s.cards}>{names.map((l,i)=><Amount key={l} name={l} max={50} n={counts[i]} set={v=>N(counts.map((n,j)=>i===j?Math.round(v):n))}/>)}</div>
 </>}<button disabled={!a||!b||features.some(f=>f.start+f.size>walls[f.wall])} onClick={()=>save(["Kitchen "+a+" × "+b+" inches",...features.map(f=>edges[f.wall]+" · "+f.kind+" "+f.size+" inches at "+f.start),...names.map((l,i)=>l+" × "+counts[i])].join("\n"))}>Save measurements & storage</button>
 {step===1&&features.length>0&&<details><summary>Review openings ({features.length})</summary> {features.map((f,i)=><button key={i} onClick={()=>F(features.filter((_,j)=>i!==j))}>{edges[f.wall]} · {f.kind} {f.size}″ at {f.start}″ · Remove</button>)}</details>}
 </details>
}
export function Documents(){
 const [files,set]=useState<File[]>([]),[msg,hint]=useState("");
 useEffect(()=>{
   let input:IDBOpenDBRequest;
   try{input=window.indexedDB.open("p5-private-project",1)}
   catch{hint("Storage unavailable. Keep this tab open.");return}
   input.onblocked=()=>hint("Close other tabs to enable saving.");
   input.onupgradeneeded=()=>input.result.createObjectStore("docs");
   input.onsuccess=()=>{
    const db=input.result,req=db.transaction("docs","readwrite").objectStore("docs");
    const read=req.get("current");
    read.onsuccess=()=>{if(read.result?.until>Date.now())set(read.result.files);else req.delete("current");db.close()};
   };
   input.onerror=()=>hint("Local storage unavailable.");
 },[]);
 function write(list:File[]){
   if(list.length>6||list.reduce((n,f)=>n+f.size,0)>20000000){hint("Choose up to six files totaling 20 MB.");return}
   set(list);hint("");
   let input:IDBOpenDBRequest;
   try{input=window.indexedDB.open("p5-private-project",1)}
   catch{hint("Storage unavailable. Keep this tab open.");return}
   input.onblocked=()=>hint("Close other tabs to enable saving.");
   input.onupgradeneeded=()=>input.result.createObjectStore("docs");
   input.onsuccess=()=>{
     const db=input.result;
     try{
       const tx=db.transaction("docs","readwrite");
       tx.onabort=()=>hint("Unable to save. Keep this tab open.");
       tx.objectStore("docs").put({until:Date.now()+30*86400000,files:list},"current");
     }catch{hint("Unable to save. Keep this tab open.")}finally{db.close()}
   };
   input.onerror=()=>hint("Storage unavailable. Keep this tab open.");
 }
 return <details><summary>Private documents</summary><p>Available in this browser for 30 days. Avoid shared devices. Attach separately to send with a request.</p>
 <label>Add photos or PDFs<input type="file" accept="image/*,application/pdf" multiple onChange={e=>{write([...files,...Array.from(e.target.files||[])]);e.target.value=""}}/></label>
 {files.map((f,i)=><div key={i}><button onClick={()=>{const a=document.createElement("a");a.href=URL.createObjectURL(f);a.download=f.name;a.click();setTimeout(()=>URL.revokeObjectURL(a.href),30000)}}>Download {f.name}</button><button onClick={()=>write(files.filter((_,j)=>i!==j))}>Remove</button></div>)}<p role="status">{msg}</p></details>
}
