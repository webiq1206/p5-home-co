import { saveGrowth } from "./actions.ts";
import { owners, tasks, choices, channels, names, destinations, dayPlus, type Effort } from "./plan.ts";
import PlaceForm from "./PlaceForm.tsx";
import type { Records } from "./store.ts";

export const showDay = (date:string) => new Date(date+"T12:00:00Z").toLocaleDateString("en-US",{month:"short",day:"numeric",timeZone:"UTC"});
export const dollars=(value:number|null)=> value===null?"Unknown":value.toLocaleString("en-US",{style:"currency",currency:"USD",maximumFractionDigits:2});
export type Context = { week:string; today:string; data:Records };

function Hidden({kind,week,revision}:{kind:string;week:string;revision?:number}){
  return <>
    <input type="hidden" name="kind" value={kind}/>
    <input type="hidden" name="week" value={week}/>
    <input type="hidden" name="revision" value={revision??0}/>
  </>;
}
function Owner({selected}:{selected:string}){
  return <label>Owner<select name="owner" defaultValue={selected}>{owners.map(o=><option key={o}>{o}</option>)}</select></label>;
}
function Save(){return <button type="submit" className="app-btn app-btn-primary">Save changes</button>}

export function WeekPlan({week,today,data}:Context){
  const count=tasks.filter(t=>(data.week.find(a=>a.item===t.key)?.progress??0)>=t.target).length;
  return <div className="growth-cols">
    <section className="app-card">
      <h2>Weekly priorities</h2>
      <p className="app-big">{count} of {tasks.length} goals met</p>
      <progress aria-label="Weekly goals met" max={tasks.length} value={count}/>
      <p>Update the total so far. Lead counts and sales come from P5 automatically.</p>
      {tasks.map(t=>{
        const row=data.week.find(r=>r.item===t.key);
        const due=dayPlus(week,t.day);
        const n=row?.progress??0;
        return <details key={t.key} className="growth-row">
          <summary><span>{t.label}<small>{row?.owner_name??t.owner} · {showDay(due)}{n<t.target&&due<today?" · Past target date":""}</small></span>
            <b className={n>=t.target?"growth-good":undefined}>{n} / {t.target}</b></summary>
          <p>{t.help}</p>
          <form key={row?.revision??0} action={saveGrowth}>
            <Hidden kind="activity" week={week} revision={row?.revision}/>
            <input type="hidden" name="item" value={t.key}/>
            <div className="growth-pair"><Owner selected={row?.owner_name??t.owner}/>
              <label>Weekly total<input name="progress" type="number" min="0" max="9999" required defaultValue={n}/></label>
            </div>
            <label>{t.key==="review"?"Decision and next step":"Next step or result"}<textarea name="note" rows={2} maxLength={450} defaultValue={row?.note} placeholder="No client details"/></label>
            <Save/>
          </form>
        </details>
      })}
    </section>
    <aside className="app-stack">
      <section className="app-card">
        <h2>Friday review</h2>
        <h3>What earned another week?</h3>
        <p>Enter costs in Results. Compare held visits and signed work. Check capacity before adding a route or another offer.</p>
        {data.prior.map(p=><div className="growth-row" key={p.monday}><strong>Week of {showDay(p.monday)} · {p.owner_name}</strong><p>{p.note}</p></div>)}
      </section>
      <section className="app-card"><h2>Choose one offer</h2>
        {[
          ["Handyman","Reserve nearby appointments for three-item repair lists. Confirm the scope and price with each owner."],
          ["Cabinets","Invite buyers to compare two redacted bids or ask a showroom to host an appliance-fit Q&A."],
          ["Remodeling","Offer a neighborhood layout workshop or follow up on a deferred remodel at the agreed time."],
          ["Construction","Ask a real estate agent to host a discussion about adding a bedroom versus moving."],
          ["ADUs","Compare an interior suite, conversion and detached unit. Verify the parcel before promising feasibility."],
        ].map(([name,tip])=><details key={name} className="growth-row"><summary>{name}</summary><p>{tip}</p></details>)}
      </section>
    </aside>
  </div>;
}

export function Placements({context,leads}:{context:Context;leads:Map<string,number>|null}){
  const {data,today}=context;
  const remaining=choices.filter(([id])=>!data.placements.some(p=>p.code===id));
  return <div className="growth-cols">
    <section className="app-card"><h2>Registered placements</h2>
      <p>Use the short link in new QR artwork. Counts show link opens and first-source leads for the selected week. Original direct QR codes can identify leads but bypass the open counter.</p>
      {!data.placements.length&&<p><strong>No placements registered yet.</strong> Start with a suggested code or create a new one.</p>}
      {data.placements.map(p=><details key={p.code} className="growth-row">
        <summary><span>{p.label} · {p.code.toUpperCase()}<small>{names[p.source]} · {p.owner_name} · {p.active?"Active":"Inactive"} · {p.active&&p.review_on<=today?"Review due":"Review"} {showDay(p.review_on)}</small></span>
          <span>{p.opens} opens<small>{leads?(leads.get(p.code)??0):"Unknown"} leads</small></span></summary>
        <label>Short link<input readOnly value={"https://p5homeco.com/r/p5/"+p.code}/></label>
        <p>{p.active?"Leads to "+destinations[p.slug]+".":"Inactive links lead to the general quote form without an open count."} Opens are requests, not unique people.</p>
        <PlaceForm key={p.revision} week={context.week} today={today} p={p}/>
      </details>)}
      <details className="growth-row"><summary>Add a placement</summary><PlaceForm week={context.week} today={today}/></details>
    </section>
    <aside className="app-card">
      <h2>Suggested codes</h2>
      <p>Confirm site permission and local rules. Test the destination and attribution before ordering. Review mail at 21 and 45 days.</p>
      {remaining.map(s=><details className="growth-row" key={s[0]}><summary>{s[3]} · {s[0].toUpperCase()}</summary><PlaceForm week={context.week} today={today} starter={s}/></details>)}
    </aside>
  </div>;
}

export function CostForm({week,channel,code,entry}:{week:string;channel?:string;code?:string;entry?:Effort}){
  return <form action={saveGrowth}>
    <Hidden kind="effort" week={week} revision={entry?.revision}/>
    {channel?<input type="hidden" name="channel" value={channel}/>:<label>Channel<select name="channel">{channels.map(n=><option key={n}>{n}</option>)}</select></label>}
    <input type="hidden" name="code" value={code??""}/>
    <div className="growth-pair growth-money">
      <label>Cash spend ($)<input name="cash" type="number" min="0" step="0.01" max="1000000" required defaultValue={entry?entry.spend_cents/100:undefined}/></label>
      <label>Minutes<input name="minutes" type="number" min="0" max="10080" required defaultValue={entry?.minutes}/></label>
      <label>Hourly cost ($)<input name="rate" type="number" min="0" step="0.01" max="10000" required defaultValue={entry?entry.rate_cents/100:125}/></label>
    </div>
    <p>Use weekly totals. Exclude time already billed to a project.</p><Save/>
  </form>;
}
