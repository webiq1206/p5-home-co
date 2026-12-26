import test from "node:test";
import assert from "node:assert/strict";
import {blank,defaults,plan,sum,type Snapshot} from "../app/admin/finance/cash-forecast/model.ts";
import {coverageChecks,payInYear,type OperatingBudget} from "../app/admin/finance/cash-forecast/cost-rules.ts";

const d:Snapshot={today:"2030-12-26",sync:"",connected:true,fresh:true,warnings:[],bank:40_000_000,operating:40_000_000,
  savings:0,undeposited:0,held:0,tax:0,reserve:0,cards:0,taxDue:0,burn:0,ar:0,ap:0,overdue:0,
  ytd:null,jobs:[],actuals:[],pipeline:[],accounts:[],moves:[]};
const budget:OperatingBudget={
  start:"2031-01-01",payday:"2031-01-15",advertising:"2031-01-01",annual:20_000_000,
  payFrequency:"Semimonthly",payYear:"Calendar",monthly:[]
};
const check=payInYear(budget,"2031").rows[0];
const book={...defaults(),budget};
const half={id:"a",date:check.date,amount:check.amount/2,owner:"A"};

test("calendar targets pay equal halves to the cent while legacy plans retain a rolling year",()=>{
 const f=plan(d,book,"Expected");
 const checks=f.events.filter(m=>m.kind==="Owner pay"&&m.date.startsWith("2031"));
 assert.equal(checks.length,23);
 assert.equal(checks[0].date,"2031-01-15");
 assert.equal(checks.at(-1)?.date,"2031-12-15");
 assert.ok(checks.every(m=>m.amount%2===0));
 assert.equal(sum(checks)/2,-10_000_000);
 assert.equal(payInYear(budget,"2032").total,20_000_000);
 assert.equal(payInYear({...budget,payYear:undefined},"2031").total,19_166_667);
 for(const key of ["01","02","11","12"])for(const day of ["01","15"])for(const annual of [1,234567,37_654_321])
    assert.equal(payInYear({...budget,payday:"2031-"+key+"-"+day,annual},"2031").total,annual);
});

test("unrelated same-day draws, duplicated ids and two withdrawals by one owner cannot hide a second check",()=>{
 const run=(ownerPayPosted:Snapshot["ownerPayPosted"])=>plan({...d,today:check.date,ownerPayPosted},book,"Expected");
 const other={...half,amount:12000};
 assert.equal(run([other]).days[0].outgoing,check.amount);
 assert.deepEqual(run([other]).unmatchedDraws,[other]);
 assert.equal(run([half,half]).days[0].outgoing,half.amount);
 const repeated=run([half,{...half,id:"b"}]);
 assert.equal(repeated.days[0].outgoing,half.amount);
 assert.ok(repeated.errors.some(e=>e.includes("same check")));
 assert.equal(run([half,{...half,id:"b",owner:"B"}]).days[0].outgoing,0);
});

test("a missed check is held once until a match or dated postponement, including after month end",()=>{
 const snap={...d,today:"2031-02-01",ownerPayPosted:[half]};
 const f=plan(snap,book,"Expected");
 assert.equal(f.plannedHolds,half.amount);
 assert.ok(f.payLedger[0].withheld);
 assert.equal(f.events.filter(m=>m.source==="Pay review").length,1);
 assert.equal(f.safe,0);
 const postponed=blank("Move one check","move");
 postponed.changes=[{id:"payday:"+check.date,date:"2031-02-06",skip:false}];
 const moved=plan({...snap,ownerPayPosted:[]},book,"Expected",postponed);
 assert.equal(moved.plannedHolds,0);
 assert.equal(moved.events.find(m=>m.date==="2031-02-06")?.amount,-check.amount);
 const remainder=plan(snap,book,"Expected",postponed);
 assert.equal(remainder.events.find(m=>m.date==="2031-02-06")?.amount,-half.amount);
 const matched=plan({...snap,ownerPayPosted:[half,{...half,id:"b",owner:"B"}]},book,"Expected");
 assert.equal(matched.plannedHolds,0);
 assert.equal(matched.days[0].outgoing,payInYear(budget,"2031").rows[1].amount);
});

test("excluding a job retains its unpaid confirmed manual commitments even after the payment date",()=>{
 const b=defaults();
 b.base.entries=[{id:"sub",amount:-14000,job:7,kind:"Contractor",label:"Finish work",estimated:false,
    repeat:"Once",end:"",date:"2030-12-23",included:true}];
 const s=blank("Remove job","stop");
 s.cancel=[7];
 const f=plan(d,b,"Expected",s);
 assert.equal(sum(f.events),-14000);
 assert.equal(f.events[0].committed,true);
 assert.equal(f.events[0].date,d.today);
 assert.equal(f.plannedHolds,14000);
});

test("no-employee confirmation expires, never hides payroll or tax and does not suppress real costs",()=>{
 const noStaff={...budget,noStaffThrough:"2031-03-31",monthly:[{kind:"Advertising",amount:120000}]};
 const f=plan(d,{...book,budget:noStaff},"Expected");
 const messages=coverageChecks(f).join(" ");
 assert.doesNotMatch(messages,/Employee benefits|Owner pay|Marketing|payroll schedule/i);
 assert.match(messages,/Payroll taxes/);
 assert.match(coverageChecks({...f,start:"2031-04-01"}).join(" "),/expired/);
 assert.match(coverageChecks({...f,recentStaffCosts:true}).join(" "),/despite/);
 assert.ok(f.events.some(m=>m.kind==="Advertising"));
 assert.match(coverageChecks({...f,operatingBudget:undefined}).join(" "),/Owner pay/);
});
