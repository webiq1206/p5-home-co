import {money,type Forecast,type Job,type Snapshot} from "./model.ts";
import {jobCoverage} from "./projects.ts";
import type {Period} from "./map-reserves.ts";

// Bank cash includes all accounts in scope. Remove each restricted dollar
// once, including any unavailable membership share and temporary check hold.
export function endAvailable(row:Period){
 const last=row.points.at(-1)!;
 return last.cash-(last.plannedTax??last.tax)-(last.plannedOperating??last.operating)-last.restricted;
}

export function cardReview(d:Snapshot,f:Forecast){
 const accounts=(d.reconciliation??[]).filter(c=>c.card);
 const rows=f.events.filter(m=>m.kind==="Card payment"&&m.amount<0);
 const total=rows.reduce((n,m)=>n-m.amount,0);
 const unconfirmed=rows.filter(m=>m.source==="Reserve hold"||m.needsDate&&!m.retimed||m.estimated);
 const issues:string[]=[];
 if(d.cards!==total)issues.push("Card payments differ from recorded balances by "+money(Math.abs(d.cards-total))+". Check for installments or a second payoff.");
 if(unconfirmed.length)issues.push("Check the statement amounts and dates for "+money(unconfirmed.reduce((n,m)=>n-m.amount,0))+" in provisional card payments.");
 if(d.cards>0&&(!accounts.length||accounts.some(a=>a.balance===null)))issues.push("Check missing credit card balances.");
 return {accounts,rows,total,unconfirmed,issues};
}

// Compare the entire remaining base schedule, not a selected month, to
// current recorded cost. Bills are in actuals. Optional changes have a
// separate scope. Paying an issued check cannot create a second expense.
export function costReview(j:Job,events:Forecast["events"]){
 const notes:string[]=[];
 const build=j.constructionPlan;
 if(build?.source==="guide")notes.push("The estimate has no verified construction cost. Check the build price, advance credit and payroll split.");
 if(build?.source==="qbo")notes.push("The construction cost comes from QuickBooks. Check the estimated labor split.");
 const phase=j.progressBasis;
 const labor=j.guide?.labor.reduce((n,[k,v])=>k===(phase==="bank"?"lender":"base")?n+v:n,0)??0;

 const office=j.officePlan;
 const proposed=office?.total||labor;
 if(phase==="bank"&&proposed>0&&(!office||office.draft||office.included!==proposed))
   notes.push("Check how much of "+money(proposed)+" in P5 labor is in the job budget and covered by payroll. No extra deposit is assumed.");
 const {base}=jobCoverage(j,events);
 if(base?.provisional)notes.push("The base cost comparison assumes "+money(base.plannedLabor)+" of labor is covered by payroll. Confirm the remaining share.");
 if(base&&base.difference>0)notes.push("Scheduled base costs exceed the remaining budget by "+money(base.difference)+(base.provisional?" under this labor assumption.":".")+" Check payments and cost allocations.");
 return {notes,base};
}
