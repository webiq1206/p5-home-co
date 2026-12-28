import {useRef,useState} from "react";
import type {FinancialDetails} from "./sources.ts";
import {money,type Forecast,type Snapshot} from "./model.ts";
import {stamp} from "./MapChart.tsx";
import {MapLightbox} from "./MapLightbox.tsx";
import {priorInvoices} from "./map-prior.ts";
import "./map-prior.css";

type Props={raw:Snapshot;f:Forecast;documents?:FinancialDetails["documents"];range:{start:string;end:string}};
export function MapPrior({raw,f,documents,range}:Props){
 const [show,setShow]=useState(false);
 const trigger=useRef<HTMLButtonElement>(null);
 const close=()=>setShow(false);
 const h=priorInvoices(documents,raw.register,raw.today,range,f);
 const year=range.start.slice(0,4);
 const review=h.review||!raw.connected||!raw.fresh;
 const display=(n:number)=>review?"Check records":money(n);
 const period=range.start.endsWith("-01-01")?year:stamp(range.start)+" to "+stamp(range.end,true);
 return <>
  <button className="mh-open" type="button" ref={trigger} onClick={()=>setShow(true)} aria-haspopup="dialog">
   <span><strong>{h.year} invoices</strong><small>Already credited on jobs in the {year} forecast</small></span>
   <b>{display(h.byJob)} ›</b>
  </button>
  {show&&<MapLightbox id="map-prior-year" trigger={trigger} title={h.year+" invoices"} date={"Compared with "+period}
    backLabel="Back to Money Map" onBack={close} onClose={close}>
   <section className="mh-sheet">
    <section>
    <h3>What carried over?</h3>
    <p>Customers can pay before work starts. The {year} forecast counts only the money still expected during that period.</p>
    {review?<p className="mh-warning" role="status">QuickBooks history is incomplete or needs a fresh check. Credit totals are hidden until the records agree.</p>:
      <div className="mh-band"><span>Already credited on these jobs</span><b>{money(h.byJob)}</b></div>}
    <p>Credit equals the original invoice less what’s still owed, as of {stamp(raw.today,true)}. This can include adjustments. Check the bank for the date cash arrived.</p>
    {h.planned.map(j=><article key={j.job}>
     <h4>{j.name}</h4>
     <div><span>{h.year} invoice credits</span><b>{display(j.applied)}</b></div>
     <div><span>{year} money in</span><b>{money(j.incoming)}</b></div>
     <div><span>{year} job costs</span><b>{money(j.outgoing)}</b></div>
    </article>)}
    {!h.planned.length&&<p>No job payments are scheduled in this period.</p>}
    <p>Company costs appear separately in the Money Map. Selecting different projects leaves the invoices below unchanged.</p>
    </section>
    <section>
    <h3>{review?"Available":"All"} {h.year} invoices</h3>
    <p>Dates are invoice dates. Voided and zero total invoices are excluded. A credit already in the bank balance isn’t added again.</p>
    {h.invoices.map(i=><article key={i.id}>
     <h4>{i.name}</h4><small>{stamp(i.date,true)} · Invoice #{i.number||i.id.slice(8)}{!i.included?" · Outside this forecast period":""}</small>
     <div><span>Credited</span><b>{money(i.applied)}</b></div>
     <div><span>Still owed</span><b>{money(i.open)}</b></div>
    </article>)}
    {!review&&<><div><span>On scheduled jobs</span><b>{money(h.byJob)}</b></div>
     <div><span>Other jobs</span><b>{money(h.other)}</b></div>
     <div className="mh-band"><span>Total credited</span><b>{money(h.total)}</b></div></>}
    </section>
   </section>
  </MapLightbox>}
 </>;
}
