import assert from "node:assert/strict";
import {test} from "node:test";
import {day,defaults,goalOn,plan,type Day,type Snapshot} from "../app/admin/finance/cash-forecast/model.ts";
import {decisions,type PositionDay} from "../app/admin/finance/cash-forecast/cfo.ts";
import {distribute,mapFor,type Policy} from "../app/admin/finance/cash-forecast/map-reserves.ts";
import {reserveProgress} from "../app/admin/finance/cash-forecast/reserve-summary.ts";
import {monthlyMoney} from "../app/admin/finance/cash-forecast/monthly-money.ts";

const today="2026-12-27",start="2026-12-23",finish="2027-12-23";
const bank=20_000_000,reserve=10_000_000;
const data:Snapshot={today,bank,operating:bank,savings:0,tax:0,reserve,cards:0,
 ar:0,ap:0,held:0,overdue:0,ytd:0,undeposited:0,taxDue:0,burn:0,connected:true,fresh:true,sync:today,
 warnings:[],accounts:[{name:"Bank",balance:bank}],actuals:[],moves:[],pipeline:[],jobs:[],balanceSync:today,
 reserveBuild:{start,finish,protected:0},taxBasis:{rate:0,confirmed:true,calculated:0,book:0,source:"Fixture"}};
function setup(caps:Policy["caps"]=[],override?:string){
 const book=defaults();
 book.rules.minimum=1_000_000;
 book.rules.savingsBy=override;
 book.base.reservePlan={priority:"Tax",lookAhead:180,caps};
 const f=plan(data,book,"Expected"),report=decisions(data,f,book,"Expected",undefined,false);
 const view=mapFor(data,f,book,undefined,report);
 return {view,rows:monthlyMoney(data,f,report)};
}

test("24 equal 1st and 15th targets reach the full operating goal by the last eligible date",()=>{
 const {view,rows}=setup();
 const due=view.days.filter(p=>p.due&&p.date<=finish);
 assert.equal(due.length,24);
 assert.equal(view.operatingGoal,reserve);
 assert.equal(view.operatingDeadline,finish);
 assert.deepEqual(view.failures,[]);
 for(const [i,p] of due.entries()){
   assert.equal(p.date,"2027-"+String(1+Math.floor(i/2)).padStart(2,"0")+(i%2?"-15":"-01"));
   assert.equal(p.operatingTarget,Math.round((i+1)*reserve/24));
   assert.equal(p.operating,p.operatingTarget);
   assert.ok([416666,416667].includes(p.toOperating));
   assert.equal(p.opGap,0);
   assert.equal(p.transfer?.operatingReason,undefined);
 }
 assert.equal(view.days.find(p=>p.date===finish)?.operating,reserve);
 assert.deepEqual([view.all.incoming,view.all.outgoing,view.all.closing,view.all.toOperating],[0,0,bank,reserve]);
 assert.ok(view.days.every(p=>p.cash===bank&&p.outside===bank-p.operating&&(!p.toOperating||p.due)));
 for(const [i,m] of view.months.entries()){
   const last=m.points.at(-1)!;
   assert.equal(rows[i].savings.operating,last.operating);
   assert.equal(rows[i].goal,last.operatingTarget);
   assert.equal(rows[i].unfunded,last.opGap);
   assert.equal(rows[i].savings.toOperating,m.toOperating);
 }
});

test("pausing then capping operating savings carries every missing cent until the next open date",()=>{
 const {view}=setup([{date:"2027-01-01",end:"2027-01-01",operating:0},
   {date:"2027-01-15",end:"2027-01-15",operating:200_000}]);
 const [a,b,c]=view.days.filter(p=>p.due);
 assert.deepEqual([a.toOperating,a.opGap,b.toOperating,b.opGap,c.toOperating,c.opGap],[0,416667,200000,633333,1050000,0]);
 assert.match(a.transfer!.operatingReason!,/Paused/);
 assert.match(b.transfer!.operatingReason!,/2,000.00/);
 const progress=reserveProgress(view,b);
 assert.equal(progress.remaining,9_800_000);
 assert.equal(progress.operatingCatchUp,"2027-02-01");
 assert.equal(progress.reached,"2027-12-15");
 assert.equal(progress.deadlineGap,0);
 assert.equal(view.all.closing,bank);
});

