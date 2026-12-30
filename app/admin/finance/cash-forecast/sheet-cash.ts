import {matchedBudgets, type ProjectSheet, type SheetDraw, type SheetJob} from "./project-sheet.ts";
import {money, type Job, type Move, type Snapshot} from "./model.ts";

type Warn = (message:string)=>void;
type Phase = "base"|"change"|"garage"|"house"|"lender";
type Slot = {draw:SheetDraw; phase:Phase; original?:Move; direct:number; credit:number};
const amount = (value:number)=>Number.isSafeInteger(value)&&value>=0;
const sum = <T,>(items:T[],get:(item:T)=>number)=>items.reduce((n,item)=>n+get(item),0);
const adjustable = (m:Move)=>!m.issuedOn&&!m.committed&&!m.simulation&&
  ["Progress plan","Milestone","Invoice note","Job budget"].includes(m.source);
const build = (phase?:string)=>phase==="garage"||phase==="house";
const planning = "Project budget sheet";
const review = "Check the payment dates and amounts in the project sheet.";

// These are planning rows only. A balance left without a date belongs in
// plan().pending, never in today's opening bank balance or the first week.
function phaseOf(tab:SheetJob,d:SheetDraw,job:Job):Phase|undefined {
  if(tab.planKind==="lender")return "lender";
  if(tab.planKind==="fixed"&&!job.approved&&/ceiling|change order/i.test(d.milestone))return "change";
  if(tab.planKind==="advance"){
    if(/garage/i.test(d.milestone))return "garage";
    if(/house|home/i.test(d.milestone))return "house";
    return;
  }
  return "base";
}

// The lender's direct payments are absent from P5 bank deposits. A credit
// from an earlier advance reduces cash only. Neither may be inferred from
// the full client price. Keep the split attached to the original stage.
function slotsFor(tab:SheetJob,job:Job,draws:SheetDraw[],prior:Move[],warn:Warn){
  const slots:Slot[]=[];
  const lender=tab.planKind==="lender",advance=tab.planKind==="advance";
  const scheduled=prior.filter(m=>m.amount>0&&adjustable(m));
  const stages=job.drawLedger?.stages??[];
  const used=new Set<string>();
  for(const draw of draws){
    const phase=phaseOf(tab,draw,job);
    if(!phase){
      if(!draw.balance&&advance&&/advance|preconstruction/i.test(draw.milestone))continue;
      warn(review);return;
    }
    // A paid opening deposit predates the progress ledger. Later draws
    // keep their ordinal even when their entire balance has since cleared.
    if(!draw.balance&&!lender&&!advance&&draw===draws[0])continue;
    const i=slots.filter(s=>s.phase===phase).length;
    const group=stages.filter(s=>s.phase===phase);
    const stage=group[i];
    const byPhase=scheduled.filter(m=>m.progress?.phase===phase);
    const original=stage?byPhase.find(m=>m.progress?.ref===stage.ref):byPhase[i];
    if((lender||advance)&&(!stage||stage.invoices.length||stage.cash>stage.gross||
       group.length!==draws.filter(d=>phaseOf(tab,d,job)===phase).length)){
      warn("Check the lender split or advance credit against the original draw plan. Existing schedule retained.");return;
    }
    if(original&&used.has(original.id)){warn(review);return}
    if(original)used.add(original.id);
    const direct=lender&&stage?stage.gross-stage.cash:0;
    const credit=advance&&stage?stage.gross-stage.cash:0;
    if(direct>draw.amount||direct&&draw.received&&draw.balance){
      warn("Reconcile the partial lender payment before rescheduling this project.");return;
    }
    slots.push({draw,phase,original,direct,credit});
  }
  return slots;
}

function receipt(job:Job,slot:Slot):Move[] {
  const {draw:d,phase,original,direct,credit}=slot;
  const cash=d.balance-direct;
  if(cash<=0)return [];
  const ref=original?.progress?.ref??"sheet-"+d.row;
  const optional=phase==="change"||build(phase);
  const date=d.date??"";
  return [{
    id:original?.id??"stage:"+job.id+":"+ref,job:job.id,label:d.milestone,
    amount:cash,date,needsDate:!date,source:"Progress plan",kind:"Client payment",
    estimated:true,projection:planning,ownerExpected:optional,optionalScope:optional,
    progress:{phase,ref,direct,credit,gross:cash+direct+credit,condition:original?.progress?.condition||planning}
  }];
}

