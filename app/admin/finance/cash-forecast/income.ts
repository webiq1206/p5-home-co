import { validDay } from "../margins/model.ts";
import { between, type Forecast, type Mode, type Rules, type Scenario } from "./model.ts";

type Budget = {revenue:number; cost:number; office:number};
type Earnings = Budget & {key:string; name:string; profit:number; before:number};
const settlements = new Set(["Debt service", "Distribution", "Card payment", "Tax", "Bill"]);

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
  function project(key:string,name:string,start:string,finish:string,plan:Budget|null|undefined,earned:number,problem?:string,fixed=0) {
    if (validDay(start) && start>through) return;
    if (validDay(finish) && finish>=f.start && finish<from) return;
    if (plan && plan.revenue>0 && earned===plan.revenue) return;
    const dates=validDay(start) && validDay(finish) && start<=finish && finish>=f.start;
    if (!dates) issues.add(name+" · Confirm remaining work dates. Earnings excluded.");
    if (!plan || ![plan.revenue,plan.cost,plan.office,earned].every(Number.isSafeInteger) ||
        plan.revenue<=0 || plan.cost<0 || plan.office<0 || plan.office>plan.cost || earned<0 || earned>plan.revenue) {
      issues.add(name+" · "+(problem || "Check the contract, budget, office labor and progress.")+" Earnings excluded.");
      return;
    }
    if (!dates) return;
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
    if (fixed > direct)
      issues.add(name+" · Fixed commitments exceed the estimated direct cost remaining. Check the job budget.");
    const variable=Math.max(0,direct-fixed);
    const cost=office+portion(fixed+Math.round(variable*(100+rate)/100));
    const profit=revenue-cost;
    jobs.push({key,name,revenue,cost,office,profit,before:profit+office});
  }
  for (const j of f.jobs) {
    if (!f.selected.has(j.id)) continue;
    if (j.stale) issues.add(j.name+" · Project details changed. Review its status.");
    if (j.capped) issues.add(j.name+" · Scheduled receipts exceed the contract balance. Excess cash excluded.");
    if (j.stage==="Potential") issues.add(j.name+" · Potential work is conditional.");
    project("job:"+j.id,j.name,j.start,j.finish,j.incomePlan,j.earned,j.incomeIssue,
      Math.max(j.committed || 0, fixedByJob.get(j.id) ?? 0));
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
  return {jobs,revenue,cost,office,profit,before,other,expenses,net:before+other-expenses,
    categories,cashOnly,incoming,outgoing,closing,issues:[...issues]};
}
