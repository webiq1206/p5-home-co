import {between,day,money,spread,type Book,type Change,type Job,type Mode,type Move,type Scenario,type Snapshot} from "./model.ts";
import {protectedMove} from "./matching.ts";
import type {Allowance} from "./cost-rules.ts";
import type {Allocation,Planning} from "./planning-schema.ts";
export type {Allocation,PaySplit,ExpenseChange,Planning} from "./planning-schema.ts";

const active=(when:string,x:{from:string;to?:string})=>x.from<=when&&(!x.to||x.to>=when);
export const ownerPaySplit=(date:string,base:Planning,scenario?:Planning)=>
  scenario?.paySplits?.findLast(x=>active(date,x))??base.paySplits?.findLast(x=>active(date,x));
export const expenseAmount=(id:string,date:string,base:Planning,scenario?:Planning)=>{
  const applies=(x:{id:string;from:string;to?:string})=>x.id===id&&active(date,x);
  return (scenario?.expenses?.findLast(applies)??base.expenses?.findLast(applies))?.amount;
};

// Plan edits target logical lines, not amounts. Never change a real bill,
// commitment, signed receipt or payment already sent.
export function expenseOverride(m:Move,base:Planning,scenario?:Planning):Move[] {
  if(m.amount>=0||m.issuedOn||protectedMove(m)||!["Operating plan","What-if","Registry","QuickBooks schedule"].includes(m.source))return [m];
  const key=m.id.replace(/@\d{4}-\d{2}-\d{2}$/,"");
  const amount=expenseAmount(key,m.date,base,scenario);
  if(amount===undefined)return [m];
  return amount?[{...m,amount:-amount}]:[];
}
export function plannedAllowances(rows:Allowance[],cursor:string,base:Planning,scenario?:Planning) {
  if(!base.expenses?.length&&!scenario?.expenses?.length)return rows;
  return rows.map(r=>{
    if(r.kind==="Owner pay")return r;
    const amount=expenseAmount("pool:"+r.kind,cursor,base,scenario);
    return amount===undefined?r:{...r,amount};
  });
}

export function allocationTotals(a:Pick<Allocation,"price"|"margin"|"labor"|"fixed">) {
  const outside=a.fixed??a.price-Math.round(a.price*a.margin/100)-a.labor;
  const profit=a.price-outside-a.labor;
  return {outside,profit,combined:a.price-outside,margin:a.price?profit*100/a.price:null};
}

export function effectiveAllocation(job:number,phase:string,base:Planning,scenario?:Planning) {
  const match=(a:Allocation)=>a.job===job&&a.phase===phase;
  return scenario?.allocations?.find(match)??base.allocations?.find(match);
}
export const phaseOf=(m:Move)=>{
  const phase=m.progress?.phase??m.planPhase??"base";
  return ["garage","house","planning","change"].includes(phase)?phase:"base";
};
export function phaseBudget(j:Job,phase:string){
  if(phase==="base"){
    if(j.progressBasis==="advance")return;
    const price=j.contract+j.approved;
    const labor=j.incomePlan?.office??j.officePlan?.total??j.laborRemaining??0;
    const outside=j.incomePlan?j.incomePlan.cost-labor:j.budget>0?j.budget-labor:null;
    return {price,labor,outside,start:j.start,finish:j.finish};
  }
  const parts=j.phasePlans?.filter(p=>p.phase===phase);
  if(!parts?.length)return;
  return {price:parts.reduce((n,p)=>n+p.revenue,0),labor:parts.reduce((n,p)=>n+p.office,0),
    outside:parts.reduce((n,p)=>n+p.direct,0),start:parts.map(p=>p.start).sort()[0],finish:parts.map(p=>p.finish).sort().at(-1)!};
}

// Capture the unedited cost basis, including the source of the amount.
// A refresh at the same price can still change labor, outside costs or both.
export function allocationSource(j:Job,phase:string){
  const plan=phaseBudget(j,phase);
  if(!plan)return;
  const live=phase==="base"?!!j.liveCost:
    (phase==="garage"||phase==="house")&&j.constructionPlan?.source==="qbo";
  return {budget:phase==="base"?j.budget:plan.labor+(plan.outside??0),
    live,outside:plan.outside,labor:plan.labor};
}
export function allocationMatches(j:Job,a:Allocation){
  const saved=a.sourceBudget,current=allocationSource(j,a.phase);
  if(!current)return false;
  // Older drafts have no source amounts. They cannot override a verified
  // provider budget until reviewed and saved against the current figures.
  return saved?saved.budget===current.budget&&saved.live===current.live&&
    saved.outside===current.outside&&saved.labor===current.labor:!current.live;
}

