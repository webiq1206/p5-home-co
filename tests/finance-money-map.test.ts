import assert from "node:assert/strict";
import {test} from "node:test";
import {mapFor,group,period} from "../app/admin/finance/cash-forecast/map-reserves.ts";
import {bankActivity} from "../app/admin/finance/cash-forecast/map-bank.ts";
import {decisions} from "../app/admin/finance/cash-forecast/cfo.ts";
import {defaults,plan,type Snapshot,type Move} from "../app/admin/finance/cash-forecast/model.ts";
import {reviewSource} from "../app/admin/finance/cash-forecast/sheet-review.ts";
const today="2031-01-01";
const data:Snapshot={today,bank:200000,operating:195000,savings:5000,tax:0,reserve:0,cards:0,
 ar:0,ap:0,held:0,overdue:0,ytd:0,undeposited:0,taxDue:0,burn:0,connected:true,fresh:true,sync:today,
 warnings:[],accounts:[{name:"Bank",balance:200000}],actuals:[],moves:[],pipeline:[],jobs:[],balanceSync:today,
 taxBasis:{rate:0,confirmed:true,calculated:0,book:0,source:"Fixture"}};
const move=(date:string,amount:number):Move=>({id:String(amount),label:"Fixture",kind:amount<0?"Bill":"Client payment",
 date,amount,job:0,estimated:false,source:"Registry"});
