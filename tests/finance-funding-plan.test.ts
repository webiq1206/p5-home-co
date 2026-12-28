import assert from "node:assert/strict";
import {test} from "node:test";
import {defaults,plan,type Snapshot} from "../app/admin/finance/cash-forecast/model.ts";
import {decisions} from "../app/admin/finance/cash-forecast/cfo.ts";
import {mapFor,type Policy} from "../app/admin/finance/cash-forecast/map-reserves.ts";
import {closingFunds,fundingPace,fundingSteps} from "../app/admin/finance/cash-forecast/funding-plan.ts";

const start="2031-01-01",finish="2031-12-31";
function build(caps:Policy["caps"]=[],today=start,saved=0,bank=20_000_000,protectedOpening=0){
 const d:Snapshot={today,bank,operating:bank-saved,savings:saved,tax:0,reserve:10_000_000,cards:0,
   ar:0,ap:0,held:0,overdue:0,ytd:0,undeposited:0,taxDue:0,burn:0,connected:true,fresh:true,sync:today,
   warnings:[],accounts:[{name:"Bank",balance:bank}],actuals:[],moves:[],pipeline:[],jobs:[],balanceSync:today,
   reserveBuild:{start,finish,protected:protectedOpening},taxBasis:{rate:0,confirmed:true,calculated:0,book:0,source:"Fixture"}};
 const b=defaults();
 b.rules.minimum=1_000_000;
 b.base.reservePlan={priority:"Tax",lookAhead:180,caps};
 const f=plan(d,b,"Expected");
 const view=mapFor(d,f,b,undefined,decisions(d,f,b,"Expected",undefined,false));
 assert.deepEqual(view.failures,[]);
 return view;
}

test("missed and capped installments stay in the schedule to the cent until funded",()=>{
 const v=build([{date:start,end:"2031-01-31",operating:0},{date:"2031-02-01",end:"2031-02-01",operating:50_000}]);
 const steps=[...fundingSteps(v).values()];
 assert.deepEqual(steps.slice(0,4).map(s=>[s.carried,s.newDue,s.added,s.behind]),[
   [0,416667,0,416667],[416667,416666,0,833333],[833333,416667,50000,1200000],[1200000,416667,1616667,0]]);
 const pace=fundingPace(v);
 assert.deepEqual([pace.count,pace.average,pace.next?.date,pace.first?.date],[24,416667,start,"2031-02-01"]);
 const feb=fundingPace(v,v.months[0].points.at(-1));
 assert.deepEqual([feb.count,feb.average],[22,454545]);
 const end=fundingPace(v,v.years[0].points.at(-1));
 assert.deepEqual([end.count,end.average,end.remaining],[0,null,0]);
 assert.equal(steps.reduce((n,s)=>n+s.newDue,0),v.operatingGoal);
 for(const step of steps){
   assert.equal(step.requested,step.newDue+step.carried);
   assert.equal(step.requested,step.added+step.behind);
 }
 for(const row of [...v.halves,...v.months,...v.years]){
   const funds=closingFunds(row,v.operatingGoal);
   assert.equal(funds.available+funds.held+funds.tax+funds.operating,row.closing);
   assert.equal(row.closing,row.opening+row.incoming-row.outgoing);
   assert.equal(funds.afterBoth,10_000_000);
 }
});

test("a refresh on the 15th preserves opening savings, the earlier gap and the original deadline",()=>{
 const v=build([],"2031-01-15",100000);
 const first=[...fundingSteps(v).values()][0];
 assert.deepEqual([first.carried,first.newDue,first.added,first.balance],[316667,416666,733333,833333]);
 assert.equal(fundingPace(v).count,23);
 assert.equal(v.years[0].toOperating,9_900_000);
 assert.equal(closingFunds(v.years[0],v.operatingGoal).available,10_000_000);
});

test("no available room leaves the target visible without making it a bank expense",()=>{
 const v=build([],start,0,1_000_000);
 assert.equal(fundingPace(v).first,undefined);
 const end=v.years[0];
 assert.deepEqual([end.incoming,end.outgoing,end.toOperating,end.toTax],[0,0,0,0]);
 assert.equal(closingFunds(end,v.operatingGoal).available,1_000_000);
 assert.equal(closingFunds(end,v.operatingGoal).operatingLeft,10_000_000);
 assert.equal(fundingPace(v,end.points.at(-1)).average,null);
 assert.equal([...fundingSteps(v).values()][24].carried,10_000_000);
});

test("reserve gaps only reduce the hypothetical comparison, never the bank closing or the balance twice",()=>{
 const v=build(),row=v.months[1],p=row.points.at(-1)!;
 const last={...p,cash:2_000_001,operating:700_001,tax:100_000,taxTarget:350_000,restricted:74_992};
 const funds=closingFunds({...row,closing:last.cash,points:[last]},1_000_000);
 assert.deepEqual([funds.available,funds.operatingLeft,funds.taxLeft,funds.afterBoth],[1_125_008,299999,250000,575009]);
});

test("an opening protection cannot be called a missed installment before the first check",()=>{
 const v=build([{date:start,end:start,operating:0}],start,0,20_000_000,2_500);
 const [first,second]=[...fundingSteps(v).values()];
 assert.deepEqual([first.newDue,first.carried,second.carried,second.added],[416667,0,416667,833333]);
});
