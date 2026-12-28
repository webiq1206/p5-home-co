import {useRef,type ReactNode} from "react";
import {money,type Snapshot,type Forecast,type Move} from "./model.ts";
import {cashOf} from "./job-register.ts";
import {titles,bucket,type Bucket} from "./monthly-money.ts";
import type {Period,MapView} from "./map-reserves.ts";
import {reserveBalance} from "./reserve-summary.ts";
import {paymentOrigin} from "./cash-trail.ts";
import {stamp} from "./MapChart.tsx";
import "./statement-view.css";

type Props={
  row:Period;view:MapView;d:Snapshot;f:Forecast;preview:boolean;
  items:(rows:Move[])=>ReactNode;inspect:(id:number)=>void;navigate:(id:string)=>void;
};
const phases:Record<string,string>={planning:"Preconstruction",garage:"Garage",house:"House",change:"Change order",approved:"Change order"};
const signed=(n:number)=>(n>0?"+":"")+money(n);

// Match the job register. An issued job payment stays with the project even if
// its expense category is "sent". Never infer a split of a combined allowance.
function summarize(moves:Move[],jobs:Forecast["jobs"]){
  const names=new Map(jobs.map(j=>[j.id,j.name]));
  const work=new Map<string,{name:string;id?:number;moves:Move[]}>();
  const costs=new Map<Bucket,Map<string,Move[]>>();
  for(const m of moves){
    if(m.job||m.source==="Scenario job"||m.amount>0){
      const phase=phases[m.planPhase??m.progress?.phase??""];
      const key=m.job?m.job+"/"+(phase??""):m.source==="Scenario job"?
        m.id.slice(0,m.id.lastIndexOf(":"+m.kind+":")):"receipt/"+m.label;
      const name=m.job?[names.get(m.job)??"Unmatched project #"+m.job,phase].filter(Boolean).join(" · "):
        m.source==="Scenario job"?m.label+" · What if":m.label;
      const group=work.get(key)??{name,id:names.has(m.job)?m.job:undefined,moves:[]};
      group.moves.push(m);
      work.set(key,group);
    }else{
      const key=bucket(m);
      const lines=costs.get(key)??new Map<string,Move[]>();
      const entries=lines.get(m.label)??[];
      entries.push(m);
      lines.set(m.label,entries);
      costs.set(key,lines);
    }
  }
  const projects=Array.from(work,([key,g])=>({...g,key,...cashOf(g.moves)}));
  const categories=Array.from(costs,([key,lines])=>({
    key,lines:[...lines],total:cashOf([...lines.values()].flat()).outgoing
  }));
  return {projects,categories,projectCash:cashOf(projects.flatMap(p=>p.moves)),
    companyOut:categories.reduce((sum,g)=>sum+g.total,0)};
}

function Line({name,value}:{name:ReactNode;value:number|string}){
  return <div className="st-line"><span>{name}</span><b>{typeof value==="number"?money(value):value}</b></div>;
}

function Activity({row,view,d,items}:Pick<Props,"row"|"view"|"d"|"items">){
  const known=!!reserveBalance(d,view.days,row.end);
  const prior=view.days.findLast(p=>p.date<row.start);
  return row.points.map((p,i)=>{
    const before=i?row.points[i-1]:prior;
    const released=(before?.restricted??p.restricted)-p.restricted;
    const used=p.usedPlanTax;
    const isLow=known&&p.date===row.low.date;
    if(!p.incoming&&!p.outgoing&&!(known&&(p.budgetTax||p.budgetOperating||used))&&!released&&!isLow)return null;
    // Same ordering as the daily cash check. Show funded tax use separately
    // from its bank payment so the payment only changes the running total once.
    let bank=p.opening;
    function transaction(m:Move){
      bank+=m.amount;
      return <div className="st-transaction" key={m.id}>
        {items([m])}
        <div className="st-after"><span>{paymentOrigin(m)}</span><span>Bank after <b>{money(bank)}</b></span></div>
      </div>;
    }
    return <section className="st-day" key={p.date}>
      <h4><time dateTime={p.date}>{stamp(p.date)}</time><span>Opening bank {money(p.opening)}</span></h4>
      {released!==0&&<Line name={released>0?"Estimated hold release · no deposit":"New bank restriction"} value={signed(released)}/>}
      {p.items.filter(m=>m.amount<0).map(transaction)}
      {known&&used>0&&<Line name="Tax reserve applied to payments above" value={used}/>}
      {known&&p.budgetOperating>0&&<Line name="Operating reserve required" value={p.budgetOperating}/>}
      {known&&p.budgetTax>0&&<Line name="Tax reserve required" value={p.budgetTax}/>}
      {isLow&&<div className={"st-marker"+(p.short?" st-short":"")}>
        <Line name="Lowest cash after savings" value={p.outside}/>
        <small>{money(p.low)} in the bank{p.incoming>0?" before deposits":""}, less {money(p.plannedTax+p.plannedOperating)} in required reserves{p.restricted>0?" and "+money(p.restricted)+" on hold or awaiting a match":""}.</small>
      </div>}
      {p.items.filter(m=>m.amount>0).map(transaction)}
      <div className="st-end">
        <Line name="Closing bank" value={p.cash}/>
        {known&&<Line name="After savings and holds" value={p.cash-p.plannedTax-p.plannedOperating-p.restricted}/>}
      </div>
    </section>;
  });
}

