import {useState} from "react";
import {money,type Book,type Scenario} from "./model.ts";
import type {MapView,ReservePlan} from "./map-reserves.ts";
import {readMoney} from "./statement.ts";

type Props={returnToForm:()=>void;view:MapView;book:Book;scenario?:Scenario;apply:(b:Book)=>void;update:(s:Partial<Scenario>)=>void};
const dollars=(v?:number)=>v==null?"":(v/100).toFixed(2);
export default function ReservePlanner({view,book,scenario,apply,update,returnToForm}:Props){
  const {policy:p,days}=view;
  const due=days.filter(v=>v.due);
  const [start,select]=useState(due[0].date);
  const [end,until]=useState(start);
  const row=due.find(v=>v.date===start)??due[0];
  const [err,error]=useState("");
  const [viewMode,show]=useState("Transfers");
  const [year,choose]=useState(start.slice(0,4));
  const next=due.find(v=>v.date>end&&(v.toOperating||v.toTax));
  const caught=due.find(v=>v.date>end&&!v.taxGap&&!v.opGap);
  const change=(v:ReservePlan)=>{
    error("");
    if(scenario)update({reservePlan:v});
    else{
      const {minimum,...rest}=v;
      apply({...book,rules:{...book.rules,minimum},base:{...book.base,reservePlan:rest}});
    }
  };
  const at=(date:string)=>{select(date);until(date);choose(date.slice(0,4));error("")};
  return <section className="mp-reserves">
    <div className="mp-options-row">{["Transfers","Settings","Schedule"].map(v=><button key={v} aria-pressed={viewMode===v} onClick={()=>{show(v);error("")}}>{v}</button>)}</div>
    {err&&viewMode==="Settings"&&<p role="alert">{err}</p>}
    <div hidden={viewMode!=="Settings"}>
    <form key={JSON.stringify(p)} onSubmit={e=>{
      e.preventDefault();
      const form=new FormData(e.currentTarget);
      const minimum=readMoney(String(form.get("min")));
      if(minimum===null||minimum<0||minimum>1e11)return error("Enter a valid minimum in dollars.");
      change({...p,minimum,lookAhead:Number(form.get("days")),priority:form.get("priority")==="Tax"?"Tax":"Operating"});
    }}>
    <div className="mp-fields">
      <label>Minimum outside reserves ($)<input name="min" inputMode="decimal" defaultValue={dollars(scenario?.reservePlan?.minimum??book.rules.minimum??book.base.reservePlan?.minimum)} required/></label>
      <label>Look ahead (days)<input name="days" type="number" min={1} max={365} required defaultValue={p.lookAhead}/></label>
      <label>Fund first<select name="priority" defaultValue={p.priority}><option>Tax</option><option>Operating</option></select></label>
      <button>Preview settings</button>
    </div></form>
    <p>Operating target {money(book.rules.reserve??days.at(-1)!.operatingTarget)}. The tax target uses the Finance provision. Review the targets in Plan settings.</p>
    </div>
    <div hidden={viewMode!=="Transfers"}>
    <form key={start+JSON.stringify(row.cap)} onSubmit={e=>{
      e.preventDefault();
      const form=new FormData(e.currentTarget);
      const entries=["tax","operating"].map(key=>{const str=String(form.get(key)).trim();return str?readMoney(str):undefined});
      if(entries.some(n=>n===null||n!==undefined&&(n<0||n>1e11)))return error("Enter $0 to $1 billion, or clear.");
      // Normalize overrides per transfer day. Splitting a range keeps earlier
      // dates unchanged and allows a later return to Auto.
      const caps=p.caps.filter(c=>c.end<days[0].date||c.date>days.at(-1)!.date);
      const [tax,operating]=entries;
      for(const point of due){
        const cap=point.date>=start&&point.date<=end?{tax:tax??undefined,operating:operating??undefined}:point.cap;
        if(cap.tax!==undefined||cap.operating!==undefined)caps.push({date:point.date,end:point.date,...cap});
      }
      change({...p,caps});
    }}>
    {err?<small role="alert">{err}</small>:<small>Blank for Auto. Use 0 to pause.</small>}
    <div className="mp-fields">
      <label>From<select value={start} onChange={e=>at(e.target.value)}>{due.map(v=><option key={v.date}>{v.date}</option>)}</select></label>
      <label>Through<select value={end} onChange={e=>until(e.target.value)}>{due.filter(v=>v.date>=start).map(v=><option key={v.date}>{v.date}</option>)}</select></label>
      <label>Tax cap ($)<input name="tax" placeholder="Auto" defaultValue={dollars(row.cap.tax)} inputMode="decimal"/></label>
      <label>Operating cap ($)<input name="operating" placeholder="Auto" defaultValue={dollars(row.cap.operating)} inputMode="decimal"/></label>
    </div>
    <div className="cp-actions"><button className="cp-primary">Preview transfers</button></div>
    </form>
    </div>
    <p aria-live="polite">After {end}, {next?"the next projected transfer is "+money(next.toTax+next.toOperating)+" on "+next.date+".":"there is no room for a further transfer under these rules."} {caught?"Both targets are covered on "+caught.date+".":"Both targets are not fully covered together in the remaining plan."}</p>
    <details><summary>How transfers work</summary><p>Test transfers after bills with {p.lookAhead} days of coverage. Cash between P5 accounts stays in the bank. Pausing a transfer never changes tax due.</p></details>
    {viewMode==="Schedule"&&<>
    <div className="cp-actions">{view.years.map(y=><button key={y.start} aria-pressed={year===y.start.slice(0,4)} onClick={()=>choose(y.start.slice(0,4))}>{y.start.slice(0,4)}</button>)}</div>
    {due.filter(v=>v.date.startsWith(year)).map(v=><button key={v.date} className="mp-limit" onClick={()=>{at(v.date);show("Transfers");returnToForm()}}>
      <b>{v.date}</b><span>Tax {money(v.toTax)}<small>Still needed {money(v.taxGap)}</small></span>
      <span>Operating {money(v.toOperating)}<small>Still needed {money(v.opGap)}</small></span>
      <span>{!v.covered?"Check coverage":v.short?"Below minimum":v.cap.tax===0&&v.cap.operating===0?"Paused":v.cap.tax!==undefined||v.cap.operating!==undefined?"Limited":"Auto"}</span>
    </button>)}
    </>}
  </section>;
}