// Move linked phase estimates in proportion to their original dates.
// Invoices, commitments, issued payments, holdbacks and pinned dates stay put.
export function shiftEstimate(m:Move,jobs:Job[],base:Planning,scenario:Planning|undefined,edits:Map<string,Change>):Move {
  if(m.source!=="Progress plan"||!m.date||m.issuedOn||protectedMove(m)||edits.get(m.id)?.date)return m;
  const phase=phaseOf(m);
  if(phase==="base"||phase==="planning")return m;
  const a=effectiveAllocation(m.job,phase,base,scenario);
  if(!a?.start||!a.finish)return m;
  const job=jobs.find(j=>j.id===m.job),prior=job&&phaseBudget(job,phase);
  if(!prior||prior.price!==a.price||m.date<prior.start||m.date>prior.finish)return m;
  const span=between(prior.start,prior.finish);
  return {...m,date:span>0?day(a.start,Math.round(between(prior.start,m.date)*between(a.start,a.finish)/span)):a.start};
}

// Only apply new amounts to forecast estimates, after matching transactions,
// never by inserting the entire estimate as additional cash. An override is
// bound to its source price, so a revised contract must be reviewed first.
export function applyJobPlanning(d:Snapshot,b:Book,scenario:Scenario|undefined,mode:Mode,jobs:Job[],selected:Set<number>,
  events:Move[],errors:string[],end:string,push:(move:Move)=>void) {
  const changes=new Map([...b.base.changes,...scenario?.changes??[]].map(c=>[c.id,c]));
  const plans=new Map([...(b.base.allocations??[]),...scenario?.allocations??[]].map(a=>[a.job+":"+a.phase,a]));
  const costsRate=100+(scenario?.overrun??b.base.overrun??0)+(mode==="Expected"?0:mode==="Conservative"?b.rules.overrun:-b.rules.savings);
  for(const a of plans.values()) {
    const job=jobs.find(j=>j.id===a.job);
    if(!job){errors.push("An edited project is missing. Check the job link.");continue}
    if(!selected.has(a.job))continue;
    const current=phaseBudget(job,a.phase);
    const warn=(message:string)=>errors.push(job.name+" · "+message);
    if(!current||a.price!==current.price){warn("Job price or phase changed. Check the planning allocation.");continue}
    if(!allocationMatches(job,a)){
      warn("The saved margin and labor assumptions no longer match the source budget. Using current costs. Review the job to reapply them.");
      continue;
    }
    const main=a.phase==="base";
    const rows=events.filter(m=>m.job===job.id&&phaseOf(m)===a.phase);
    if(!main&&!rows.length)continue;
    const {outside}=allocationTotals(a);
    if(outside<0){warn("Profit and labor exceed the planned price.");continue}
    // A phase budget describes its whole life. Progress matching removes the
    // documented portion of a trade before this step. Retain that reduction
    // when changing margins, without charging a sibling phase for the bill.
    const sourceCosts=!main&&job.progressOriginals?d.moves.reduce((n,m)=>
      m.job===job.id&&m.source==="Progress plan"&&m.amount<0&&phaseOf(m)===a.phase?n-m.amount:n,0):null;
    const credited=sourceCosts===null?0:Math.min(Math.max(job.actual,job.paid,0)+job.committed,Math.max(0,(current.outside??0)-sourceCosts));
    const incurred=main?Math.max(0,job.actual,job.paid)+(job.unpostedCost??0):credited;
    const direct=rows.reduce((n,m)=>n+(m.progress?.direct??0),0);
    const adjustable:Move[]=[];
    let committed=0,pinned=0;
    for(const m of rows){
      if(m.amount>=0||m.kind==="Bill"||m.issuedOn||m.source==="Issued payment"||m.source==="Reserve hold")continue;
      if((m.source==="Operating plan"&&!m.included)||m.source==="What-if")continue;
      if(m.committed||m.kind==="Purchase order"){committed-=m.amount;continue}
      if(m.estimated&&!protectedMove(m)&&!m.simulation&&!changes.get(m.id)?.amount&&
        ["Allowance","Job budget","Progress plan"].includes(m.source)){
        adjustable.push(m);
      }else pinned-=m.amount;
    }
    const fixed=incurred+direct+Math.max(committed,main?job.committed:0)+pinned;
    const cost=Math.max(outside,fixed);
    if(outside<fixed)warn("Costs already incurred, committed or pinned exceed target by "+money(fixed-outside)+". They remain in the forecast.");
    const adjustableTotal=Math.round((cost-fixed)*costsRate/100);
    const sourceTotal=adjustable.reduce((n,m)=>n-m.amount,0);
    // apportion from cumulative shares to preserve every cent
    let running=0,assigned=0;
    if(sourceTotal){
      for(const m of adjustable){
        running-=m.amount;
        const next=Math.round(adjustableTotal*(running/sourceTotal));
        m.amount=assigned-next;
        assigned=next;
      }
    }else if(adjustableTotal){
      const begin=(a.start??current.start)||d.today,finish=(a.finish??current.finish)||begin;
      const first=begin>d.today?begin:d.today,through=finish>first?finish:first;
      if(through>end)warn("Some remaining work is beyond this forecast.");
      // Use the same change tracking and outlook scaling as other generated estimates.
      if(first<=end)for(const [date,amount] of spread(cost-fixed,first,through)){
        if(!amount||date>end)continue;
        const id="unallocated:"+a.job+":"+a.phase+":"+date;
        push({id,date,amount:-amount,kind:"Project cost",job:a.job,label:job.name+" · unallocated estimate",
          source:"Job budget",estimated:true,needsDate:true,included:true,planPhase:a.phase});
      }
    }
    if(main){
      job.incomePlan={revenue:a.price,cost:cost+a.labor,office:a.labor};
      job.remaining=cost-incurred+(job.unpostedCost??0);
      job.plannedPayroll=0;
      job.salaryRemaining=0;
      job.laborRemaining=0;
      job.gross=a.price-cost-a.labor;
    }else{
      const parts=job.phasePlans?.filter(p=>p.phase===a.phase)??[];
      let completed=0;
      job.phasePlans=job.phasePlans?.map(p=>{
        if(p.phase!==a.phase)return p;
        const sum=(key:"direct"|"office")=>parts.reduce((n,q)=>n+q[key],0);
        const value=(key:"direct"|"office",total:number)=>{
          const weight=sum(key),i=parts.indexOf(p);
          const share=weight?parts.slice(0,i).reduce((n,q)=>n+q[key],0):completed;
          const increment=weight?p[key]:p.revenue,divisor=weight||a.price;
          return Math.round(total*((share+increment)/divisor))-Math.round(total*(share/divisor));
        };
        const direct=value("direct",cost),office=value("office",a.labor);
        completed+=p.revenue;
        const dates=a.phase==="planning"?{}:{start:a.start??p.start,finish:a.finish??p.finish};
        return {...p,...dates,direct,office,draft:true};
      });
    }
  }
  if(plans.size)for(let i=events.length-1;i>=0;i--)if(events[i].amount===0)events.splice(i,1);
  const draws=new Map([...(b.base.drawDates??[]),...scenario?.drawDates??[]].map(v=>[v.id,v]));
  for(const m of events){
    const gate=draws.get(m.id);
    if(gate&&m.amount>0&&m.date<gate.submitted)errors.push(m.label+" · Planned receipt precedes draw submission. Check the timing before spending.");
  }
}

// Attribute shared overhead in cents without adding another bank movement.
export function attributedCosts(amount:number,shares:{job:number;bp:number}[]){
  if(!shares.length||!Number.isSafeInteger(amount)||amount<0||
    shares.some(s=>!Number.isSafeInteger(s.job)||s.job<=0||!Number.isSafeInteger(s.bp)||s.bp<=0)||
    shares.reduce((n,s)=>n+s.bp,0)!==10000||new Set(shares.map(s=>s.job)).size!==shares.length)return [];
  let cumulative=0,applied=0;
  return shares.map(s=>{
    cumulative+=s.bp;
    const next=Math.round(amount*cumulative/10000),cost=next-applied;
    applied=next;
    return {job:s.job,amount:cost};
  });
}

// A revised target affects only the remaining editable checks. Spread the
// difference cumulatively, preserving both owners' totals to the cent.
export function splitTargets(dates:string[],first:number,second:number){
  const portion=(n:number,i:number)=>Math.round(n*(i+1)/dates.length)-Math.round(n*i/dates.length);
  return dates.map((date,i)=>({from:date,to:date,first:portion(first,i),second:portion(second,i)}));
}
