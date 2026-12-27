import {test} from "node:test";
import assert from "node:assert/strict";
import {decisions} from "../app/admin/finance/cash-forecast/cfo.ts";
import {defaults,day,plan,type Snapshot,type Move,type Job} from "../app/admin/finance/cash-forecast/model.ts";

const start="2031-01-01";
const book=defaults();
const d:Snapshot={today:start,bank:200000,operating:200000,savings:0,tax:0,reserve:0,cards:0,
 ar:0,ap:0,held:0,overdue:0,ytd:0,undeposited:0,taxDue:0,burn:0,connected:true,fresh:true,sync:start,
 warnings:[],accounts:[{name:"Bank",balance:200000}],actuals:[],moves:[],pipeline:[],jobs:[],balanceSync:start,
 taxBasis:{rate:.30,confirmed:true,calculated:0,book:0,source:"Test"}};
const job:Job={id:8,name:"Fixture",brand:"test",status:"Active",stage:"Active",start,finish:"2031-07-15",signed:true,
 contract:9000,approved:0,actual:0,committed:0,unbilled:0,collected:9000,open:0,pending:0,budget:0,earned:0,held:0,
 remaining:0,paid:0,net:0,gross:0,notes:[]};
const move=(kind:string,amount:number,n=0):Move=>({id:kind+amount+n,label:kind,source:"Registry",estimated:true,date:day(start,n),kind,amount,job:0});
import {bucket,monthlyMoney} from "../app/admin/finance/cash-forecast/monthly-money.ts";
function read(snap:Snapshot,b=book){
 const f=plan(snap,b,"Expected");
 const report=decisions(snap,f,b,"Expected",undefined,false);
 const rows=monthlyMoney(snap,f,report);
 return {f,report,rows};
}
test("every payment has one home, including pending checks, staff and loan payments",()=>{
 const expected:Record<string,string>={"Debt service":"loans",Subscription:"tools",Advertising:"ads",
   Content:"social","Owner pay":"owners",Payroll:"staff","Payroll tax":"paytax",Benefits:"paytax",
   Tax:"taxes",Accounting:"accounting",Insurance:"insurance",Vehicle:"vehicles",Contingency:"cushion",
   "Card payment":"cards",Licenses:"office",Facilities:"office",Unmapped:"other"};
 for(const [k,target] of Object.entries(expected)){
   assert.equal(bucket(move(k,-120)),target);
   assert.equal(bucket({...move(k,-120),job:8}),"jobs");
 }
 assert.equal(bucket({...move("Contractor",-5),job:8,issuedOn:start}),"jobs");
 assert.equal(bucket({...move("Contractor",-5),issuedOn:start}),"sent");
 assert.equal(bucket({...move("Distribution",-5),source:"Owner draw"}),"sent");
 assert.equal(bucket({...move("Distribution",-5),source:"Pay review"}),"review");
 assert.equal(bucket({...move("Job labor",-12500),source:"Scenario job"}),"jobs");
});
test("the monthly cash ledger ties to every daily bank balance, to the cent",()=>{
 const snap={...d,jobs:[job],moves:[move("Lender draw",100090),{...move("Bill",-12345,4),job:8},
   move("Advertising",-1204,5),move("Insurance",-211,31),move("Subscription",-533,31),move("Loan",-122),move("Financing",100000,32)]};
 const {f,rows}=read(snap);
 const [jan,feb]=rows;
 assert.equal(rows.length,36);
 assert.equal(jan.received[0].amount,100090);
 assert.equal(jan.payments.find(g=>g.key==="jobs")?.parts[0].name,"Fixture");
 assert.equal(jan.payments.find(g=>g.key==="jobs")?.total,12345);
 assert.equal(jan.payments.find(g=>g.key==="ads")?.total,1204);
 assert.equal(feb.debt,100000);
 assert.equal(feb.opening,jan.bank);
 assert.equal(feb.outflow,744);
 for(const m of rows){
  assert.ok(m.balanced,m.key);
  const expected=f.days.filter(pt=>pt.date.startsWith(m.key)).flatMap(pt=>pt.items).filter(e=>e.amount);
  assert.deepEqual([...m.receipts,...m.payments.flatMap(g=>g.parts.flatMap(p=>p.items))].map(e=>e.id).sort(),expected.map(e=>e.id).sort());
  assert.equal(m.opening+m.change,m.bank);
  assert.equal(m.bank-m.jobMoney-m.tax-m.debt,m.left);
  assert.equal(m.goal,m.covered+m.unfunded);
 }
});
test("partial months, tax and operating goals stay separate from money spent",()=>{
 const snap={...d,today:"2031-01-26",tax:10000,reserve:1000000,
  reserveBuild:{start:"2031-01-01",finish:"2031-12-31",protected:2500},moves:[move("Other income",10001,36)]};
 const {rows}=read(snap);
 const [jan,feb]=rows;
 assert.equal(jan.partial,true);
 assert.equal(jan.start,snap.today);
 assert.equal(rows.at(-1)!.partial,false);
 assert.equal(rows.length,37);
 assert.equal(jan.goalOpening,2500);
 assert.equal(jan.outflow,0);
 assert.equal(jan.bank,snap.bank);
 assert.equal(feb.taxAdded,3000);
 assert.equal(feb.tax,13000);
 assert.equal(feb.goalChange,feb.goal-jan.goal);
 assert.equal(feb.bank,snap.bank+10001);
 assert.equal(rows[8].unfunded,rows[8].goal-rows[8].left);
 assert.ok(rows.every(m=>m.balanced));
});
test("linked tax payments reduce both cash and the reserve once, no negative provision",()=>{
 const b=defaults();
 b.base.entries=[{id:"tx",label:"Quarterly tax",job:0,amount:-4000,kind:"Tax",estimated:false,included:false,repeat:"Once",end:"",date:start}];
 b.taxLinks=[{id:"tx",label:"Quarterly tax",amount:4000,hold:12000,date:start,proof:"Accountant review"}];
 const {rows}=read({...d,tax:12000},b);
 assert.equal(rows[0].used,4000);
 assert.equal(rows[0].taxAdded,0);
 assert.equal(rows[0].tax,8000);
 assert.equal(rows[0].outflow,4000);
 assert.equal(rows[1].used,0);
 assert.ok(rows.every(m=>m.balanced));
});
test("a single cent difference in the daily or month ledger fails closed",()=>{
 const {f,report}=read(d);
 report.expected.monthly[0].bank++;
 assert.equal(monthlyMoney(d,f,report)[0].balanced,false);
 report.expected.monthly[0].bank--;
 f.days[0].opening--;
 assert.equal(monthlyMoney(d,f,report)[0].balanced,false);
});