function read(moves:Move[],goal=0,pause=false){
 const d={...data,moves},b=defaults();
 b.rules.reserve=goal;b.rules.minimum=30000;
 b.base.reservePlan={priority:"Tax",lookAhead:365,caps:pause?[{date:today,end:today,operating:0}]:[]};
 const f=plan(d,b,"Expected");
 return mapFor(d,f,b,undefined,decisions(d,f,b,"Expected",undefined,false));
}
test("daily lows use cash before receipts, a date change does not alter the month close",()=>{
 const a=read([move("2031-01-14",-179000),move("2031-01-14",80000)]);
 const b=read([move("2031-01-14",-179000),move("2031-01-13",80000)]);
 assert.equal(a.months.length,36);
 const halves=group(a.days,"half");
 assert.equal(halves.length,72);assert.equal(halves[0].end,"2031-01-14");
 assert.equal(halves[1].start,"2031-01-15");
 assert.equal(a.all.first,"2031-01-14");assert.equal(a.all.low.outside,16000);assert.equal(a.all.low.short,14000);
 assert.equal(a.months[0].closing,101000);assert.equal(a.months[0].closing,b.months[0].closing);
 assert.equal(b.all.first,undefined);assert.ok(a.all.balanced);
 assert.ok(a.days.some(d=>d.date==="2032-02-29"));
 assert.ok(a.days.filter(p=>p.due).every(p=>p.covered));
 const bad={...a.days[0],cash:a.days[0].cash+1};
 assert.equal(period([bad]).balanced,false);
});
test("caps defer savings without creating external outflows, then catch up",()=>{
 const a=read([],40000),b=read([],40000,true);
 assert.equal(b.days[0].toOperating,0);assert.equal(a.days[0].toOperating,35000);
 assert.equal(b.days[14].toOperating,35000);
 assert.equal(a.all.outgoing,b.all.outgoing);assert.equal(a.all.closing,b.all.closing);
 assert.equal(a.all.toOperating,b.all.toOperating);
 const tight=read([move("2031-05-01",-162000)],40000);
 assert.equal(tight.days[0].toOperating,3000);
});
test("exclude bank transfers and undeposited funds, deduplicate, count card settlement once",()=>{
 const row={date:today,amount:"80.10",qbo_id:"1",txn_type:"Deposit",raw:{DepositToAccountRef:{value:"a"}}};
 const other={...row,qbo_id:"2",raw:{DepositToAccountRef:{value:"holding"}}};
 const transfer={...row,txn_type:"Transfer",raw:{FromAccountRef:{value:"a"},ToAccountRef:{value:"b"}}};
 const card={...row,amount:"18.44",txn_type:"CreditCardPayment",raw:{BankAccountRef:{value:"b"},CreditCardAccountRef:{value:"cc"}}};
 const posted=bankActivity([row,row,other,transfer,transfer,card],["a","b"]);
 assert.deepEqual(posted.items.map(i=>i.amount),[8010,-1844]);assert.equal(posted.partial,false);
 assert.deepEqual(posted.transfers,[{id:"Transfer:1",date:today,from:"a",to:"b",amount:8010}]);
 assert.equal(bankActivity([transfer],["a"]).items[0].amount,-8010);
 assert.equal(bankActivity([{...row,amount:"?"}],["a"]).partial,true);
});
test("matching consumes a receipt once and refuses to infer a project from a name",()=>{
 const m=move(today,6000),book=defaults(),f=plan({...data,moves:[m]},book,"Expected");
 const row={date:today,job:"Fixture",label:m.label,category:m.kind,key:m.id,incoming:m.amount,outgoing:0};
 const result=reviewSource({readAt:today,months:[],reserve:{minimum:0,goal:0,operating:0,tax:0,lookAhead:30},
 jobs:[{name:"Fixture",key:"",start:today,price:1,margin:1,labor:0,fixed:null}],entries:[row,row],expenses:[]},data,f,book);
 assert.equal(result.jobs[0].input,undefined);
 assert.deepEqual(result.entries.map(e=>e.matched),[true,false]);assert.equal(result.other.length,0);
});
test("priority changes transfers under a constraint but never cancels tax protection",()=>{
 const d={...data,tax:80000};
 const fund=(priority:"Tax"|"Operating")=>{
   const b=defaults();b.rules.reserve=150000;b.rules.minimum=95000;
   b.base.reservePlan={priority,lookAhead:30,caps:[]};
   const f=plan(d,b,"Expected");
   return mapFor(d,f,b,undefined,decisions(d,f,b,"Expected",undefined,false)).days[0];
 };
 const tax=fund("Tax"),op=fund("Operating");
 assert.deepEqual([tax.toTax,tax.toOperating],[80000,20000]);
 assert.deepEqual([op.toTax,op.toOperating],[0,100000]);
 assert.equal(op.taxGap,80000);assert.equal(op.taxTarget,tax.taxTarget);
 assert.equal(op.cash,tax.cash);assert.ok(op.usable<=-80000);
});
test("a linked tax payment releases funded money before the daily low",()=>{
 const d={...data,bank:100000,savings:30000,tax:30000,taxBasis:{...data.taxBasis!,book:30000}};
 const b=defaults(); b.rules.minimum=70000;
 b.base.entries=[{id:"x",label:"Payment",job:0,amount:-10000,kind:"Tax",estimated:false,included:false,repeat:"Once",end:"",date:today}];
 b.taxLinks=[{id:"x",label:"Payment",amount:10000,hold:30000,date:today,proof:"Accountant review"}];
 const f=plan(d,b,"Expected");
 const {days}=mapFor(d,f,b,undefined,decisions(d,f,b,"Expected",undefined,false));
 assert.equal(days[0].cash,90000);assert.equal(days[0].tax,20000);
 assert.equal(days[0].outside,70000);assert.equal(days[0].short,0);
});
test("bank counteraccounts on a deposit are transfers, including a mixed receipt",()=>{
 const row={date:today,amount:"100",qbo_id:"a",txn_type:"Deposit",raw:{DepositToAccountRef:{value:"a"},
   Line:[{Amount:100,DepositLineDetail:{AccountRef:{value:"b"}}}]}};
 assert.deepEqual(bankActivity([row],["a","b"]),{items:[],partial:false,transfers:[{id:"Deposit:a:0",date:today,from:"b",to:"a",amount:10000}]});
 assert.equal(bankActivity([{...row,amount:"150"}],["a","b"]).items[0].amount,5000);
});
