import assert from "node:assert/strict";
import {test} from "node:test";
import {cardReview,costReview,endAvailable} from "../app/admin/finance/cash-forecast/map-review.ts";
import type {Forecast,Job,Move,Snapshot} from "../app/admin/finance/cash-forecast/model.ts";
import type {Period} from "../app/admin/finance/cash-forecast/map-reserves.ts";

const fixed={id:11,contract:200000,approved:0,budget:150000,actual:22000,unpostedCost:5000,
  progressBasis:"fixed",guide:{labor:[["base",18000],["change",3500]]}} as Job;
const trade={id:"out",job:11,source:"Progress plan",amount:-105500,kind:"Project cost",planPhase:"base"} as Move;
test("a base overrun never recreates an issued check, open bill or optional cost",()=>{
 const rows=[trade,{...trade,id:"checked",source:"Issued payment",amount:-5000},
   {...trade,id:"bill",source:"QuickBooks",kind:"Bill",amount:-1200},
   {...trade,id:"option",planPhase:"change",amount:-20000}];
 const prior=structuredClone(rows);
 const audit=costReview(fixed,rows);
 assert.deepEqual(audit.base,{posted:22000,issued:5000,plannedLabor:18000,provisional:true,remaining:105000,scheduled:105500,difference:500});
 assert.match(audit.notes.join(" "),/exceed/);
 assert.deepEqual(rows,prior);
 assert.equal(costReview({...fixed,actual:27000,unpostedCost:0},[trade]).base?.difference,500);
 assert.equal(costReview({...fixed,approved:1000},[trade]).base,undefined);
});
test("uncertain payroll overlap remains visible and never releases outside costs",()=>{
 const j={...fixed,progressBasis:"bank",guide:{...fixed.guide!,labor:[["lender",6750]]}} as Job;
 const before=structuredClone(j);
 assert.match(costReview(j,[trade]).notes.join(" "),/67.50/);
 assert.deepEqual(j,before);
});
test("card date holds and extra manual payoffs cannot quietly pass review",()=>{
 const d={cards:5000,reconciliation:[{id:"a",name:"Example",balance:5000,card:true}]} as Snapshot;
 const card={kind:"Card payment",amount:-5000,source:"Reserve hold",needsDate:true} as Move;
 const f={events:[card]} as Forecast;
 assert.equal(cardReview(d,f).unconfirmed.length,1);
 const result=cardReview(d,{...f,events:[card,{...card,id:"other",source:"Operating plan"}]});
 assert.ok(result.issues.some(issue=>issue.includes("second payoff")));
 assert.equal(result.total,10000);
});
test("cash at close deducts funded savings and unavailable funds just once",()=>{
 const p={points:[{cash:60000,tax:1000,operating:2000,restricted:3500}]} as Period;
 assert.equal(endAvailable(p),53500);
 p.points[0].restricted=500;
 assert.equal(endAvailable(p),56500);
});
import {collectIssues,jobCoverage,type ForecastJob} from "../app/admin/finance/cash-forecast/projects.ts";
import {reviewLedger} from "../app/admin/finance/cash-forecast/job-register.ts";

test("all fixed-job checks agree on the variance, and posted labor cannot be deducted again",()=>{
 const j={...fixed,remaining:128000,name:"Example job",signed:true,open:0,collected:0,unbilled:fixed.contract} as ForecastJob;
 const d={today:"2030-01-01",moves:[],jobs:[j]} as unknown as Snapshot;
 const selected=new Set([j.id]);
 const events=[{...trade,date:d.today}];
 const issues=collectIssues(d,[j],selected,[],[],events,[]);
 const f={jobs:[j],selected,events,pending:[],removed:[],issues} as unknown as Forecast;
 const row={start:d.today,end:d.today,incoming:0,outgoing:105500,opening:200000,closing:94500} as Period;
 const result=reviewLedger(d,f,row);
 assert.ok(result.matched);
 assert.equal(result.jobs[0].base?.difference,500);
 assert.match(result.issues.join(" "),/exceed/);
 assert.doesNotMatch(result.issues.join(" "),/remaining costs needs dates|Check remaining costs/);
 for(const left of [0,8000]){
   const part={...j,salaryAssigned:18000,salaryRemaining:left,actual:j.actual+18000-left};
   assert.equal(jobCoverage(part,events).base?.plannedLabor,left);
   assert.equal(jobCoverage(part,events).base?.difference,500);
   assert.equal(jobCoverage(part,events).uncoveredCosts,0);
 }
});

import {scheduleChecks} from "../app/admin/finance/cash-forecast/job-register.ts";
test("the full-plan spending check includes provisional card dates and missing job links",()=>{
 const day="2031-01-05";
 const d={register:{documents:[],issues:[],active:0,linked:0},bank:7000,cards:5000,jobs:[],
   reconciliation:[{id:"a",name:"Example",balance:5000,card:true}]} as unknown as Snapshot;
 const payment={id:"card",date:day,kind:"Card payment",amount:-5000,source:"Operating plan",estimated:true} as Move;
 const f={start:day,end:day,events:[payment],days:[{cash:2000,incoming:0,outgoing:5000}],
   pending:[],removed:[],jobs:[]} as unknown as Forecast;
 assert.match(scheduleChecks(d,f).join(" "),/provisional card/);
 payment.estimated=false;
 assert.deepEqual(scheduleChecks(d,f),[]);
 d.register!.issues.push("Unlinked project");
 assert.deepEqual(scheduleChecks(d,f),["Unlinked project"]);
});

import {createHash} from "node:crypto";
import {declinedAllowance,type ProgressPlan} from "../app/admin/finance/cash-forecast/progress-plan.ts";
import {pendingDeposits,type BankRecord} from "../app/admin/finance/cash-forecast/bank-record.ts";
import {restrictedCash} from "../app/admin/finance/cash-forecast/bank-opening.ts";
const digest=(data:unknown)=>createHash("sha256").update(JSON.stringify(data)).digest("hex");
test("a declined quote matches one original lender allowance only",()=>{
 const input={contract:11000,mode:"bank",costs:[["2031-01-01","01 Fixture #01, verify",1250,"lender","a"]]} as ProgressPlan["jobs"][number];
 const signature=digest([11000,"fixture","01",1250]);
 assert.equal(declinedAllowance(input,signature),0);
 assert.equal(declinedAllowance({...input,mode:"fixed"},signature),-1);
 assert.equal(declinedAllowance({...input,contract:11001},signature),-1);
 assert.equal(declinedAllowance({...input,costs:[...input.costs,...input.costs]},signature),-1);
 input.costs[0][2]++;
 assert.equal(declinedAllowance(input,signature),-1);
});
test("a temporary hold inside an unassigned deposit cannot deduct it twice",()=>{
 const rows=[["2031-01-02",2100],["2031-01-03",53000]];
 const record={rows:[["2031-01-03","Deposit",53000,null],["2031-01-02","Mobile deposit",2100,null],
    ["2031-01-03","Cleared",53000,53000],["2031-01-04","Verification",25,null]],
    hold:14000,share:80,shareAvailable:0} as BankRecord;
 const signature=digest(rows);
 assert.deepEqual(pendingDeposits({...record,rows:record.rows.slice(1)},signature),{});
 const bankRecord={...record,...pendingDeposits(record,signature)};
 const d={bankRecord,holdRelease:"2031-01-10"} as Snapshot;
 assert.equal(restrictedCash(d,"2031-01-09"),55180);
 assert.equal(restrictedCash(d,"2031-01-10"),55180);
 assert.equal(restrictedCash({...d,bankPreview:true},"2031-01-10"),0);
});
