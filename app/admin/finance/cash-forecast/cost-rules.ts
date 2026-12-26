import { OWNER_PAY_ACCOUNT, PAYROLL_ACCOUNT } from "../../../lib/finance/position.ts";

export type Allowance = {kind:string; amount:number};
export const costName = (kind:string) => ({
  Content:"Social & content", Vehicle:"Fuel & vehicles", Accounting:"Accounting & bookkeeping",
  Licenses:"Licenses & registration", Contingency:"Operating contingency", "Owner pay":"Owner pay",
  Advertising:"Marketing & advertising", Subscription:"Subscriptions", Payroll:"Payroll",
  "Payroll tax":"Payroll taxes", Benefits:"Employee benefits", Overhead:"Other overhead",
  "Project cost":"Remaining job costs", "Purchase order":"Open purchase orders"
} as Record<string,string>)[kind] ?? kind;

export function expenseKind(name:string) {
  if (/payroll.*tax|employment tax|fica|futa|suta|unemployment tax/i.test(name)) return "Payroll tax";
  if (/employee benefit|health insurance|401.?k|retirement|dental insurance/i.test(name)) return "Benefits";
  if (/workers?.?comp/i.test(name)) return "Insurance";
  if (OWNER_PAY_ACCOUNT.test(name)) return "Owner pay";
  if (/payroll (processing|service|fee)/i.test(name)) return "Overhead";
  if (PAYROLL_ACCOUNT.test(name)) return "Payroll";
  if (/social (media|content)|content (creation|support|production)/i.test(name)) return "Content";
  if (/bookkeep|accounting|\bcpa\b/i.test(name)) return "Accounting";
  if (/market|advertis|lead gen|\bads?\b|promot|sponsor|seo\b|ppc\b/i.test(name)) return "Advertising";
  if (/subscri|software|saas|hosting|licenses? .*software|cloud service|membership/i.test(name)) return "Subscription";
  if (/licen[cs]|registration/i.test(name)) return "Licenses";
  if (/insurance/i.test(name)) return "Insurance";
  if (/rent|lease|utilit|phone|internet/i.test(name)) return "Facilities";
  if (/fuel|gasoline|vehicle|mileage|auto expense/i.test(name)) return "Vehicle";
  if (/bank charge|merchant fee|processing fee|bank fee/i.test(name)) return "Fees";
  return "Overhead";
}

// Reconcile to the company total in cents. A credit can reduce a category, but
// cannot create a new cash receipt. COGS and job margins never enter this pool.
export function splitExpenses(accounts:{group:string;name:string;monthly:number}[],burn:number,ownerOutside:number) {
  const groups=new Map<string,number>();
  for(const a of accounts){
    if(a.group!=="Expenses")continue;
    const kind=expenseKind(a.name);
    groups.set(kind,(groups.get(kind)??0)+Math.round(a.monthly*100));
  }
  const owner=Math.max(0,Math.min(burn,ownerOutside));
  const available=Math.max(0,burn-owner);
  let total=0,allocated=0;
  for(const amount of groups.values())total+=Math.max(0,amount);
  const result:Allowance[]=[];
  let running=0;
  for(const [kind,value] of groups){
    running+=Math.max(0,value);
    const next=total>available?Math.round(running/total*available):running;
    const amount=next-allocated;
    if(amount)result.push({kind,amount});
    allocated=next;
  }
  for(const [kind,amount] of [["Overhead",available-allocated],["Owner pay",owner]] as const){
    if(!amount)continue;
    const existing=result.find(v=>v.kind===kind);
    if(existing)existing.amount+=amount;
    else result.push({kind,amount});
  }
  return result;
}

export const budgetKinds=["Owner pay","Payroll tax","Advertising","Content","Debt service","Vehicle","Insurance","Subscription","Accounting","Licenses","Contingency"] as const;
export type OperatingBudget={
  annualFuel?:number;
  payYear?:"Calendar"|"Rolling";
  noStaffThrough?:string;
  payFrequency?:"Weekly"|"Monthly"|"Semimonthly";
  start:string;
  payday:string;
  advertising:string;
  annual:number;
  monthly:Allowance[];
};
export type ActualMonth={month:string;lines:{kind:string;name:string;amount:number}[]};
export const validPayday=(b:Pick<OperatingBudget,"payFrequency"|"payday">)=>
  b.payFrequency!=="Semimonthly" || /-(01|15)$/.test(b.payday);

