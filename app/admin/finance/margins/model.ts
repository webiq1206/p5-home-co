import type { ProjectView } from "../../../lib/finance/dashboard.ts";

export type Money = number | null;
export type Values = { revenue: Money; cost: Money; office: Money };
export type MarginRow = Values & {
  id: number; code: string; name: string; date: string;
  profit: Money; before: Money; reasons: string[];
};
export type MarginTotal = {
  count: number; revenue: number; cost: number; office: number; profit: number; before: number;
};
export type MarginReport = {
  basis: "estimate" | "actual"; period: string; subtitle: string; asOf: string;
  sync: string; warning: string; rows: MarginRow[]; total: MarginTotal; omitted: number;
};
const usd = new Intl.NumberFormat("en-US", { style:"currency",currency:"USD" });
const pct = new Intl.NumberFormat("en-US", { style:"percent",minimumFractionDigits:2,maximumFractionDigits:2 });
export const dollars = (n:Money) => n === null ? "N/A" : usd.format(n/100);
export const percent = (n:Money, base:Money) => n === null || base === null || base<=0 ? "N/A" : pct.format(n/base);
export const toCents = (value:number) => Math.round(100*value);
export const boiseDate = (when:Date) => new Intl.DateTimeFormat("en-CA", {
  timeZone:"America/Boise",year:"numeric",month:"2-digit",day:"2-digit"
}).format(when);
export const displayTime = (when:Date) => when.toLocaleString("en-US", {
  timeZone:"America/Boise",month:"short",day:"numeric",year:"numeric",hour:"numeric",minute:"2-digit",timeZoneName:"short"
});
export const validDay = (s:string) => /^(19|20|21)\d\d-\d\d-\d\d$/.test(s) &&
  Number.isFinite(Date.parse(s)) && new Date(s).toISOString().slice(0,10)===s;
export type Window = {start:string;end:string};
export function rangeFor(preset:string,year:string,today:string,custom:Window):Window|null {
  if(preset==="all")return {start:"",end:""};
  if(preset==="custom")return validDay(custom.start)&&validDay(custom.end)&&custom.start<=custom.end?custom:null;
  if(preset==="ytd")return {start:today.slice(0,4)+"-01-01",end:today};
  if(!/^(19|20|21)\d\d$/.test(year)||! /^(year|q[1-4]|h[12]|m([1-9]|1[012]))$/.test(preset))return null;
  const size=preset==="year"?12:preset.startsWith("h")?6:preset.startsWith("q")?3:1;
  const first=preset==="year"?0:(Number(preset.slice(1))-1)*size;
  const iso=(m:number,d:number)=>new Date(Date.UTC(+year,m,d)).toISOString().slice(0,10);
  return {start:iso(first,1),end:iso(first+size,0)};
}

export function amounts(input:Values) {
  const {revenue,cost,office}=input;
  const profit=revenue===null || cost===null ? null : revenue-cost;
  return {profit,before:profit===null || office===null ? null : profit+office};
}

// Both columns always use exactly the same jobs and denominator, including losses.
export function totalFor(rows:MarginRow[]):MarginTotal {
  const sum={count:0,revenue:0,cost:0,office:0,profit:0,before:0};
  const seen=new Set<number>();
  for(const row of rows){
    if(seen.has(row.id))throw new Error("Duplicate project in margin report");
    seen.add(row.id);
    if(row.revenue===null||row.cost===null||row.office===null||row.profit===null||row.before===null)continue;
    sum.count++;
    for(const k of ["revenue","cost","office","profit","before"] as const){
      sum[k]+=row[k]!;
      if(!Number.isSafeInteger(sum[k]))throw new Error("Check the project amounts");
    }
  }
  return sum;
}

export function estimateRow(v:ProjectView,date="",issue=""):MarginRow {
  const {head:h,result:r,books:b,allocation:a,labor,linesWithoutBudget,target:t}=v;
  const reasons:string[]=[];
  const manualChanges=v.changeOrders.filter(c=>c.status==="approved"&&!c.qboEstimateId)
    .reduce((total,c)=>total+toCents(c.price),0);
  const price=toCents(r.revisedContract);
  const budget=toCents(r.revisedBudget);
  if(issue)reasons.push(issue);
  if(["Draft","Proposal","Contract Pending","Cancelled"].includes(h.status))reasons.push("No active contract for this status.");
  if(!t || t.basis!=="Net contract"||price<=0)reasons.push("Confirm a fixed price. Caps, bids and advances are excluded.");
  if(t?.conflict)reasons.push("Reconcile the contract with the worksheet.");
  if(!h.qboCustomerId||!b?.connected)reasons.push("Check the QuickBooks project link.");
  else if(!b.estimates.length || price!==b.price+manualChanges)reasons.push("Reconcile the accepted price and changes in QuickBooks.");
  if(b?.notes.some(note=>note.includes("currency")))reasons.push("Check reporting currency.");
  const revenue=reasons.length?null:price;
  const problems:string[]=[];
  if(budget<=0 || linesWithoutBudget)problems.push("Complete the cost budget.");
  if(b?.estimates.some(e=>e.conflict)||b?.notes.some(note=>note.includes("differs from the QuickBooks budget")) ||
    (b?.complete&&b.budget!==budget))problems.push("QuickBooks and P5 cost figures need review.");
  if(b?.native && !b.native.archived && b.native.state==="LOCKED" &&
    !(Date.now()-Date.parse(b.native.updated)<36*3600000))problems.push("Refresh the linked budget.");
  if(!a || !h.office || h.office.draft || labor.invalid || labor.salary>r.revisedBudget ||
    a.credit>r.revisedBudget || a.total<0 || a.total>r.revisedBudget+r.companyCost)problems.push("Verify office hours and the included payroll split on Costs.");
  if(v.lines.length && v.changeOrders.some(c=>c.status==="approved"&&c.cost!==0) &&
    toCents(r.revisedBudget-r.originalBudget)!==v.changeOrders.filter(c=>c.status==="approved").reduce((n,c)=>n+toCents(c.cost),0))
    problems.push("Match approved change costs to the revised line budget.");
  // companyCost already nets out office labor included within the cost budget.
  const cost=problems.length?null:budget+toCents(r.companyCost);
  const office=cost===null||!a?null:toCents(a.total);
  reasons.push(...problems);
  if(b?.stale)reasons.push("Last saved estimate. Check sync.");
  if(b&&!b.complete&&cost!==null)reasons.push("P5 budget. QuickBooks cost detail is incomplete.");
  if(r.budgetVariance<0)reasons.push("Forecast exceeds budget by "+dollars(toCents(-r.budgetVariance))+".");
  const values={revenue,cost,office};
  return {id:h.id,name:h.name,code:h.p5Id,date,...values,...amounts(values),reasons};
}
