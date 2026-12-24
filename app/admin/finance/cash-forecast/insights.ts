import { day, periods, type Day, type Job, type Move, type views } from "./model.ts";

export type WindowUnit=typeof views[number];
export const percent=(n:number|null,total:number)=>
  n===null||total<=0?"Unknown":(n*100/total).toFixed(1)+"%";

export function cashWindow(days:Day[],from:string,through:string,unit:WindowUnit){
  const chosen=days.filter(d=>d.date>=from&&d.date<=through);
  if(!chosen.length)return null;
  const rows=periods(chosen,unit);
  const low=chosen.reduce((a,b)=>a.low<=b.low?a:b);
  const sum=(key:"incoming"|"outgoing")=>chosen.reduce((n,d)=>n+d[key],0);
  const incoming=sum("incoming"),outgoing=sum("outgoing"),close=chosen.at(-1)!.cash;
  const open=chosen[0].opening;
  return {rows,incoming,outgoing,open,close,low,net:incoming-outgoing,
    changeInHolds:open+incoming-outgoing-close,
    from:chosen[0].date,through:chosen.at(-1)!.date,
    week:Math.round(outgoing*7/chosen.length),month:Math.round(outgoing*365.25/(12*chosen.length))};
}

// Use ratios of totals, never an average of individual project percentages.
export function performance(jobs:Job[]){
  const add=(fn:(j:Job)=>number)=>jobs.reduce((n,j)=>n+fn(j),0);
  const price=add(j=>j.contract+j.approved),actual=add(j=>j.actual),earned=add(j=>j.earned);
  const known=jobs.length>0 && jobs.every(j=>j.budget>0 && j.gross!==null);
  const budget=known?add(j=>j.budget):null;
  const complete=known?actual+add(j=>j.remaining):null;
  return {price,actual,earned,budget,complete,
    sold:price-actual,earnedProfit:earned-actual,
    variance:budget===null?null:budget-actual,
    forecast:complete===null?null:price-complete,
    due:add(j=>j.open),received:add(j=>j.collected),committed:add(j=>j.committed)};
}

// With additional revenue x at margin m, net + m*x must cover target*(revenue+x).
export function revenueGoal(fixed:number,margin:number,target:number,revenue:number,net:number){
  if(![fixed,margin,target,revenue,net].every(Number.isFinite)||margin<=0||margin>100||target<0||target>100||fixed<0||revenue<0)return null;
  const m=Math.round(margin*100),t=Math.round(target*100);
  if(!m)return null;
  const gap=BigInt(revenue)*BigInt(t)-BigInt(net)*BigInt(10000);
  const roundUp=(a:bigint,b:number)=>Number((a+BigInt(b)-BigInt(1))/BigInt(b));
  return {breakEven:roundUp(BigInt(fixed)*BigInt(10000),m),additional:gap<=BigInt(0)?0:m<=t?null:roundUp(gap,m-t)};
}

// Same-day, same-party coincidences are review leads only. Never delete transactions.
export function possibleDuplicates(actuals:Move[]){
  const seen=new Map<string,Set<string>>();
  for(const a of actuals){
    if(!a.party?.trim()||!a.amount)continue;
    const key=[a.date,a.kind,a.amount,a.job,a.party.trim().toLowerCase()].join("|");
    const ids=seen.get(key)??new Set<string>();
    ids.add(a.id);seen.set(key,ids);
  }
  return new Set(Array.from(seen.values()).flatMap(v=>v.size>1?[...v]:[]));
}

export type Tracker={jobs?:TrackerJob[];readAt:string;days:Day[];url:string;cash:number;cards:number;held:number;unknown:number};
function numeric(row:unknown[],col:number){
  const value=row[col];
  if(typeof value!=="number"||!Number.isFinite(value)||!Number.isSafeInteger(Math.round(value*100)))throw Error("Incomplete source");
  return Math.round(value*100);
}

// Daily B:L, project hold register P:T, Overview C9:C12. A reserve release is not a receipt.
export function trackerDays(rows:unknown[][],flows:unknown[][],start:unknown[][]){
  if(!rows.length||flows.length!==rows.length||start.length!==4)throw Error("Incomplete horizon");
  let hold=numeric(start[3],0),previous=numeric(start[1],0)-hold,priorDate="";
  return rows.map((row,i):Day=>{
    const flow=flows[i];
    const [serial,opening,other,draw,extra,bills,overhead,advance,locked,low,cash]=
      Array.from({length:11},(_,c)=>numeric(row,c));
    const date=day("1899-12-30",serial/100);
    const incoming=other+draw+extra,outgoing=bills+overhead+advance;
    const next=numeric(flow,1);
    if(serial%100!==0 || (priorDate&&date!==day(priorDate,1)) || previous!==opening ||
       Math.abs(opening+incoming-outgoing-locked+hold-next-cash)>1 ||
       Math.abs(opening-outgoing+numeric(flow,0)-numeric(flow,4)-low)>1)throw Error("Tracker rollforward mismatch");
    hold=next;previous=cash;priorDate=date;
    const parts=[other,draw,extra,-bills,-overhead,-advance];
    const labels=["Customer receipts","Lender draws to P5","Other receipts","Bills and jobs","Overhead and payroll","P5 advances"];
    const items=parts.map((amount,k)=>({date,amount,id:"sheet:"+date+":"+k,job:0,label:labels[k],kind:labels[k],source:"Tracker",estimated:true})).filter(v=>v.amount);
    return {opening,date,incoming,outgoing,low,cash,lowDate:date,items};
  });
}

export type TrackerJob={
  name:string;project:string;note:string;price:number|null;budget:number|null;reported:number|null;spent:number|null;
  lines:{code:string;label:string;price:number|null;budget:number|null;actual:number|null;basis:string;item:string;status:string}[]
};
export function trackerProjects(jobs:unknown[][],items:unknown[][]):TrackerJob[]{
  const str=(v:unknown)=>typeof v==="string"?v.trim():"";
  const amount=(r:unknown[],i:number)=>typeof r[i]==="number"?numeric(r,i):null;
  return jobs.filter(j=>str(j[0])).map(j=>{
    const name=str(j[0]);
    const project=str(j[9]).match(/^QBO\s*\/\s*(\d+)$/)?.[1]??"";
    const lines=items.filter(l=>str(l[0])===name).map(l=>({
      code:str(l[1]),label:str(l[2]),price:amount(l,3),budget:amount(l,4),actual:amount(l,5),
      item:str(l[12]),basis:str(l[17]),status:str(l[18])
    }));
    return {name,project,note:str(j[8]),price:amount(j,3),budget:amount(j,4),reported:amount(j,6),spent:amount(j,10),lines};
  });
}