// Rolling remains the legacy default. Calendar spreads the target over the
// available paydays in the first calendar year. Round cumulatively per owner
// so two equal targets stay equal, including the final check.
export function twiceMonthlyPay(b:OperatingBudget,key:string) {
  const year=Number(key.slice(0,4)),firstYear=Number(b.payday.slice(0,4));
  const startSlot=(Number(b.payday.slice(5,7))-1)*2+(b.payday.endsWith("-15")?1:0);
  const calendar=b.payYear==="Calendar";
  const offset=calendar&&year!==firstYear?0:startSlot;
  const count=calendar?24-offset:24;
  const first=(calendar?0:(year-firstYear)*24)+(Number(key.slice(5,7))-1)*2-offset;
  const half=Math.floor(b.annual/2);
  const gross=(n:number)=>Math.round(b.annual*n/count);
  const firstOwner=(n:number)=>Math.round(half*n/count);
  const secondOwner=(n:number)=>calendar?Math.round((b.annual-half)*n/count):gross(n)-firstOwner(n);
  return ["01","15"].flatMap((suffix,slot)=>{
    const i=first+slot;
    if(i<0||year<firstYear)return [];
    const a=firstOwner(i+1)-firstOwner(i),other=secondOwner(i+1)-secondOwner(i);
    return [{date:key+"-"+suffix,amount:a+other}];
  });
}
export function payInYear(b:OperatingBudget,year:string){
  const rows=Array.from({length:12},(_,i)=>twiceMonthlyPay(b,year+"-"+String(i+1).padStart(2,"0"))).flat();
  return {rows,total:rows.reduce((n,r)=>n+r.amount,0)};
}

// Confirmed schedules count as coverage. A historical average alone doesn't
// prove that a payroll or a renewal was entered.
export const keyCosts=["Payroll","Payroll tax","Benefits","Owner pay","Advertising","Subscription","Insurance"];
export function coverageChecks(input:{
  events:{kind:string;source:string;amount:number;repeat?:string;job:number;simulation?:boolean}[];
  start:string;
  operatingBudget?:OperatingBudget;
  recentStaffCosts?:boolean;
}){
  const b=input.operatingBudget;
  const company=input.events.filter(m=>m.amount<0&&!m.job&&!m.simulation&&m.source!=="Reserve hold");
  const staff=(kind:string)=>kind==="Payroll"||kind==="Benefits";
  const noStaff=!!b?.noStaffThrough&&b.noStaffThrough>=input.start;
  const conflict=noStaff&&(input.recentStaffCosts||company.some(m=>staff(m.kind)));
  const missing=keyCosts.filter(k=>{
    if(staff(k)&&noStaff&&!conflict)return false;
    return !company.some(m=>m.kind===k&&(m.source!=="Allowance"||
      (k==="Owner pay"?!!b?.annual:b?.monthly.some(item=>item.kind===k&&item.amount>0))));
  });
  const checks:string[]=[];
  if(missing.length)checks.push("Confirm dates and amounts for "+missing.map(costName).join(", ")+". Past averages may be included.");
  if(conflict)checks.push("Payroll or benefits appear despite the no-employee setting. Check Costs. All payments stay in the plan.");
  if(!noStaff&&b?.noStaffThrough)checks.push("Your no-employee setting expired on "+b.noStaffThrough+". Check Costs.");
  if((!noStaff||conflict)&&!company.some(m=>m.kind==="Payroll"&&!!m.repeat&&m.repeat!=="Once"))
    checks.push("Check the payroll schedule and employer costs. Leave owner pay separate.");
  return checks;
}
export function monthlyBudget(b:OperatingBudget,key=b.start.slice(0,7)) {
  const index=(Number(key.slice(0,4))-Number(b.start.slice(0,4)))*12+Number(key.slice(5,7))-Number(b.start.slice(5,7));
  const share=(n:number)=>Math.round((index+1)*n/12)-Math.round(index*n/12);
  return [{kind:"Owner pay",amount:share(b.annual)},...b.monthly.map(v=>v.kind==="Vehicle"&&b.annualFuel!==undefined&&Math.round(b.annualFuel/12)===v.amount?
     {...v,amount:share(b.annualFuel)}:v)];
}
export const budgetTotal=(budget:OperatingBudget)=>monthlyBudget(budget).reduce((n,a)=>n+a.amount,0);
export function actualMonths(report:{
    periods:{start:string|null;end:string|null;label:string}[];
    totals:{Expenses?:number[]};
    accounts:{group:string;name:string;amounts:number[]}[]
}):ActualMonth[]{
  const out:ActualMonth[]=[];
  report.periods.forEach((period,i)=>{
    const key=(period.start||period.end||"").slice(0,7);
    if(!/^\d{4}-\d{2}$/.test(key)||report.totals.Expenses?.[i]===undefined)return;
    const lines=report.accounts.filter(a=>a.group==="Expenses"&&a.amounts[i]).map(a=>({
      kind:expenseKind(a.name),name:a.name,amount:Math.round(a.amounts[i]*100)
    }));
    const remaining=Math.round(report.totals.Expenses[i]*100)-lines.reduce((s,l)=>s+l.amount,0);
    if(remaining)lines.push({kind:"Overhead",name:"Other reported operating expenses",amount:remaining});
    out.push({month:key,lines});
  });
  return out;
}
