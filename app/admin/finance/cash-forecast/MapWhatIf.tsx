import {useId,useMemo,useState} from "react";
import {stamp} from "./MapChart.tsx";
import {emptyTest,testReceipts,whatIf,type TestInputs} from "./map-what-if.ts";
import {money,type Move,type Forecast,type Snapshot} from "./model.ts";
import type {MapView,Period} from "./map-reserves.ts";
import "./map-what-if.css";

type Props={view:MapView;annual:Period;f:Forecast;d:Snapshot;edit:()=>void};
const sign=(value:number)=>(value>0?"+":"")+money(value);
const color=(value:number)=>value<0?"mp-red":undefined;

export function MapWhatIf({view,annual,f,d,edit}:Props){
  const [input,set]=useState(emptyTest);
  const update=(key:keyof TestInputs,value:string)=>set(previous=>({...previous,[key]:value}));
  const message=useId();
  const receipts=useMemo(()=>testReceipts(f),[f]);
  const names=new Map(f.jobs.map(j=>[j.id,j.name]));
  const name=(m:Move)=>{
    const job=names.get(m.job);
    return job&&!m.label.includes(job)?job+" · "+m.label:m.label;
  };
  const result=useMemo(()=>whatIf(d,f,view,annual,input),[d,f,view,annual,input]);
  const validation=(key:keyof TestInputs)=>!result.ok&&result.field===key?
    {"aria-invalid":true,"aria-describedby":message} as const:{};
  const missing=input.receipt&&!receipts.some(m=>m.id===input.receipt);
  const year=annual.start.slice(0,4);
  const target=receipts.find(m=>m.id===input.receipt);
  return <section className="mw-test" aria-label="Test a cash flow change">
    <div className="mw-panel">
      <div className="mp-row">
        <h3>Delay or extra cost</h3>
        <button type="button" className="mp-link" onClick={()=>set(emptyTest)}>Reset test</button>
      </div>
      <div className="mw-fields">
        <div>
          <label>Delay in days
            <input type="text" inputMode="numeric" value={input.days} {...validation("days")}
              disabled={!receipts.length} onChange={e=>update("days",e.target.value)}
              onFocus={e=>e.currentTarget.select()}/>
          </label>
          <label>Which receipt?
            <select value={input.receipt} {...validation("receipt")} disabled={!receipts.length}
              onChange={e=>update("receipt",e.target.value)}>
              <option value="">{receipts.length?"All receipts":"None"}</option>
              {missing&&<option value={input.receipt}>No longer scheduled</option>}
              {receipts.map(m=><option key={m.id} value={m.id}>
                {stamp(m.date,true)} · {money(m.amount)} · {name(m)}
              </option>)}
            </select>
          </label>
        </div>
        <div>
          <label>Extra cost ($)
            <input inputMode="decimal" placeholder="Optional" value={input.dollars} {...validation("dollars")}
              onChange={e=>update("dollars",e.target.value)}/>
          </label>
          <label>Payment date
            <input type="date" value={input.date} min={f.start} max={f.end} {...validation("date")}
              onChange={e=>update("date",e.target.value)}/>
          </label>
        </div>
      </div>
      {!result.ok&&<p role="alert" id={message}>{result.message}</p>}
      {target&&<small>{name(target)} · {money(target.amount)} · {stamp(target.date,true)}
        {result.ok&&result.shifted.length>0?" → "+stamp(result.shifted[0].date,true):""}</small>}
      <small>{!target&&receipts.length>0?"Delays apply across all years. ":""}Bills and savings stay on schedule. Nothing is saved.</small>
    </div>
    {result.ok&&<>
      <div aria-live="polite" aria-atomic="true">
        {result.beyond.length>0&&<p className="mp-warning">{money(result.excluded)} in delayed receipts
          falls after {stamp(f.end,true)} and is excluded from this test.</p>}
        <div className="mw-summary">
          <h3>{stamp(annual.start)} to {stamp(annual.end,true)} · Cash after savings</h3>
          <div className="mw-pair">
            <div>Plan low<b className={color(result.annual.before.low)}>{money(result.annual.before.low)}</b>
              <small>{stamp(result.annual.before.lowDate,true)}</small></div>
            <div>Test low<b className={color(result.annual.after.low)}>{money(result.annual.after.low)}</b>
              <small>{stamp(result.annual.after.lowDate,true)}</small></div>
            <div>Plan closing<b className={color(result.annual.before.closing)}>{money(result.annual.before.closing)}</b></div>
            <div>Test closing<b className={color(result.annual.after.closing)}>{money(result.annual.after.closing)}</b></div>
            <div>Change in low<b className={color(result.annual.lowChange)}>{sign(result.annual.lowChange)}</b></div>
            <div>Change at close<b className={color(result.annual.closeChange)}>{sign(result.annual.closeChange)}</b></div>
          </div>
          {result.annual.after.first&&<small className="mp-red">
            {view.minimumSet?"First below your "+money(view.policy.minimum)+" minimum":"First below zero"} on {stamp(result.annual.after.first,true)}.
          </small>}
        </div>
      </div>
      {result.shifted.length>0&&<details className="mw-panel">
        <summary>Delayed receipts · {result.shifted.length} across all years</summary>
        {result.shifted.map(({move,date})=><div key={move.id} className="mp-metric">
          <span>{name(move)}<small>{stamp(move.date,true)} → {stamp(date,true)}
            {date>f.end?" · Beyond forecast":""}</small></span><b>{money(move.amount)}</b>
        </div>)}
      </details>}
      <div className="mw-months">
        <h3>{year} monthly results</h3>
        <small>Changes are measured against your plan. Bills count before same-day deposits. These estimates don’t tell you how much is safe to spend.</small>
        <div className="mw-row mw-heading"><span>Month</span><span>Test low</span><span>Test closing</span></div>
        {result.months.map(m=><div className="mw-row" key={m.start}>
          <b>{stamp(m.start).split(" ")[0]}{!m.start.endsWith("-01")&&<small>From {+m.start.slice(-2)}</small>}</b>
          <div><span>Test low</span><b className={color(m.after.low)}>{money(m.after.low)}</b>
            <small>{stamp(m.after.lowDate)}</small>
            <small className={color(m.lowChange)}>{m.lowChange?sign(m.lowChange):"No change"}</small></div>
          <div><span>Test closing</span><b className={color(m.after.closing)}>{money(m.after.closing)}</b>
            <small className={color(m.closeChange)}>{m.closeChange?sign(m.closeChange):"No change"}</small></div>
        </div>)}
      </div>
    </>}
    <div className="mp-row">
      <small>To change multiple payments, open the editor. Test changes won’t carry over.</small>
      <button type="button" onClick={edit}>Edit payments</button>
    </div>
  </section>;
}
