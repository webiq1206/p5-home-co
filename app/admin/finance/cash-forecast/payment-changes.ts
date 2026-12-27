import {canMove, incoming, parseAmount, type BatchRow} from "./batch-plan.ts";
import {protectedMove} from "./matching.ts";
import {lockedChange} from "./period-lock.ts";
import {blank,cadences,day,kinds,money,plan,recurring,
  type Book,type Change,type Entry,type Forecast,type Mode,type Move,type Scenario,type Snapshot} from "./model.ts";
import {validDay} from "../margins/model.ts";

export type PaymentEdit={id:string;dollars:string;date:string;remove:boolean};
export type PaymentDraft={id:string;added:BatchRow[];edits:PaymentEdit[]};
export type PaymentRow={m:Move;pending:boolean;removed:boolean;fixed:boolean};

function check(ok:unknown,message:string):asserts ok {
  if(!ok)throw new Error(message);
}
const dollars=(amount:number)=>(Math.abs(amount)/100).toFixed(2);
export const originalEdit=({m,removed}:PaymentRow):PaymentEdit=>({id:m.id,dollars:dollars(m.amount),date:m.date,remove:removed});
const calendar=new Intl.DateTimeFormat("en-US",{month:"short",day:"numeric",year:"numeric",timeZone:"UTC"});
export const dateText=(date:string)=>validDay(date)?calendar.format(new Date(date+"T12:00Z")):"Date needed";

function verifyDate(date:string,f:Forecast){
  check(validDay(date)&&date>=f.start&&date<=f.end,
    "Choose a date from "+dateText(f.start)+" through "+dateText(f.end)+".");
  return date;
}

// Work only with outstanding payments. A partial settlement, a payment already
// issued, and either half of an existing split must keep their original links.
export function paymentRows(f:Forecast,book:Book,scenario?:Scenario){
  const split=new Set([...f.events,...f.pending,...f.removed].map(m=>m.splitOf));
  const matched=new Set(f.matches.map(r=>r.planned.id));
  for(const row of f.payLedger)if(row.posted||row.covered)matched.add("payday:"+row.date);
  const prior=new Map([...book.base.changes,...scenario?.changes??[]].map(c=>[c.id,c]));
  const rows:PaymentRow[]=[];
  function add(m:Move,pending=false,removed=false){
    if(!canMove(m)||!m.amount||m.id.length>140||split.has(m.id)||matched.has(m.id)||
      ["Pay review","Possible duplicate","Transfer"].includes(m.source)||m.kind==="Transfer"||
      (m.job&&!f.selected.has(m.job)&&!protectedMove(m)))return;
    const fixed=protectedMove(m)||m.source==="QuickBooks schedule"||!!m.documentKey||
      (!m.estimated&&!m.simulation&&m.source!=="Milestone");
    if(removed){
      const change=prior.get(m.id);
      if(fixed||!change?.skip)return;
      m={...m,amount:change.amount??m.amount,date:change.date||m.date};
    }
    if(m.date&&m.date<f.start)return;
    rows.push({m,pending,removed,fixed});
  }
  for(const m of f.events)add(m);
  for(const m of f.pending)add(m,true);
  for(const m of f.removed)add(m,false,true);
  return rows.sort((a,b)=>Number(a.removed)-Number(b.removed)||a.m.date.localeCompare(b.m.date));
}

export function moveTogether(f:Forecast,entries:PaymentEdit[],destination:{date:string}|{days:number}){
  check(entries.length>0,"Select at least one payment.");
  if("days" in destination)check(Number.isInteger(destination.days)&&Math.abs(destination.days)<=1126&&destination.days!==0,
    "Enter the number of days to move the payments.");
  return entries.map(e=>{
    check(!e.remove,"Restore removed payments before rescheduling them.");
    if("days" in destination)check(validDay(e.date),"Choose one date for payments without a scheduled date.");
    const date=verifyDate("date" in destination?destination.date:day(e.date,destination.days),f);
    return {...e,date};
  });
}

function signature(m:Move){
  return JSON.stringify([m.job,m.date,m.amount,m.label.trim().toLowerCase().replace(/\s+/g," ")]);
}

function impact(before:Forecast,after:Forecast){
  let first:undefined|{date:string;change:number;balance:number};
  for(const [i,row] of after.days.entries()){
    const change=row.cash-before.days[i].cash;
    if(change){first={date:row.date,change,balance:row.cash};break}
  }
  return {first,end:after.end,closing:after.cash,change:after.cash-before.cash,low:after.low,when:after.lowDate};
}

