import { validDay } from "../margins/model.ts";
import { between, type Forecast, type Mode, type Move, type Rules, type Scenario } from "./model.ts";

type Budget = {revenue:number; cost:number; office:number};
type Earnings = Budget & {key:string; name:string; profit:number; before:number};
const settlements = new Set(["Debt service", "Distribution", "Card payment", "Tax", "Bill", "Issued payment"]);
const receiptKinds = new Set(["Invoice","Client payment","Lender draw"]);

// A signed price or an open QuickBooks balance gives us an amount. Neither
// turns an expected settlement date into a payment that has already posted.
export function forecastAmountBasis(m:Move){
  const phase=m.progress?.phase??m.planPhase;
  if(m.issuedOn)return "Paid · match open bill";
  if(m.simulation)return "What if";
  if(m.source==="QuickBooks"){
    if(m.kind==="Invoice")return "Open invoice";
    if(m.kind==="Bill")return "Unpaid bill";
    if(m.kind==="Purchase order")return "Open purchase order";
    return "QuickBooks balance";
  }
  if(m.source==="Owner draw"||m.source==="Issued payment")return "Issued · awaiting posting";
  if(m.source==="Reserve hold")return "Set aside";
  if(m.source==="Tracker")return "Tracker estimate";
  if(m.amount<0){
    if(m.committed)return "Committed cost";
    if(phase==="change")return "Budget estimate · pending change";
    if(phase==="planning")return "Planning budget estimate";
    return "Budget estimate";
  }
  if(phase==="lender"||m.kind==="Lender draw")return "Estimated lender draw";
  if(phase==="change")return "Proposed change";
  if(phase==="garage"||phase==="house")return "Construction estimate";
  if(phase==="planning")return "Cost plus estimate";
  if(m.baseAmount!==undefined&&m.amount!==m.baseAmount)return "Edited estimate";
  if(phase==="base"&&m.source==="Progress plan")return "Contract milestone";
  return "Estimated amount";
}

// Projects can have a cash plan before their sales, cost and labor schedules
// are known. Coverage is independent of the numeric, included-only subtotals.
export function receiptChecks(f:Forecast){
  return {incomplete:!!f.incompleteReceipts,conditional:f.conditionalReceipts??0};
}

// Use only the final dated cash events. Open invoices, progress payments and
// their original schedules have already been reconciled by the planner.
function paymentDetail(f:Forecast, scenario:Scenario|undefined, from:string, through:string) {
  const jobs=new Map(f.jobs.map(j=>[j.id,j]));
  const trials=new Map(scenario?.trialJobs?.map(j=>["trial:"+j.id+":Client payment:"+j.collect,j]));
  const byJob=new Map<string,{key:string;name:string;amount:number;count:number}>();
  const identify=(m:Move)=>{
    const trial=m.source==="Scenario job"?trials.get(m.id):undefined;
    const job=m.job?jobs.get(m.job):undefined;
    const key=trial?"trial:"+trial.id:job?"job:"+job.id:"";
    return {key,name:trial?.name??job?.name??"No job linked",label:m.label,date:m.date,amount:m.amount};
  };
  let projectCash=0,unassignedCash=0,otherCash=0;
  const receipts=[];
  for(const m of f.events){
    if(m.date<from||m.date>through||m.amount<=0)continue;
    if(!receiptKinds.has(m.kind)){otherCash+=m.amount;continue}
    const entry=identify(m);
    if(entry.key){
      const group=byJob.get(entry.key)??{key:entry.key,name:entry.name,amount:0,count:0};
      group.amount+=m.amount;
      group.count++;
      byJob.set(entry.key,group);
      projectCash+=m.amount;
    }else unassignedCash+=m.amount;
    const status=m.retimed?"Estimated timing · edited":"Estimated timing";
    receipts.push({...entry,status,kind:m.kind,amountBasis:forecastAmountBasis(m)});
  }
  // Keep each exception visible. A possible duplicate must never be summed
  // with a second copy or represented as additional collectible cash.
  const excludedReceipts=[...f.pending,...f.removed].filter(m=>m.amount>0&&receiptKinds.has(m.kind))
    .map(m=>({...identify(m),reason:m.source==="Possible duplicate"?"Check for a duplicate":
      f.removed.includes(m)?"Switched off":!m.date?"Date needed":m.date<f.start?"Past due":"Check payment"}));
  return {projectCash,unassignedCash,clientCash:projectCash+unassignedCash,otherCash,receipts,receiptsByJob:[...byJob.values()],excludedReceipts};
}

