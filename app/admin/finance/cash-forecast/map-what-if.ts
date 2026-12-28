import {validDay} from "../margins/model.ts";
import {parseAmount} from "./batch-plan.ts";
import {reconcileMap} from "./map-reconciliation.ts";
import {endAvailable} from "./map-review.ts";
import {group,period,type MapView,type Period} from "./map-reserves.ts";
import {day,sum,type Forecast,type Move,type Snapshot} from "./model.ts";
import {clientReceipt} from "./receipt-delay.ts";

export type TestInputs={receipt:string;days:string;dollars:string;date:string};
export const emptyTest:TestInputs={receipt:"",days:"0",dollars:"",date:""};

// Only cash scheduled to arrive can move. Loans, transfers, holds, posted
// amounts and undated items don't become new customer receipts in a test.
export function testReceipts(f:Forecast){
  return f.events.filter(m=>m.date>=f.start&&m.date<=f.end&&!m.issuedOn&&
    !["Issued payment","Actual","Reserve hold"].includes(m.source)&&
    (clientReceipt(m)||(m.kind==="Other income"&&m.amount>0)));
}

function summarize(p:Period){
  return {low:p.low.outside,lowDate:p.low.date,first:p.first,closing:endAvailable(p)};
}

function compare(original:Period,trial:Period){
  const before=summarize(original),after=summarize(trial);
  return {start:original.start,end:original.end,before,after,
    lowChange:after.low-before.low,closeChange:after.closing-before.closing};
}

// Replay the final dated ledger. Freeze planned transfers and releases on
// their actual days so lower receipts cannot silently defer savings and
// soften the impact. Do not expose a stale CFO spending limit from this run.
export function whatIf(d:Snapshot,f:Forecast,view:MapView,annual:Period,input:TestInputs){
  const error=(message:string,field?:keyof TestInputs)=>({ok:false as const,message,field});
  const year=view.years.find(p=>p.start===annual.start&&p.end===annual.end);
  if(!year||!d.accounts.length||view.failures.length||reconcileMap(d,f,view).length)
    return error("Check the opening balance and forecast totals before running a test.");
  const delay=Number(input.days);
  if(!/^\d+$/.test(input.days)||delay>365)
    return error("Enter a whole number from 0 to 365 days.","days");
  let cost=0;
  if(input.dollars.trim()){
    try{cost=parseAmount(input.dollars)}
    catch{return error("Enter a positive dollar amount with up to two decimal places.","dollars")}
    if(!validDay(input.date)||input.date<f.start||input.date>f.end)
      return error("Choose a payment date from "+f.start+" to "+f.end+".","date");
  }
  const choices=testReceipts(f);
  const targets=new Set(choices.filter(m=>!input.receipt||m.id===input.receipt).map(m=>m.id));
  if(!targets.size&&(input.receipt||delay))
    return error("This receipt is no longer scheduled. Reset the test or choose another receipt.","receipt");

  const shifted:{move:Move;date:string}[]=[];
  const byDate=new Map<string,Move[]>(),events:Move[]=[];
  const add=(m:Move)=>{
    const list=byDate.get(m.date)??[];
    list.push(m);
    byDate.set(m.date,list);
    events.push(m);
  };
  for(const m of f.events){
    if(!m.amount||m.date<f.start||m.date>f.end)continue;
    if(delay&&targets.has(m.id)){
      const date=day(m.date,delay);
      shifted.push({move:m,date});
      if(date<=f.end)add({...m,date});
    }else add(m);
  }
  if(cost)add({date:input.date,amount:-cost,kind:"Other expense",label:"Extra payment",
    id:"temporary:what-if-cost",source:"What-if",job:0,estimated:true,simulation:true});

  let cash=d.bank,lowest=cash,lowDate=f.start;
  const days=view.days.map(p=>{
    const items=(byDate.get(p.date)??[]).sort((a,b)=>a.amount-b.amount);
    const incoming=sum(items.filter(m=>m.amount>0)),outgoing=-sum(items.filter(m=>m.amount<0));
    const opening=cash,low=opening-outgoing;
    cash=low+incoming;
    if(low<lowest){lowest=low;lowDate=p.date}
    const outside=low-p.plannedTax-p.plannedOperating-p.restricted;
    return {...p,items,opening,incoming,outgoing,cash,low,outside,short:Math.max(0,view.policy.minimum-outside)};
  });
  const trial={days,policy:view.policy,all:period(days),near:period(days.slice(0,90)),
    months:group(days,"month"),halves:group(days,"half"),years:group(days,"year")};
  const check=reconcileMap(d,{...f,events,days,cash,low:lowest,lowDate},trial);
  const beyond=shifted.filter(x=>x.date>f.end);
  const excluded=beyond.reduce((n,x)=>n+x.move.amount,0);
  if(check.length||trial.all.incoming+excluded!==view.all.incoming||
     trial.all.outgoing!==view.all.outgoing+cost||cash!==view.all.closing-cost-excluded)
    return error("The test payments don’t match the forecast. Reset the test and check the plan.");
  const months=trial.months.map((m,i)=>compare(view.months[i],m))
    .filter(m=>m.start>=year.start&&m.end<=year.end);
  return {ok:true as const,annual:compare(year,trial.years[view.years.indexOf(year)]),
    months,shifted,beyond,excluded,cost};
}
