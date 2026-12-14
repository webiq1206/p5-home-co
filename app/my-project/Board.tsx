"use client";
import { cabinetFragment, cabinetProject, readCabinets } from "../lib/estimator/cabinetChoices";
import {useState,useEffect} from "react";
import { FLOWS } from "@/app/lib/estimator/flows";
import { TIER_LABELS, resolveAnswers, type Tier } from "@/app/lib/estimator/types";
import { PHONE_URL, SCHEDULE_URL } from "@/app/lib/leads/scheduleLink";
import {safeSelection,display,cash,usePrices,type Selection} from "@/components/estimator/planning";
import {PlanTools,Documents} from "./PlanTools";
import s from "./Board.module.css";

const key="p5:local-project:v1";
const flow=(a:Selection)=>FLOWS.find(f=>f.id===a.project)!;
const title=(a:Selection)=>flow(a).title;
const build=(project:string,answers:Selection["answers"]={},tier:Tier="mid")=>safeSelection({project,tier,answers})!;
export function describe(a:Selection){
  const f=flow(a),answers=resolveAnswers(f,a.answers);
  return f.questions.map(q=>{
    const v=answers[q.id];
    if(v===undefined)return "";
    if(q.kind==="number")return v+" "+q.unit;
    if(q.kind==="choice")return q.options.find(o=>o.id===v)?.label;
    return q.options.flatMap(o=>typeof v==="object"&&v[o.id]?[v[o.id]+" × "+o.label]:[]).join(", ");
  }).concat(f.usesFinish?TIER_LABELS[a.tier].label:"").filter(Boolean).join(" · ");
}
type Card={item:Selection;include:boolean;discuss?:boolean};
function overlaps(a:string,b:string){
 const buckets=[["kitchen-remodel","kitchen-cabinets","cabinet-refresh"],["bathroom-remodel","bathroom-vanity"]];
 return a===b||buckets.some(ids=>ids.includes(a)&&ids.includes(b))||
   ([a,b].some(v=>["whole-home","custom-home","adu"].includes(v))&&[a,b].some(v=>["kitchen-remodel","bathroom-remodel","kitchen-cabinets","bathroom-vanity","flooring","cabinet-refresh","interior-paint","built-ins"].includes(v)));
}
const same=(a:Selection,b:Selection)=>JSON.stringify(a)===JSON.stringify(b);
const topics=["All projects","Build","Remodel","Cabinets","Repairs","ADU"];
const paths=["custom-home","kitchen-remodel","kitchen-cabinets","handyman","adu"];
const galleries=["p5homeco.com","boiseconstruction.co","boiseremodeling.co","boisecabinet.co","boisehandyman.co","p5homeco.com"];
export default function Board(){
 const [cards,set]=useState<Card[]>([]),[topic,pick]=useState(0),[budget,limit]=useState(""),[note,write]=useState("");
 const [message,say]=useState(""),[ready,start]=useState(false),[link,url]=useState("");
 const [ideas,remember]=useState<string[]>([]),[temporary,warn]=useState(false);
 const [cabinet,saveCabinet]=useState("");
 const looks=readCabinets(cabinet);
 const [repairs,repair]=useState(false);
 const [group,grouped]=useState(false);
 const [inbound,offer]=useState<Selection[]>([]);
 const [project,select]=useState("");
 useEffect(()=>{
   try{
    const data=JSON.parse(localStorage.getItem(key)||"null");
    if(data&&Date.now()-data.at<30*86400000){
      set(data.cards.slice(0,8).flatMap((c:Card)=>{const item=safeSelection(c.item);return item?[{item,include:c.include===true,discuss:c.discuss===true}]:[]}));
      const storedLooks=readCabinets(data.cabinet);
      saveCabinet(storedLooks.map(x=>x.code).join("|"));
      if (Number.isInteger(data.topic) && topics[data.topic]) pick(data.topic);
      else if (storedLooks.length) pick(3);
      if (FLOWS.some(f=>f.id===data.project)) select(data.project);
      else if (storedLooks.length) select("kitchen-cabinets");
      repair(data.repairs===true);write(String(data.note||"").slice(0,1600));limit(String(data.budget||""));remember(data.ideas.filter(validImage).slice(0,10));
    }
   }catch{warn(true)}
   try{
    const h=new URLSearchParams(location.hash.slice(1));
    const incoming=readCabinets(h.get("cabinet"));
    if(incoming.length) saveCabinet(incoming.map(x=>x.code).join("|"));
    const t=Number(h.get("team") || (incoming.length ? 3 : 0));
    if((h.has("team")||incoming.length)&&Number.isInteger(t)&&topics[t]){pick(t);if(t)select(paths[t-1])}
    if(h.get("repairs")==="yes"){repair(true);select("handyman")}
    grouped(h.get("together")==="yes");
    const entries=JSON.parse(h.get("compare")||"[]");
    if(h.has("option"))entries.push(JSON.parse(h.get("option")!));
    if(Array.isArray(entries))offer(entries.slice(0,8).map(safeSelection).filter(Boolean) as Selection[]);
    const samples=h.getAll("image").filter(validImage).slice(0,10);
    if(samples.length)remember(prev=>Array.from(new Set([...samples,...prev])).slice(0,10));
    if(location.hash)history.replaceState(history.state,"",location.pathname);
   }catch{say("We couldn't load that selection. Start with a new option below.")}
   start(true);
 },[]);
 useEffect(()=>{
   if(ready)try{localStorage.setItem(key,JSON.stringify({at:Date.now(),cards,budget,note,ideas,repairs,cabinet,topic,project}))}catch{warn(true)}
 },[ready,cards,budget,note,ideas,repairs,cabinet,topic,project]);
 const {prices,error}=usePrices("p5",cards.map(c=>c.item));
 const included=cards.flatMap((c,i)=>c.include?[i]:[]);
 const duplicate=cards.some((c,i)=>c.include&&cards.slice(0,i).some(x=>x.include&&overlaps(c.item.project,x.item.project)));
 const total=prices&&included.length&&included.every(i=>prices.ranges[i])?included.reduce((v,i)=>({low:v.low+prices.ranges[i]!.low,high:v.high+prices.ranges[i]!.high}),{low:0,high:0}):null;
 function add(values:Selection[],alternatives=false){
   const updated=cards.map(c=>({...c}));
   let full=false;
   for(const item of values){
     if(!item||updated.some(c=>same(c.item,item)))continue;
     if(updated.length===8){full=true;break}
     updated.push({item,include:!updated.some(c=>c.include&&overlaps(item.project,c.item.project))&&(!alternatives||updated.length===0)});
   }
   if(values.some(v=>v.project==="handyman"))repair(false);
   if(group&&values===inbound){
     const order=(c:Card)=>{const i=values.findIndex(x=>same(c.item,x));return i<0?99:i};
     updated.sort((a,b)=>order(a)-order(b));
     updated.forEach((c,i)=>{
       const wanted=order(c)!==99;
       c.discuss=wanted&&updated.slice(0,i).some(other=>other.include&&overlaps(other.item.project,c.item.project));
       c.include=wanted&&!c.discuss;
     });
     grouped(false);
   }
   set(updated);url("");document.querySelector("main [role=status]")?.scrollIntoView({block:"center"});say(full?"Your board holds eight options. Remove one to make room.":"Saved. Check only the work you want in your budget.");
   if(!full)offer([]);
 }
 function share(){
  const h=new URLSearchParams({compare:JSON.stringify(cards.map(c=>c.item))});
  ideas.forEach(v=>h.append("image",v));
  if(looks.length) h.set("cabinet",cabinet);
  const href=location.origin+location.pathname+"#"+h;
  url(href);
  if(navigator.share)void navigator.share({title:"My P5 project ideas",url:href}).catch(()=>{});
  else if(navigator.clipboard)void navigator.clipboard.writeText(href).then(()=>say("Link copied.")).catch(()=>{});
 }
 function request(){
   if(inbound.length){say("Add or dismiss the incoming options before continuing.");return}
   const selected=cards.filter(c=>c.include).map(c=>c.item);
   const first=selected[0]?.project||(repairs?"handyman":project)||(looks.length?"kitchen-cabinets":"");
   const routes:Record<string,[string,string]>={
    "custom-home":["custom-home","New custom home"],"bathroom-remodel":["bathroom-remodel","Bathroom remodel"],
    "kitchen-cabinets":["custom-cabinets","Custom cabinets or built-ins"],"cabinet-refresh":["custom-cabinets","Custom cabinets or built-ins"],
    "built-ins":["custom-cabinets","Custom cabinets or built-ins"],handyman:["handyman","Home repairs or handyman work"],
    adu:["adu","Accessory dwelling unit (ADU)"],"kitchen-remodel":["kitchen-remodel","Kitchen remodel"],addition:["home-addition","Home addition"],
    "bathroom-vanity":["","Bathroom vanity"],"basement-finish":["","Basement finishing"],"whole-home":["","Whole-home remodel"]
   };
   const [slug,label]=routes[first]||["","Something else, or I am not sure"];
   const path=slug?"/quote/"+slug:"/quote";
   const summary=[...selected.map(a=>title(a)+" · "+describe(a)),!selected.length&&FLOWS.find(f=>f.id===first)?.title,...cards.filter(c=>!c.include&&c.discuss).map(c=>"Discuss possible overlap · "+title(c.item)),repairs&&first!=="handyman"&&"Also discuss home repairs",...looks.map(x=>"Cabinet preference: "+x.label),note,...ideas].filter(Boolean).join("\n");
   if(summary.length>4000){say("Shorten the notes or uncheck an option before sending.");return}
   try{
     if(summary)sessionStorage.setItem("p5:quote-plan",JSON.stringify({at:Date.now(),path,project:label,summary}));
     location.assign(path+(summary?"#review-plan":""));
   }catch{say("Storage is unavailable. Copy your notes and use the direct quote link.")}
 }
 return <div className={s.board}>
  <header><div><small>P5 HOME CO &nbsp; / &nbsp; PROJECT PLANNER</small><h1>My Project</h1><p>Compare ideas, then choose what to send. {temporary?"Keep this tab open. Saving is unavailable.":"Plans stay in this browser for 30 days."}</p></div>{!inbound.length&&<button className={cards.length||note||ideas.length||looks.length?s.main:undefined} onClick={request}>Review quote request →</button>}</header>
  <div role="status" aria-live="polite">{message}</div>
  {!!looks.length&&<section aria-label="Saved cabinet designs">
    <h2>Your cabinet designs</h2>
    <p>These preferences go with your project. Compare the options below before requesting a quote.</p>
    {looks.map((look,i)=><div className={s.look} key={look.code}>
      <a href={look.href} target="_blank" rel="noreferrer">{look.label} ↗</a>
      <button type="button" aria-label={"Remove cabinet design "+(i+1)} onClick={()=>{
        saveCabinet(looks.filter(l=>l.code!==look.code).map(l=>l.code).join("|"));url("");say("Cabinet design removed.");
      }}>Remove</button>
    </div>)}
    <a className={s.main} href={"/estimator?project="+(cabinetProject(project)?project:"kitchen-cabinets")+cabinetFragment(cabinet)}>Estimate cabinetry</a>
  </section>}
  {!!inbound.length&&<section><h2>Review incoming choices</h2>{inbound.map((a,i)=><p key={i}><b>{title(a)}</b> · {describe(a)}</p>)}<button className={s.main} onClick={()=>add(inbound,!group)}>Add to my board</button> <button onClick={()=>{offer([]);grouped(false);if(group)repair(false)}}>Dismiss</button></section>}
  <div className={s.grid}><div>
  <section><h2>{cards.length?"Your options":"What are you planning?"}</h2>
  {repairs&&<div><b>Home repairs</b><p>Included for discussion. Add specific jobs for pricing.</p><a href="/estimator?project=handyman#repair-list">Choose repair tasks</a><button onClick={()=>repair(false)}>Remove repairs</button></div>}
  <div className={s.cards}>{cards.map(({item:a,include},i)=><article key={i}>
    <small>OPTION {i+1}</small><h3>{title(a)}</h3>
    <strong>{error?"Range unavailable":prices?display(prices.ranges[i]):"Calculating…"}</strong>
    <p>{describe(a)}</p>
    <label><input type="checkbox" checked={include} onChange={()=>set(cards.map((c,j)=>i===j?{...c,include:!c.include,discuss:false}:c))}/> Include in plan</label>
    {!include&&cards.some(c=>c.include&&overlaps(c.item.project,a.project))&&<p>May already be included. Check only for separate work.</p>}
    {!include&&<label><input type="checkbox" checked={!!cards[i].discuss} onChange={()=>set(cards.map((c,j)=>i===j?{...c,discuss:!c.discuss}:c))}/> Discuss without adding cost</label>}
    <a href={"/estimator?project="+a.project+"#design="+encodeURIComponent(JSON.stringify(a))+(cabinetProject(a.project)?cabinetFragment(cabinet,true):"")}>Adjust & estimate</a>
    <button onClick={()=>{set(cards.filter((_,j)=>i!==j));url("")}}>Remove</button>
  </article>)}</div>
  <label>Project type<select value={project} onChange={e=>select(e.target.value)}><option value="">Choose a project</option>{FLOWS.map(f=><option value={f.id} key={f.id}>{f.title}</option>)}</select></label>
  <div className={s.row}><a className={s.main} href={project?"/estimator?project="+project+(cabinetProject(project)?cabinetFragment(cabinet):""):"/estimator"+cabinetFragment(cabinet)}>Start an estimate</a>{project&&project!=="handyman"&&<button onClick={()=>add([build(project)])}>Add typical scope</button>}</div>
  <p>Typical scopes use starting assumptions. Adjust each option for your home. These ranges exclude property-specific findings.</p>
  </section>
  <section><h2>Explore your options</h2>
  <label>Planning tools<select value={topic} onChange={e=>{pick(+e.target.value);select(paths[+e.target.value-1]||"")}}>{topics.map((t,i)=><option key={i} value={i}>{t}</option>)}</select></label>
  <PlanTools chooseRoom={select} key={topic} topic={topic} budget={+budget} add={arr=>add(arr,true)} save={text=>{document.querySelector("main [role=status]")?.scrollIntoView({block:"center"});if(note.length+text.length>=1600){say("Make room in your notes first.");return}write([note,text].filter(Boolean).join("\n"));say("Added to project notes.")}}/>
  </section>
  </div><aside>
   <section><h2>Project budget</h2><label>Target ($)<input type="number" inputMode="numeric" min="0" value={budget} onChange={e=>limit(e.target.value)}/></label>
   <strong aria-live="polite">{total?display(total):included.length?error||prices?"Ask us to review the total":"Waiting for all ranges":"Check options to total them"}</strong>
   {duplicate&&<p role="alert">Check for duplicate work. This total treats both choices as separate projects.</p>}
   {total&&+budget>0&&<p>{total.high<=+budget?cash(+budget-total.high)+" left at the high end.":total.low>+budget?cash(total.low-Number(budget))+" over at the low end.":"Your target falls inside this range."}</p>}
   <p>Sum of separate estimates. Leave alternatives and overlapping work unchecked. Our team confirms shared costs.</p>
   <button className={s.main} onClick={request}>Discuss my plan</button>
   <a href={SCHEDULE_URL} target="_blank" rel="noreferrer">Book a 1-hour walkthrough ↗</a>
   <a href={PHONE_URL} target="_blank" rel="noreferrer">Book a 15-minute call ↗</a>
   <p>Choose 15 minutes for a call or an hour for a walkthrough. Confirm on the calendar.</p></section>
   <section><h2>Notes & inspiration</h2>
   <label>Included for your review before sending<textarea maxLength={1600} rows={4} value={note} onChange={e=>write(e.target.value)}/></label>
   <div className={s.cards}>{ideas.map(src=><button key={src} onClick={()=>{remember(ideas.filter(x=>x!==src));url("")}}><img alt="Saved inspiration" src={src}/>Remove</button>)}</div>
   <Documents/>
   {(!!cards.length||!!ideas.length||!!looks.length)&&<><button onClick={share}>Share options</button><p>Includes project choices, cabinet designs and inspiration only. Notes, budget, documents and contact details stay private.</p>{link&&<label>Copy link<input readOnly onFocus={e=>e.target.select()} value={link}/></label>}</>}
   <a href="/quote">Open a blank quote form</a>
   </section>
   </aside></div>
 </div>
}
function validImage(src:string){
 try{const u=new URL(src);return u.protocol==="https:"&&galleries.includes(u.host)&&!u.username&&!u.password&&!u.search&&!u.hash&&/^\/p5-studio\/assets\/[\w-]+\.webp$/.test(u.pathname)}catch{return false}
}