// Round the cumulative share, then take differences at the two boundaries.
// This keeps monthly detail equal to a custom period, down to the last cent.
function share(amount:number, part:number, whole:number) {
  if (part===whole) return amount;
  const product=BigInt(amount)*BigInt(part);
  return Number((product+BigInt(Math.floor(whole/2)))/BigInt(whole));
}

function lines(groups:Map<string,number>) {
  return Array.from(groups,([kind,amount])=>({kind,amount}))
    .sort((a,b)=>b.amount-a.amount || a.kind.localeCompare(b.kind));
}

/** A planning view. Work is earned over the job schedule. Company expenses
 * follow the same adjusted, deduplicated schedule as the cash forecast. */
export function incomeFor(f:Forecast, scenario:Scenario|undefined, from:string, through:string, mode:Mode, rules:Rules) {
  if (!validDay(from) || !validDay(through) || from>through || from<f.start || through>f.end)
    throw new RangeError("Choose dates within the forecast.");
  const jobs:Earnings[]=[];
  const missingEarnings:string[]=[];
  const provisional=new Set<string>();
  const unsplit=new Set<string>();
  const phaseLabels:Record<string,string>={planning:"Preconstruction",garage:"Garage",house:"House",change:"Proposed change"};
  const paymentsDue=paymentDetail(f,scenario,from,through);
  const issues=new Set(f.errors);
  const rate=(mode==="Conservative" ? rules.overrun : mode==="Optimistic" ? -rules.savings : 0)+(f.projectOverrun??0);
  // Count outstanding commitments once across the whole schedule, independent
  // of the reporting window. A bill only settles a cost already recognized.
  const fixedByJob = new Map<number,number>();
  for (const m of f.events) {
    if (!m.job || m.amount >= 0 || m.simulation || !m.included || settlements.has(m.kind)) continue;
    if (m.committed || !m.estimated)
      fixedByJob.set(m.job, (fixedByJob.get(m.job) ?? 0) - m.amount);
  }
  function project(key:string,name:string,start:string,finish:string,plan:Budget|null|undefined,earned:number,problem?:string,fixed=0,draft=false) {
    if (validDay(start) && start>through) return;
    if (validDay(finish) && finish>=f.start && finish<from) return;
    if (plan && plan.revenue>0 && earned===plan.revenue) return;
    const dates=validDay(start) && validDay(finish) && start<=finish && finish>=f.start;
    if (!dates) issues.add(name+" · Confirm remaining work dates. Earnings excluded.");
    if (!plan || ![plan.revenue,plan.cost,plan.office,earned].every(Number.isSafeInteger) ||
        plan.revenue<=0 || plan.cost<0 || plan.office<0 || plan.office>plan.cost || earned<0 || earned>plan.revenue) {
      issues.add(name+" · "+(problem || "Check the contract, budget, office labor and progress.")+" Earnings excluded.");
      missingEarnings.push(name);
      return;
    }
    if (!dates) {missingEarnings.push(name);return}
    // Existing jobs already have cost-based progress as of the forecast start.
    // A saved trial that started earlier retains its original work calendar.
    const begin=key.startsWith("job:") && start<f.start ? f.start : start;
    const days=between(begin,finish)+1;
    const left=Math.max(0,between(begin,from)), right=Math.min(days,between(begin,through)+1);
    const portion=(value:number)=>share(value,right,days)-share(value,left,days);
    const unearned=plan.revenue-earned;
    const remaining=(value:number)=>share(value,unearned,plan.revenue);
    const revenue=portion(unearned);
    const office=portion(remaining(plan.office));
    const direct=remaining(plan.cost-plan.office);
    if (fixed > direct){
      issues.add(name+" · Fixed commitments exceed the estimated direct cost remaining. Check the job budget.");
      draft=true;
    }
    const variable=Math.max(0,direct-fixed);
    const cost=office+portion(fixed+Math.round(variable*(100+rate)/100));
    const profit=revenue-cost;
    if(draft)provisional.add(key);
    jobs.push({key,name,revenue,cost,office,profit,before:profit+office});
  }
  for (const j of f.jobs) {
    if (!f.selected.has(j.id)) continue;
    if(j.officePlan?.draft)issues.add(j.name+" · Office hours are a draft. Verify the labor split before using the job margin.");
    if (j.stale) issues.add(j.name+" · Project details changed. Review its status.");
    if (j.capped) issues.add(j.name+" · Scheduled receipts exceed the contract balance. Excess cash excluded.");
    if (j.stage==="Potential") issues.add(j.name+" · Potential work is conditional.");
    const advance=j.progressBasis==="advance";
    if(!advance){
      if(j.incomePlan&&j.incomeIssue)issues.add(j.name+" · "+j.incomeIssue);
      if(j.progressBasis==="bank"&&j.incomeIssue&&j.incomePlan?.office===0)
        unsplit.add("job:"+j.id);
      project("job:"+j.id,j.name,j.start,j.finish,j.incomePlan,j.earned,j.incomeIssue,
        Math.max(j.committed || 0, fixedByJob.get(j.id) ?? 0),
        !!j.officePlan?.draft||!!j.incomeIssue||j.stage==="Potential"||j.stale||!!j.capped);
    }
    const phases=j.phasePlans??[];
    const cash=f.events.filter(m=>m.job===j.id);
    const visiblePhase=(phase:string)=>cash.some(m=>m.progress?.phase===phase||m.planPhase===phase);
    const missing=(name:string,reason:string)=>{
      if(!missingEarnings.includes(name))missingEarnings.push(name);
      issues.add(name+" · "+reason+" Earnings excluded.");
    };
    if(advance&&!phases.some(r=>r.phase==="planning")&&!j.guide?.statements.length)
      missing(j.name+" · Preconstruction","Check cost-plus statements and labor.");
    for(const phase of ["garage","house","change"]){
      if(j.previewHiddenPhases?.includes(phase))continue;
      if(phase!=="change"&&j.constructionExcluded)continue;
      if(visiblePhase(phase)&&!phases.some(r=>r.phase===phase))
        missing(j.name+" · "+phaseLabels[phase],"Confirm the phase price and direct budget.");
    }
    // Work dates belong to the phase. Changing when the client pays does
    // not re-earn a deposit. Apply a construction credit only in cash.
    const statements={revenue:0,cost:0,office:0};
    for(const part of phases){
      const {phase,start,finish,revenue,direct,office}=part;
      if(j.previewHiddenPhases?.includes(phase))continue;
      if(finish<from||start>through)continue;
      const name=j.name+" · "+(phaseLabels[phase]??phase);
      if(phase==="planning"){
        if(j.advanceBalance!==undefined&&j.plannedReserve&&j.advanceBalance!==j.plannedReserve.start){
          missing(name,"The advance changed. Reconcile statements to the new credit first.");
          continue;
        }
        // A cost-plus statement includes its own trade reimbursements.
        // Do not apply the fixed-price overrun factor to its fee or labor.
        statements.revenue+=revenue;
        statements.cost+=direct+office;
        statements.office+=office;
        continue;
      }
      if((phase==="garage"||phase==="house")&&j.constructionExcluded)continue;
      if(phase==="change"&&!visiblePhase("change"))continue;
      if(!visiblePhase(phase)){
        missing(name,"Check which work is still scheduled.");
        continue;
      }
      if(!j.guide?.labor.some(([key])=>key===phase)){
        unsplit.add("phase:"+j.id+":"+phase);
        issues.add(name+" · P5 labor is not split out. Review the allowance.");
      }
      project("phase:"+j.id+":"+phase,name,start,finish,{revenue,cost:direct+office,office},
        0,undefined,0,true);
    }
    if(statements.revenue){
      const key="phase:"+j.id+":planning";
      const profit=statements.revenue-statements.cost;
      provisional.add(key);
      jobs.push({key,name:j.name+" · Preconstruction",...statements,profit,before:profit+statements.office});
    }
  }
  for (const j of scenario?.trialJobs??[])
    project("trial:"+j.id,j.name,j.start,j.finish,j,0);

  const operating=new Map<string,number>(), payments=new Map<string,number>();
  let incoming=0,outgoing=0,closing=0,other=0;
  for (const day of f.days) {
    if (day.date<from || day.date>through) continue;
    incoming+=day.incoming;
    outgoing+=day.outgoing;
    closing=day.cash;
    for (const m of day.items) {
      if (m.needsDate && !m.retimed) issues.add("Some payment dates are estimates. Confirm the cash schedule.");
      if (m.amount>0 && m.kind==="Other income") other+=m.amount;
      if (m.amount>=0 || m.source==="Scenario job") continue;
      // Job costs already reduce job profit. Explicit additional entries are
      // incremental even if assigned to a project. A bill settles prior spend.
      const settlement=settlements.has(m.kind) || m.source==="Reserve hold";
      const extra=m.source==="What-if" || (m.source==="Operating plan" && !m.included);
      if (m.job && !settlement && !extra) continue;
      const groups=settlement ? payments : operating;
      groups.set(m.kind,(groups.get(m.kind)??0)-m.amount);
      if (!m.job && m.kind==="Purchase order") issues.add("Check unallocated purchase orders included in additional costs.");
    }
  }
  const categories=lines(operating), cashOnly=lines(payments);
  const expenses=categories.reduce((n,c)=>n+c.amount,0);
  const revenue=jobs.reduce((n,j)=>n+j.revenue,0);
  const cost=jobs.reduce((n,j)=>n+j.cost,0);
  const office=jobs.reduce((n,j)=>n+j.office,0);
  const profit=revenue-cost, before=profit+office;
  if (office && !f.events.some(m=>!m.job && m.amount<0 && (m.kind==="Owner pay" || m.kind==="Payroll")))
    issues.add("Confirm that the operating plan covers office payroll.");
  if (f.pending.length) issues.add("Some payments are undated or need review and are excluded from cash.");
  if (f.exceptions.length && from===f.start) issues.add("Past due payments are reserved on the first forecast day.");
  if (paymentsDue.unassignedCash) issues.add("Some customer payments have no job linked. Check the invoices and project names.");
  if (incoming!==paymentsDue.projectCash+paymentsDue.unassignedCash+paymentsDue.otherCash)
    issues.add("Payment details differ from the cash forecast. Refresh before using these totals.");
  const checks=receiptChecks(f);
  const provisionalLabor=jobs.reduce((n,j)=>n+(provisional.has(j.key)?j.office:0),0);
  const unsplitKeys=jobs.filter(j=>unsplit.has(j.key)).map(j=>j.key);
  const estimatedOnly=provisional.size>0;
  const earningsComplete=!estimatedOnly && missingEarnings.length===0 && !paymentsDue.unassignedCash &&
    !checks.incomplete && !checks.conditional && !f.errors.length;
  return {jobs,revenue,cost,office,profit,before,other,expenses,net:before+other-expenses,
    categories,cashOnly,incoming,outgoing,closing,issues:[...issues],...paymentsDue,missingEarnings,
    earningsComplete,estimatedOnly,provisionalLabor,provisionalKeys:[...provisional],unsplitKeys};
}
