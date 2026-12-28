import assert from "node:assert/strict";
import test from "node:test";
import {defaults,plan,type Job,type Snapshot} from "../app/admin/finance/cash-forecast/model.ts";
import {progressSnapshot,type ProgressPlan} from "../app/admin/finance/cash-forecast/progress-plan.ts";
import {incomeFor} from "../app/admin/finance/cash-forecast/income.ts";
import {decisions} from "../app/admin/finance/cash-forecast/cfo.ts";
import {mapFor} from "../app/admin/finance/cash-forecast/map-reserves.ts";
import {monthlyMoney} from "../app/admin/finance/cash-forecast/monthly-money.ts";
import {endAvailable} from "../app/admin/finance/cash-forecast/map-review.ts";
import {mapExportData} from "../app/admin/finance/cash-forecast/map-export.ts";
import {reconcileMap} from "../app/admin/finance/cash-forecast/map-reconciliation.ts";
import {traceCashLow} from "../app/admin/finance/cash-forecast/cash-trail.ts";
import {reserveBalance} from "../app/admin/finance/cash-forecast/reserve-summary.ts";

const today="2031-01-01",due="2031-02-12",finish="2031-12-31";
const schedule:ProgressPlan={asOf:today,jobs:[{key:"sample",invoice:"",mode:"fixed",contract:100000,
  received:20000,held:0,spent:0,budget:40000,holds:[],
  draws:[[due,"Final",80000,80000,"base","R!1",""]],
  lines:[["03",100000,40000,0,[0,1],"12","7"]],
  costs:[[due,"Part one",20000,"base","C!1"],["2031-03-01","Part two",20000,"base","C!2"]]}]};

function refresh(budget:number,bank=100000,pause=false){
 const job:Job={id:1,registryKey:"sample",name:"Example",brand:"Test",signed:true,status:"Active",
   contract:100000,approved:0,pending:0,collected:20000,unbilled:80000,open:0,
   liveCost:true,budget,actual:0,paid:0,remaining:budget,committed:0,gross:100000-budget,net:null,
   earned:0,held:0,start:today,finish:"2031-03-31",notes:[],
   incomePlan:{revenue:100000,cost:budget,office:0},
   costLines:[{docId:"12",lineId:"7",division:"03",price:100000,budget,projection:budget,actual:0,committed:0,complete:false}]};
 const source:Snapshot={today,bank,operating:bank,savings:0,undeposited:0,held:0,tax:0,reserve:50000,
   cards:0,taxDue:0,burn:0,ar:0,ap:0,overdue:0,ytd:null,sync:today,connected:true,fresh:true,
   reserveBuild:{start:today,finish,protected:0},
   taxBasis:{rate:0.25,confirmed:true,calculated:0,book:0,source:"Fixture"},
   jobs:[job],moves:[],actuals:[],warnings:[],pipeline:[],accounts:[{name:"Checking",balance:bank}]};
 const d=progressSnapshot(source,structuredClone(schedule));
 const b=defaults();
 b.rules.minimum=0;
 if(pause)b.base.reservePlan={priority:"Tax",lookAhead:180,caps:[{tax:0,operating:0,date:today,end:finish}]};
 const f=plan(d,b,"Expected"),report=decisions(d,f,b,"Expected",undefined,false);
 const earnings=incomeFor(f,undefined,today,finish,"Expected",b.rules);
 const view=mapFor(d,f,b,undefined,report);
 const year=view.years[0],end=year.points.at(-1)!;
 const monthly=monthlyMoney(d,f,report);
 assert.deepEqual(view.failures,[]);
 return {d,f,view,earnings,year,end,monthly};
}

test("budget revisions propagate through split payments, earnings, tax, daily balances, reports and exports",()=>{
 for(const budget of [40000,47001,35007,40000]){
   const {d,f,view,earnings,year,end,monthly}=refresh(budget);
   const tax=Math.round((100000-budget)*0.25);
   assert.equal(earnings.profit,100000-budget);
   assert.equal(year.incoming,80000);
   assert.equal(year.outgoing,budget);
   assert.equal(f.events.filter(m=>m.amount<0).length,2);
   assert.equal(year.closing,180000-budget);
   assert.equal(year.budgetTax,tax);
   assert.equal(end.plannedTax,tax);
   assert.equal(year.budgetOperating,50000);
   assert.equal(endAvailable(year),year.closing-tax-50000);
   assert.equal(mapExportData(d,view).sections[2].rows[0][7],endAvailable(year));
   for(const [i,row] of view.months.entries()){
     assert.equal(monthly[i].afterSavings,endAvailable(row));
     assert.equal(monthly[i].savings.budgetTax,row.budgetTax);
     assert.equal(reserveBalance(d,view.days,row.end)?.after,endAvailable(row));
     assert.equal(traceCashLow(view,row.low)?.after,row.low.outside+row.low.incoming);
     assert.equal(view.halves[2*i].budgetOperating+view.halves[2*i+1].budgetOperating,row.budgetOperating);
     assert.equal(view.halves[2*i].budgetTax+view.halves[2*i+1].budgetTax,row.budgetTax);
   }
 }
});

test("insufficient transfer capacity and pauses never cancel required funding or overstate spending cash",()=>{
 const {year,end,d,f,view}=refresh(40000,5000,true);
 assert.equal(end.operating+end.tax,0);
 assert.deepEqual([year.closing,end.plannedOperating,end.plannedTax,endAvailable(year)],[45000,50000,15000,-20000]);
 assert.equal(view.days.at(-1)!.plannedOperating,50000);
 assert.equal(view.years[1].budgetOperating+view.years[1].budgetTax,0);
 assert.ok(year.low.outside<=-20000);
 assert.ok(!view.available);
 assert.equal(mapExportData(d,view).sections.find(t=>t.title==="Required reserves")!.rows[0].at(-1),20000);
 end.plannedOperating-=1;
 assert.match(reconcileMap(d,f,view)[0],/reserve/);
});

test("transfers that catch up in a later year cannot spend the same cash twice",()=>{
 const {view,year}=refresh(40000,100000,true);
 const later=view.years[1];
 assert.equal(year.toOperating+year.toTax,0);
 assert.equal(later.toOperating+later.toTax,65000);
 assert.equal(later.budgetOperating+later.budgetTax,0);
 assert.equal(endAvailable(year),endAvailable(later));
});

test("an older saved override cannot erase the required operating goal or count it as cash in savings",()=>{
 const {d}=refresh(40000);
 const b=defaults();
 d.reserveBuild!.required=10_000_000;
 b.rules.reserve=0;
 const f=plan(d,b,"Expected"),view=mapFor(d,f,b,undefined,decisions(d,f,b,"Expected",undefined,false));
 const closing=view.years[0].points.at(-1)!;
 assert.deepEqual(view.failures,[]);
 assert.equal(view.operatingGoal,10_000_000);
 assert.equal(closing.plannedOperating,10_000_000);
 assert.equal(view.years[0].budgetOperating,10_000_000);
 assert.equal(d.savings,0);
 assert.equal(endAvailable(view.years[0]),closing.cash-10_000_000-closing.plannedTax);
});

test("incomplete job earnings flag the tax estimate on screen and in reports",()=>{
 const {d}=refresh(40000);
 const b=defaults();
 d.jobs[0].incomePlan=null;
 const f=plan(d,b,"Expected"),view=mapFor(d,f,b,undefined,decisions(d,f,b,"Expected",undefined,false));
 assert.match(view.taxReview??"",/incomplete.*Example/);
 assert.equal(view.available,null);
 assert.ok(mapExportData(d,view).notes.includes(view.taxReview!));
});