// Allocate the remaining trade amount across the existing payment dates,
// using cumulative cents. Never resurrect a cost that is already settled.
function costs(job:Job,prior:Move[],target:number,phase:Phase,warn:Warn):Move[] {
  const weights=prior.filter(m=>adjustable(m)&&m.amount<0&&(m.planPhase??"base")===phase);
  const total=-sum(weights,m=>m.amount);
  if(!target)return [];
  if(!total){
    warn(money(target)+" of estimated costs still needs payment dates.");
    return [{id:"sheet-cost:"+job.id+":"+phase,job:job.id,amount:-target,date:"",needsDate:true,
      source:"Progress plan",included:true,estimated:true,planPhase:phase,projection:planning,
      kind:"Project cost",label:job.name+" · remaining "+phase+" costs"}];
  }
  let done=0,assigned=0;
  return weights.flatMap(m=>{
    done-=m.amount;
    const next=Math.round(target*(done/total)),value=next-assigned;
    assigned=next;
    return value?[{...m,amount:-value,projection:planning,source:"Progress plan",planPhase:phase}]:[];
  });
}

function applyProject(j:Job,tab:SheetJob,prior:Move[],today:string,warn:Warn,checks:Snapshot["advanceChecks"]){
  const draws=tab.draws,price=tab.price??tab.totals?.price;
  if(tab.pricingIssue)warn(tab.pricingIssue);
  if(tab.drawIssue||!draws?.length||!price||!amount(price)||
     draws.some(d=>![d.amount,d.balance,d.received].every(amount)||d.balance+d.received!==d.amount)||
     sum(draws,d=>d.amount)!==price||new Set(draws.map(d=>d.row)).size!==draws.length||
     (tab.totals&&tab.totals.price!==price)){
    const gap=price&&draws?.length?price-sum(draws,d=>d.amount):0;
    const reason=gap?(gap>0?"Assign "+money(gap)+" to draws.":"Reduce draws by "+money(-gap)+"."):tab.drawIssue||review;
    warn(reason+" Cash forecast kept the prior plan until the draw schedule balances.");return;
  }
  const advance=tab.planKind==="advance",lender=tab.planKind==="lender",approved=tab.planKind==="approved";
  const collected=sum(draws,d=>d.received);
  // Unmatched invoicing or a newer receipt must never recreate a full
  // milestone. The underlying forecast already reconciles those documents.
  if(j.open||j.collected>collected||j.drawLedger?.unlinked||prior.some(m=>m.amount>0&&
       (m.source==="QuickBooks"||m.committed||m.issuedOn))){
    warn("New billing or receipts need matching. Existing invoice and payment plan retained.");return;
  }
  // Evidence only. Require one fully paid opening deposit and no other
  // receipts, so the same advance cannot explain a second draw or payment.
  const first=draws[0], proofs=checks?.filter(x=>x.job===j.id);
  const verified=approved&&j.uniqueCustomer===true&&j.collected===0&&first.received===collected&&
    first.balance===0&&first.date&&first.date<=today&&/^(initial )?deposit$/i.test(first.milestone)&&
    proofs?.length===1&&proofs[0].date===first.date&&proofs[0].amount===collected;
  if(collected>j.collected&&!verified)warn(money(collected-j.collected)+" received per sheet. Match in QuickBooks without adding another deposit.");
  if(draws.some(d=>d.balance>0&&(!d.date||d.date<today)))warn("Undated or past-due receipts are outside scheduled cash.");
  const slots=slotsFor(tab,j,draws,prior,warn);
  if(!slots)return;
  const receipts=slots.flatMap(s=>receipt(j,s));
  const job:Job={...j,notes:[...j.notes],capped:0};
  let scheduled:Move[];
  if(advance){
    // The preconstruction agreement and statements stay intact. Only the two
    // construction phases consume the sheet's remaining receipts and costs.
    if(j.progressBasis!=="advance"||!j.constructionPlan||j.constructionReview||
        j.constructionPlan.credit!==sum(slots,s=>s.credit)){
      warn("Check the preconstruction credit. Original construction schedule retained.");return;
    }
    const phases=["garage","house"] as const;
    const split=tab.phaseTotals;
    const advancePayment=draws.find(d=>!phaseOf(tab,d,j));
    const credit=j.constructionPlan.credit;
    const plannedAdvance=advancePayment?.received??0;
    if(!advancePayment||credit>plannedAdvance||plannedAdvance!==j.contract||
       (j.constructionPlan.received!=null&&plannedAdvance!==j.constructionPlan.received)){
      warn("Match the advance to the separate planning agreement. Prior cash forecast retained.");return;
    }
    const summary={...j.constructionPlan,quotePrice:price,received:collected,
      price:price-plannedAdvance+credit,scheduled:price-collected+credit,sheetCosts:false};
    // A single completed phase cannot replace an entire estimate. Check
    // both scopes before changing either the price or the payment calendar.
    if(split||tab.totals){
      const t=tab.totals;
      if(!t||!split?.garage||!split.house||tab.pricingIssue||
        (["price","budget","profit","labor","toP5"] as const).some(k=>split.garage[k]+split.house[k]!==t[k])||
        phases.some(phase=>{
          const x=split[phase];
          return !amount(x.price)||!amount(x.labor)||!amount(x.price-x.profit-x.labor)||
            j.phasePlans?.filter(p=>p.phase===phase).length!==1;
        })){
        warn("Check both phase prices and costs. Prior cash forecast retained.");return;
      }
      summary.sheetCosts=true;
      if(j.phasePlans?.some(p=>p.phase==="planning"&&p.direct+p.office>0))
        warn("Confirm the phase budgets exclude costs already on preconstruction statements.");
      summary.cost=t.price-t.profit;
      summary.labor=t.labor;
    }
    // The sheet includes the entire advance. Its earned portion is already
    // in the planning statements. Only the unused credit belongs to a build.
    const planningShare=plannedAdvance-credit;
    const creditedPhase=slots.find(s=>s.credit)?.phase??"garage";
    if(split&&phases.some(phase=>split[phase].price<(phase===creditedPhase?planningShare:0))){
      warn("Check the planning share of the phase price. Prior cash forecast retained.");return;
    }
    scheduled=prior.filter(m=>!adjustable(m)||!(build(m.progress?.phase)||build(m.planPhase)&&!!split));
    job.phasePlans=j.phasePlans?.map(p=>{
      const phase=p.phase;
      if(phase!=="garage"&&phase!=="house")return p;
      const billed=sum(slots.filter(s=>s.phase===phase),s=>s.draw.amount+s.credit);
      if(!split)return {...p,revenue:billed};
      const exact=split[phase],office=exact.labor,direct=exact.price-exact.profit-office;
      const revenue=exact.price-(phase===creditedPhase?planningShare:0);
      if(revenue!==billed)warn((phase==="garage"?"Garage":"House")+" price differs from its draw allocation by "+
         money(Math.abs(revenue-billed))+". Cash follows the dated draws.");
      // Use only this phase's remaining schedule as weights. Preserve
      // amounts already absorbed by a bill, paid item or commitment.
      const old=-sum(prior.filter(m=>adjustable(m)&&m.amount<0&&m.planPhase===phase),m=>m.amount);
      const covered=Math.max(0,p.direct-old);
      if(covered>direct)warn("Posted or committed costs exceed the "+phase+" budget.");
      scheduled.push(...costs(job,prior,Math.max(0,direct-covered),phase,warn));
      return {...p,revenue,direct,office};
    });
    job.constructionPlan=summary;
    // Shift only the exact reserve release tied to the credited draw.
    const credited=slots.find(s=>s.credit);
    if(credited&&j.plannedReserve&&credited.original&&credited.original.date!==credited.draw.date){
      const releases=j.plannedReserve.entries.filter(e=>e.date===credited.original!.date&&e.amount===-credited.credit);
      if(releases.length===1){
        job.plannedReserve={...j.plannedReserve,entries:j.plannedReserve.entries.flatMap(e=>
          e!==releases[0]?[e]:credited.draw.date?[{...e,date:credited.draw.date}]:[])};
      }else warn("Verify the advance release date.");
    }
  }else{
    const t=tab.totals;
    if(!t||!amount(t.budget)||!amount(t.labor)||!amount(t.price-t.profit)||t.labor>t.price-t.profit){warn("Check the cost and payroll totals.");return}
    const change=slots.find(s=>s.phase==="change");
    const extra=change&&tab.lines.find(l=>l.row===34);
    if(change&&(!extra||extra.price!==change.draw.amount||change.draw.received)){warn("Check the change order and its payment.");return}
    // Some line items recover P5 labor in addition to a vendor budget.
    // Price less profit is the complete cost, including that labor once.
    const extraCost=extra?extra.price-extra.profit:0;
    const basePrice=price-(extra?.price??0),budget=t.price-t.profit-extraCost;
    const payroll=t.labor-(extra?.labor??0);
    if(basePrice<collected+j.approved||budget<payroll||payroll<0){warn(review);return}
    const laborPosted=Math.max(0,(j.salaryAssigned??0)-(j.salaryRemaining??0));
    const paid=sum(tab.lines.filter(l=>l!==extra),l=>l.paid??0);
    const spent=Math.max(j.actual+(j.unpostedCost??0),j.paid,paid);
    const locked=prior.filter(m=>!adjustable(m)&&m.amount<0&&m.kind!=="Bill"&&!m.issuedOn&&
      m.source!=="Issued payment"&&(m.included||m.committed));
    const committed=Math.max(j.committed,-sum(locked,m=>m.amount));
    const retained=lender?Math.max(0,sum(j.plannedReserve?.entries??[],e=>e.amount)):0;
    const direct=sum(slots,s=>s.direct);
    const fixed=spent+committed+direct+retained;
    const labor=Math.min(Math.max(0,budget-fixed),Math.max(0,payroll-laborPosted));
    const trades=Math.max(0,budget-fixed-labor);
    if(fixed>budget)warn("Recorded and committed costs exceed the working budget.");
    if(paid>j.actual+(j.unpostedCost??0))warn("Match costs shown as paid against the books.");
    if(approved){
      job.offer=0;
      if(tab.lines.some(l=>l.flag==="Review"))warn("Project approved. Line prices are provisional.");
    }
    job.progressBasis=lender?"bank":"fixed";
    job.contract=basePrice-j.approved;
    job.collected=collected;
    job.held=Math.max(j.held,j.held+collected-j.collected);
    job.unbilled=basePrice-collected;
    job.budget=budget;
    const unscheduled=approved&&!j.start&&!j.finish&&!receipts.some(m=>m.date);
    job.plannedPayroll=unscheduled?0:labor;
    if(unscheduled&&labor)warn(money(labor)+" in P5 labor is pending project dates.");
    job.remaining=Math.max(committed,budget-spent);
    job.gross=basePrice-Math.max(fixed,budget);
    job.net=job.gross;
    job.incomePlan={revenue:basePrice,cost:Math.max(fixed,budget),office:payroll};
    job.incomeIssue="Working estimate from the project sheet.";
    scheduled=prior.filter(m=>!adjustable(m));
    scheduled.push(...costs(job,prior,trades,lender?"lender":"base",warn));
    if(extra){
      scheduled.push(...costs(job,prior,Math.max(0,extraCost-extra.labor-(extra.paid??0)),"change",warn));
      job.phasePlans=j.phasePlans?.map(p=>p.phase==="change"?
        {...p,revenue:extra.price,direct:extraCost-extra.labor,office:extra.labor}:p);
    }
  }
  scheduled.push(...receipts);
  job.progressOriginals=scheduled.filter(m=>m.source==="Progress plan").map(m=>({id:m.id,amount:m.amount}));
  return {job,scheduled};
}