export function StatementView({row,view,d,f,items,navigate,inspect,preview}:Props){
  const top=useRef<HTMLDivElement>(null),journal=useRef<HTMLHeadingElement>(null);
  const jump=(target:HTMLElement|null)=>{
    target?.focus({preventScroll:true});
    target?.scrollIntoView({block:"start",behavior:"instant"});
  };
  const moves=row.points.flatMap(p=>p.items.filter(m=>m.amount));
  const {projects,categories,projectCash,companyOut}=summarize(moves,f.jobs);
  const balance=reserveBalance(d,view.days,row.end);
  const prior=view.days.findLast(p=>p.date<row.start);
  const {low}=row,last=row.points.at(-1)!;
  const unverified=!balance||!d.connected||!d.fresh||view.available===null;
  if(!row.balanced||view.failures.length||!d.accounts.length||projectCash.incoming!==row.incoming||
    projectCash.outgoing+companyOut!==row.outgoing){
    return <div role="alert"><p>Check the bank balance and scheduled payments before using this breakdown.</p>
      <button type="button" onClick={()=>navigate("cash-checks")}>Check balances</button></div>;
  }
  const wide=[row.opening,row.incoming,row.outgoing,row.closing].some(n=>money(n).length>11);
  return <div className="md-sheet st-view">
    <div className={"st-figures"+(wide?" st-wide":"")} ref={top} tabIndex={-1}>
      <div><small>Opening bank</small><b>{money(row.opening)}</b></div>
      <div><small>Money in</small><b>{money(row.incoming)}</b></div>
      <div><small>Money out</small><b>{money(row.outgoing)}</b></div>
      <div><small>Closing bank</small><b>{money(row.closing)}</b></div>
    </div>
    {view.taxReview&&<p className="md-check">{view.taxReview}</p>}
    <Line name="Change in bank total" value={signed(row.net)}/>
    {balance&&<>
      <Line name="Operating reserve" value={-last.plannedOperating||0}/>
      <Line name="Tax savings" value={-last.plannedTax||0}/>
      <Line name="Holds and unmatched deposits" value={-last.restricted||0}/>
    </>}
    <div className="st-total"><Line name={balance&&balance.after<0?"Gap after required reserves":"Available operating cash"} value={balance?.after??"Check balances"}/></div>
    {balance&&<div className={"st-marker"+(low.short?" st-short":"")}>
      <Line name={<>Lowest cash after savings <time dateTime={low.date}>· {stamp(low.date)}</time></>} value={low.outside}/>
      <small>{low.incoming>0?"Before same-day deposits. ":""}{low.short?money(low.short)+" below "+
        (view.minimumSet?"the "+money(view.policy.minimum)+" minimum.":"$0."):
        view.minimumSet?"At or above the "+money(view.policy.minimum)+" minimum.":"No minimum is set."}</small>
    </div>}
    <small className="st-note">{preview||d.bankPreview?"Preview":"Forecast"} · {d.bankPreview?"Bank totals use your preview balance.":"Closing bank includes savings and holds."} {unverified?"Verify the figures before spending.":"Other commitments can reduce what you can spend."}</small>
    <div className="st-actions">
      <button type="button" onClick={()=>navigate("timing")}>Edit payments</button>
      <button type="button" className="mp-link" onClick={()=>jump(journal.current)}>Daily activity ↓</button>
    </div>
    <div className="st-columns">
      <section>
        <h3>Projects &amp; receipts</h3>
        {projects.length?<div className={"st-projects"+(wide?" st-wide":"")} role="table" aria-label="Project cash and other receipts">
          <div role="row" className="st-head"><span role="columnheader">Source</span><span role="columnheader">In</span><span role="columnheader">Out</span></div>
          {projects.map(p=><div role="row" key={p.key}>
            <span role="rowheader">{p.id!==undefined?<button type="button" onClick={()=>inspect(p.id!)}>{p.name} ›</button>:p.name}</span>
            <b role="cell"><small>In </small>{money(p.incoming)}</b><b role="cell"><small>Out </small>{money(p.outgoing)}</b>
          </div>)}
          <div role="row" className="st-total"><b role="rowheader">Total</b>
            <b role="cell"><small>In </small>{money(projectCash.incoming)}</b><b role="cell"><small>Out </small>{money(projectCash.outgoing)}</b>
          </div>
        </div>:<p>No project payments or other receipts scheduled.</p>}
      </section>
      <section>
        <h3>Company payments</h3>
        {categories.length?categories.map(({key,lines,total})=><div className="st-category" key={key}>
          {(lines.length>1||lines[0][0].toLowerCase()!==titles[key].toLowerCase())&&<h4>{titles[key]}</h4>}
          {lines.map(([name,entries])=><Line key={name} name={<>{name}
            {entries.length>1&&<small>{entries.length} payments{entries.every(m=>m.amount===entries[0].amount)?" of "+money(-entries[0].amount):""}</small>}</>} value={cashOf(entries).outgoing}/>)}
          {lines.length>1&&<Line name="Subtotal" value={total}/>}
        </div>):<p>No company payments scheduled.</p>}
        <div className="st-total"><Line name="Company total" value={companyOut}/></div>
        <button type="button" className="mp-link" onClick={()=>navigate("expenses")}>Review expenses</button>
      </section>
      <section>
        <h3>Savings</h3>
        <small>Each reserve reduces cash for bills, even when a transfer has to wait. Total bank cash stays the same.</small>
        {balance?<>{(["operating","tax"] as const).map(kind=>{
          const operating=kind==="operating";
          const start=operating?prior?.plannedOperating??balance.openingOperating:prior?.plannedTax??balance.openingTax;
          const added=operating?row.budgetOperating:row.budgetTax;
          const end=operating?last.plannedOperating:last.plannedTax,used=start+added-end;
          const goal=operating?view.operatingGoal:last.taxTarget;
          return <div key={kind} className="st-category">
            <h4>{operating?"Operating reserve":"Tax savings"}</h4>
            <Line name="Opening" value={start}/>
            <Line name="New this period" value={added}/>
            {used>0&&<Line name="Used for payments" value={-used}/>}
            <div className="st-total"><Line name="Required balance" value={end}/></div>
            <Line name={operating?"Full goal":"Estimated tax goal"} value={goal}/>
            <Line name="Covered by projected savings" value={last[kind]}/>
            <Line name="Still to fund by this date" value={end-last[kind]}/>
            {row.points.map(p=>{
              const why=operating?p.transfer?.operatingReason:p.transfer?.taxReason;
              const sent=operating?p.toOperating:p.toTax;
              return why?<small className="st-note" key={p.date}>{stamp(p.date)} · {sent?"Partial transfer of "+money(sent):"No transfer"}. {why}</small>:null;
            })}
          </div>;
        })}
        {last.restricted>0&&<Line name="Holds and unmatched deposits" value={last.restricted}/>}</>:
          <p role="alert">Savings balances need verification. Cash after savings is an estimate.</p>}
        <button type="button" className="mp-link" onClick={()=>navigate("reserves")}>Plan transfers</button>
      </section>
    </div>
    <div className="st-total">
      <Line name="Project costs" value={projectCash.outgoing}/>
      <Line name="Company payments" value={companyOut}/>
      <Line name="Money out" value={row.outgoing}/>
    </div>
    <h3 ref={journal} tabIndex={-1}>Daily activity</h3>
    <small>{moves.length?moves.length+" scheduled "+(moves.length===1?"entry":"entries")+". Payments come before same-day deposits. Select a row with an arrow to edit it.":"No deposits or payments scheduled."}</small>
    <Activity {...{row,view,d,items}}/>
    <div className="st-actions">
      <b>Closing bank · {money(row.closing)}</b>
      <button type="button" className="mp-link" onClick={()=>jump(top.current)}>Back to top ↑</button>
    </div>
  </div>;
}
