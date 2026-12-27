import {test} from "node:test";
import assert from "node:assert/strict";
import {registerOf,reviewLedger,cashOf,type DocumentRow} from "../app/admin/finance/cash-forecast/job-register.ts";
import {bucket} from "../app/admin/finance/cash-forecast/monthly-money.ts";
import {mapFor} from "../app/admin/finance/cash-forecast/map-reserves.ts";
import {decisions} from "../app/admin/finance/cash-forecast/cfo.ts";
import {plan,defaults,type Snapshot,type Job,type Move} from "../app/admin/finance/cash-forecast/model.ts";

const row:DocumentRow={customer:"10",name:"Remodel",job:true,active:true,kind:"Estimate",id:"1",doc:"001",
 status:"Accepted",project:"100",amount:"90.00",balance:null,currency:"USD"};
const link={id:8,project:"100",customer:"10"};
const invoice:DocumentRow={...row,kind:"Invoice",balance:"10.01",status:null};
test("separate estimate and invoice namespaces, inactive jobs, pending alternates and a job without documents",()=>{
 const r=registerOf([row,invoice,{...row,id:"2",status:"Pending",project:null,amount:"500.00"},
   {...row,customer:"11",id:null,kind:null},{...row,customer:"12",active:false,id:"3",status:"Rejected"}],[link]);
 assert.deepEqual([r.active,r.linked],[2,1]);
 assert.deepEqual(r.documents.map(d=>[d.job,d.amount]),[[8,9000],[8,9000],[null,50000],[null,9000]]);
 assert.equal(r.documents[1].balance,1001);
 assert.equal(r.issues.length,1);
 assert.match(r.issues[0],/Missing from P5/);
});
test("conflicts, duplicate IDs and missing balances never silently pass",()=>{
 const r=registerOf([row,row,{...invoice,balance:null}],[link,{...link,id:9}]);
 assert.equal(r.linked,0);
 assert.equal(r.documents.length,2);
 assert.equal(r.documents.every(v=>v.job===null),true);
 assert.ok(r.issues.some(s=>s.includes("Repeated")));
 assert.ok(r.issues.some(s=>s.includes("Missing amount")));
 assert.equal(registerOf([row],[{...link,project:"200"}]).documents[0].job,null);
 const incompatible=registerOf([row,{...row,id:"9",project:"101"}],[{...link,project:""}]);
 assert.equal(incompatible.linked,0);
 assert.ok(incompatible.documents.every(v=>v.job===null));
 assert.equal(registerOf([{...row,amount:"1.0001"}],[link]).documents[0].amount,null);
});
const date="2031-01-01";
const job:Job={id:8,name:"Remodel",brand:"Example",status:"Active",stage:"Active",start:date,finish:"2031-07-15",signed:true,
 contract:9000,approved:0,actual:100,committed:0,unbilled:0,collected:7999,open:1001,pending:0,budget:100,earned:0,held:0,
 remaining:0,paid:100,net:0,gross:0,notes:[]};
const entry:Move={id:"Invoice:1",job:8,label:"Invoice",source:"QuickBooks",kind:"Invoice",amount:1001,date,estimated:false};
const d:Snapshot={today:date,bank:200000,operating:200000,savings:0,tax:0,reserve:0,cards:0,ar:1001,ap:0,
 held:0,overdue:0,ytd:0,undeposited:0,taxDue:0,burn:0,connected:true,fresh:true,sync:date,
 warnings:[],accounts:[{name:"Bank",balance:200000}],actuals:[],balanceSync:date,
 taxBasis:{rate:0,confirmed:true,calculated:0,book:0,source:"Test"},register:registerOf([row,invoice],[link]),
 moves:[entry,{...entry,id:"Bill:1",kind:"Bill",label:"Rent",job:0,amount:-1001}],pipeline:[],jobs:[job]};
test("both directions tie independently, including a zero net month and untouched closed rows",()=>{
 const b=defaults();
 const f=plan(d,b,"Expected");
 const m=mapFor(d,f,b,undefined,decisions(d,f,b,"Expected",undefined,false)).months[0];
 const a=reviewLedger(d,f,m);
 assert.equal(a.matched,true);
 assert.deepEqual(a.issues,[]);
 assert.equal(a.jobs[0].cash.incoming,1001);
 assert.equal(cashOf(a.company).outgoing,1001);
 assert.equal(reviewLedger(d,f,{...m,incoming:m.incoming-1,outgoing:m.outgoing-1}).matched,false);
 assert.equal(reviewLedger(d,{...f,events:[]},m).matched,false);
 const outside=reviewLedger(d,{...f,pending:[{...entry,job:991,date:"2033-02-15"}]},m);
 assert.ok(outside.issues.some(v=>v.includes("991")));
 assert.equal(reviewLedger(d,{...f,jobs:[]},m).other.length,1);
 assert.ok(reviewLedger(d,{...f,events:[]},m).jobs[0].flags.some(s=>s.includes("invoice #")));
 const mismatch={...d,register:registerOf([{...row,amount:"100.00"},invoice],[link])};
 assert.ok(reviewLedger(mismatch,f,m).issues.some(s=>s.includes("accepted prices")));
});
test("saved truck loan payments, insurance, vehicle allowance and content stay separate",()=>{
 const payment={...entry,job:0,source:"Operating plan",id:"truck-payments@2031-02-23",kind:"Debt service",amount:-250000};
 assert.equal(bucket(payment),"truckPayments");
 assert.equal(bucket({...payment,id:"loan-one",label:"Truck 1 payment"}),"truckPayments");
 assert.equal(bucket({...payment,id:"loan-two",label:"Truck 2 payment"}),"truckPayments");
 assert.equal(bucket({...payment,id:"auto",kind:"Insurance",label:"Commercial auto"}),"truckInsurance");
 assert.equal(bucket({...payment,job:8}),"jobs");
 assert.equal(bucket({...payment,id:"truck-cover@2031-02-23",kind:"Insurance"}),"truckInsurance");
 assert.equal(bucket({...payment,id:"gas",kind:"Vehicle"}),"vehicles");
 assert.equal(bucket({...payment,id:"ad",kind:"Advertising"}),"ads");
 assert.equal(bucket({...payment,id:"content",kind:"Content"}),"social");
});