// Explicitly read-only. Start from the fresh ledger on every refresh. No
// write-back to QuickBooks, saved scenarios, bank records or the workbook.
export function withSheetCash(input:Snapshot,sheet:ProjectSheet|null|undefined):Snapshot {
  if(!sheet||!sheet.jobs.some(t=>t.planKind))return input;
  const alerts=new Set(input.integrityChecks);
  const match=input.register?matchedBudgets(sheet,input.register,input.jobs.map(j=>j.id)):new Map<number,SheetJob[]>();
  const jobs=[...input.jobs];
  let moves=[...input.moves];
  let pipeline=input.pipeline;
  for(const tab of sheet.jobs){
    if(!tab.project||!tab.planKind)continue;
    const warn=(s:string)=>alerts.add(tab.project+" · "+s);
    const id=[...match].find(([,tabs])=>tabs.length===1&&tabs[0]===tab)?.[0];
    const index=jobs.findIndex(j=>j.id===id);
    const j=jobs[index];
    if(!j||j.uniqueCustomer===false){
      warn("Match the estimates to one QuickBooks project. Existing plan retained.");continue;
    }
    if(["Closed","Warranty","Cancelled"].includes(j.status)||j.stage==="Completed"||j.stage==="Cancelled")continue;
    // Project approval is independent of the two estimates' pending pricing.
    // Supersede a stale proposal choice, but never edit the actual register.
    const update=applyProject(j,tab,moves.filter(m=>m.job===j.id),input.today,warn,
      input.fresh&&input.connected?input.advanceChecks:undefined);
    if(!update)continue;
    if(tab.planKind==="approved"){
      update.job.stage=j.start>input.today?"Upcoming":"Active";
      if(j.basis&&!j.basis.endsWith(":sheet-approved"))update.job.basis=j.basis+":sheet-approved";
      const included=input.register!.documents.filter(d=>d.kind==="Estimate"&&d.job===j.id&&d.status==="Pending"&&
        tab.estimateNumbers?.includes(d.number));
      if(j.pending===sum(included,d=>d.amount??0))update.job.pending=0;
      pipeline=pipeline.filter(p=>!(p.job===j.id&&p.stage==="Pending estimate"&&
        included.some(d=>p.label.endsWith(" · Estimate · "+d.number)&&p.amount===d.amount)));
    }
    jobs[index]=update.job;
    moves=[...moves.filter(m=>m.job!==j.id),...update.scheduled];
  }
  return {...input,jobs,moves,pipeline,integrityChecks:[...alerts]};
}
