import test from "node:test";
import assert from "node:assert/strict";
import {goalOn,plan,defaults,periods,type Snapshot} from "../app/admin/finance/cash-forecast/model.ts";
import {reserveCheck} from "../app/admin/finance/cash-forecast/reserve-check.ts";
const data:Snapshot={today:"2030-12-24",connected:true,fresh:true,sync:"",warnings:[],bank:100000,
 operating:98000,savings:2000,undeposited:0,tax:5000,reserve:120001,held:0,ap:0,ar:0,cards:0,taxDue:0,
 burn:0,overdue:0,jobs:[],moves:[],pipeline:[],accounts:[],actuals:[],ytd:null,
 reserveBuild:{start:"2030-12-23",finish:"2031-12-23",protected:2000}};
test("taxes and existing savings stay covered. Twice-monthly targets rise to the exact cent without resetting on refresh",()=>{
 const target=(date:string)=>goalOn(data,data.reserve,date);
 assert.equal(target("2030-12-31"),7000);
 assert.equal(target("2031-01-01"),10000);
 assert.equal(target("2031-01-15"),15000);
 assert.equal(target("2031-01-22"),15000);
 assert.equal(target("2031-01-23"),15000);
 assert.equal(target("2031-02-22"),25000);
 assert.equal(target("2031-06-23"),65001);
 assert.equal(target("2031-12-23"),125001);
 assert.equal(target("2032-12-23"),125001);
 assert.equal(goalOn(data,0,"2031-12-23"),7000);
 assert.equal(goalOn({...data,today:"2031-07-01"},data.reserve,"2031-07-01"),70001);
});
test("falling behind on savings never creates a cash payment or a negative bank balance",()=>{
 const b=defaults(),f=plan(data,b,"Expected"),r=reserveCheck(f);
 assert.equal(f.breach,"2031-10-01");
 assert.equal(f.free,93000);
 assert.equal(f.gap,25001);
 assert.equal(f.events.length,0);
 assert.equal(f.cash,100000);
 assert.equal(r.firstNegative,undefined);
 assert.equal(r.gap,25001);
 assert.equal(r.worstGoal.date,"2031-12-15");
 assert.equal(r.firstReserve,"2031-10-01");
 assert.equal(periods(f.days,"Month")[1].goal,15000);
 assert.equal(plan({...data,reserveBuild:undefined},b,"Expected").free,-25001);
});
test("a stretch target is a comparison only, and a smaller one is flagged",()=>{
 const b=defaults();
 const ref=plan(data,b,"Expected");
 b.rules.stretch=220000;
 const f=plan(data,b,"Expected");
 assert.equal(f.stretch,220000);
 assert.equal(f.cash,ref.cash);
 assert.equal(f.gap,ref.gap);
 assert.equal(f.free,ref.free);
 b.rules.stretch=1;
 assert.ok(plan(data,b,"Expected").errors.some(m=>m.includes("stretch")));
});
test("a later refresh still uses the original deadline before any subsequent cash arrives",()=>{
 const later={...data,today:"2031-01-14",moves:[{id:"windfall",job:0,source:"Registry",label:"Later income",date:"2031-12-24",amount:50000,estimated:true,kind:"Other income"}]};
 const f=plan(later,defaults(),"Expected");
 const check=reserveCheck(f,data.reserveBuild!.finish);
 assert.equal(check.deadline?.date,"2031-12-23");
 assert.equal(check.deadline?.available,100000);
 assert.equal(check.deadline?.short,25001);
 assert.equal(check.monthly.at(-1)?.available,150000);
});