// Forecast-only transaction. Rebuild the whole result once, then check every
// requested edit. Never write a partial group or modify the operating book.
export function paymentPreview(d:Snapshot,book:Book,current:Scenario|undefined,draft:PaymentDraft,
  mode:Mode="Expected",before=plan(d,book,"Expected",current)){
  check(!current||current.id!==book.base.id,"Use a separate preview for these payments.");
  const target=current??blank("Payment changes",draft.id);
  check(current||book.cases.length<24,"Remove an unused preview before creating another.");
  const available=new Map(paymentRows(before,book,current).map(row=>[row.m.id,row]));
  const prior=new Map([...book.base.changes,...target.changes].map(c=>[c.id,c]));
  const changes=new Map(target.changes.map(c=>[c.id,c]));
  const requested=new Map<string,Change>();
  for(const edit of draft.edits){
    const item=available.get(edit.id);
    check(item,"A payment is no longer editable. Reopen the list to review it.");
    const {m,fixed}=item;
    check(!requested.has(m.id),"A payment was selected more than once.");
    const old=prior.get(m.id);
    const change:Change={...old,id:m.id,date:old?.date??"",skip:edit.remove};
    if(edit.remove)check(!fixed,"A confirmed bill or invoice cannot be removed.");
    else{
      const amount=parseAmount(edit.dollars)*Math.sign(m.amount);
      verifyDate(edit.date,before);
      if(edit.date!==m.date||item.pending)change.date=edit.date;
      if(amount!==m.amount){
        check(!fixed,"The amount is fixed. Only the expected payment date can change.");
        change.amount=amount;
      }
      if(!item.removed&&!item.pending&&amount===m.amount&&edit.date===m.date)continue;
    }
    requested.set(m.id,change);
    changes.set(m.id,change);
  }
  check(requested.size+draft.added.length,"Change a date or amount to see the impact.");
  check(changes.size<=500&&target.entries.length+draft.added.length<=300,"Use fewer changes in this preview.");
  const added:Entry[]=draft.added.map(row=>{
    check(row.label.trim()&&row.label.trim().length<=120,"Add a short payment name.");
    check(kinds.some(k=>k===row.kind)&&cadences.includes(row.repeat),"Choose a payment type and frequency.");
    check(!row.job||before.selected.has(row.job),"Include this project in your forecast before adding a payment.");
    const date=verifyDate(row.date,before);
    const end=row.repeat==="Once"?"":row.end;
    if(end)check(verifyDate(end,before)>=date,"The last date cannot come before the first.");
    return {id:row.id,label:row.label.trim(),date,kind:row.kind,job:row.job,amount:parseAmount(row.dollars)*(incoming(row.kind)?1:-1),
      repeat:row.repeat,end,estimated:true,included:false};
  });
  const next:Scenario={...target,entries:[...target.entries,...added],changes:[...changes.values()]};
  const cases=[...book.cases.filter(s=>s.id!==current?.id),next];
  const updated={...book,cases};
  const ids=[book.base,...cases].flatMap(s=>[s.id,...s.entries.map(e=>e.id),...s.trialJobs?.map(j=>j.id)??[]]);
  check(new Set(ids).size===ids.length&&ids.every(id=>/^[a-zA-Z0-9:-]{1,80}$/.test(id)),"A payment identifier is already in use. Reopen the editor.");
  check(JSON.stringify(updated).length<=350000,"Use a smaller group of changes.");
  const lock=lockedChange(book,updated,d.today);
  check(!lock,lock??"");
  const after=plan(d,book,"Expected",next);
  const result=new Map(after.events.map(m=>[m.id,m]));
  const changed=new Set<string>();
  for(const [id,change] of requested){
    const m=available.get(id)!.m;
    const found=result.get(id);
    if(change.skip)check(!found&&after.removed.some(r=>r.id===id),"This payment cannot be removed separately.");
    else check(found&&found.date===(change.date||m.date)&&found.amount===(change.amount??m.amount),
        "Check "+m.label+". The amount or date conflicts with another payment or the project balance.");
    changed.add(id);
  }
  for(const entry of added){
    const series=recurring({...entry,source:"What-if"},before.start,before.end);
    check(series.length,"No scheduled payment fits these dates for "+entry.label+".");
    for(const row of series){
      const found=result.get(row.id);
      check(found?.simulation&&!found.splitOf&&found.date===row.date&&found.amount===row.amount,
        entry.label+" could not be added separately. Review the amount and any existing installments.");
      changed.add(row.id);
    }
  }
  const seen=new Set<string>();
  let adjusted=false;
  for(const m of before.events){
    if(changed.has(m.id))continue;
    const remaining=result.get(m.id);
    check(remaining||m.source==="Allowance"||m.source==="Job budget",
      "This would also remove "+m.label+". Check the remaining project balance or adjust both payments.");
    if(!remaining||remaining.amount!==m.amount||remaining.date!==m.date)adjusted=true;
  }
  for(const m of after.events)if(!changed.has(m.id))seen.add(signature(m));
  for(const m of after.events)if(changed.has(m.id)){
    check(!seen.has(signature(m)),"This looks like a duplicate of "+m.label+" on "+dateText(m.date)+" for "+money(m.amount)+".");
    seen.add(signature(m));
  }
  const view=mode==="Expected"?after:plan(d,book,mode,next);
  if(view!==after){
    const visible=new Set(view.events.map(m=>m.id));
    for(const id of changed)if(result.has(id))check(visible.has(id),"The selected outlook moves a payment beyond the forecast. Choose an earlier date.");
  }
  const priorView=mode==="Expected"?before:plan(d,book,mode,current);
  return {next,adjusted,impact:impact(priorView,view),warning:view.errors.find(e=>!priorView.errors.includes(e))};
}