test("custom deadlines use the last eligible date, including a 1st or 15th exactly on a boundary",()=>{
 const {view}=setup([],"2027-02-12");
 assert.equal(view.operatingDeadline,"2027-02-12");
 assert.equal(view.days.find(p=>p.operating===reserve)?.date,"2027-02-01");
 const leap={...data,reserveBuild:{start:"2028-02-15",finish:"2028-03-01",protected:0}};
 assert.equal(goalOn(leap,reserve,"2028-02-14"),0);
 assert.equal(goalOn(leap,reserve,"2028-02-15"),reserve/2);
 assert.equal(goalOn(leap,reserve,"2028-02-29"),reserve/2);
 assert.equal(goalOn(leap,reserve,"2028-03-01"),reserve);
});

const date="2027-01-01";
const policy:Policy={priority:"Tax",minimum:10000,lookAhead:2,caps:[]};
const morning:Day={date,opening:100000,low:100000,cash:100000,lowDate:date,operatingGoal:100000,
 incoming:0,outgoing:0,items:[]};
const now:PositionDay={date,bank:100000,bankLow:100000,inflow:0,outflow:0,pay:0,jobMoney:0,tax:0,debt:0,
 goal:100000,left:100000,low:100000,room:0,ownRoom:0};
const tomorrow={...now,date:day(date,1)};

test("a pause in tax transfers never frees tax-first cash for the operating reserve",()=>{
 const paused={...policy,caps:[{date,end:date,tax:0}]};
 const [point]=distribute(data,[morning],[{...now,tax:40000},{...tomorrow,tax:60000}],paused);
 assert.deepEqual([point.toTax,point.taxGap,point.toOperating,point.opGap],[0,40000,30000,70000]);
 assert.equal(point.transfer?.operatingLimit?.date,tomorrow.date);
 assert.equal(point.transfer?.operatingLimit?.tax,60000);
 assert.match(point.transfer!.taxReason!,/Paused/);
 assert.match(point.transfer!.operatingReason!,/300\.00.*Jan 2, 2027/);
});

test("identify the tightest day before deposits including bank holds, client money and outstanding loans",()=>{
 const d={...data,bankRecord:{date,account:"a",book:100000,from:100000,current:100000,available:97000,
   hold:3000,share:2500,shareAvailable:0,other:0,issued:10,owner:10,rows:[]}};
 const bill={...tomorrow,bankLow:40000,bank:140000,jobMoneyBefore:25000,jobMoney:90000,debtBefore:5000,debt:40000};
 const [point]=distribute(d,[morning],[now,bill],policy);
 assert.equal(point.toOperating,0);
 assert.equal(point.opGap,100000);
 assert.deepEqual(point.transfer?.operatingLimit,{date:tomorrow.date,beforeDeposits:true,bank:40000,
   restricted:5500,jobs:25000,principal:5000,minimum:10000,operating:0,tax:0,room:-5500});
 assert.match(point.transfer!.operatingReason!,/55\.00 short.*Jan 2, 2027/);
 const [released]=distribute({...d,holdRelease:tomorrow.date},[morning],[now,bill],policy);
 assert.equal(released.transfer?.operatingLimit?.restricted,2500);
 assert.equal(released.transfer?.operatingLimit?.room,-2500);
});

test("receipts restrict only cash already received, and incomplete coverage blocks funding",()=>{
 const loan={...tomorrow,bankLow:60000,bank:160000,jobMoneyBefore:0,jobMoney:60000,debtBefore:0,debt:40000};
 const [p]=distribute(data,[morning],[now,loan],policy);
 assert.equal(p.toOperating,50000);
 const [blocked]=distribute(data,[morning],[now],policy);
 assert.equal(blocked.toOperating,0);
 assert.match(blocked.transfer!.operatingReason!,/More dates/);
});
