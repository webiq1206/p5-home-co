import {test} from "node:test";
import assert from "node:assert/strict";
import {committedView,decisions} from "../app/admin/finance/cash-forecast/cfo.ts";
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
const read=(info:Partial<Snapshot>={})=>{
 const snap={...d,...info};return decisions(snap,plan(snap,book,"Expected"),book,"Expected",undefined,false)
};
test("avoid any spending assurance with an empty schedule, missing updates or unmatched advances",()=>{
 assert.equal(read().safe,0);
 assert.equal(read({integrityChecks:["Missing balance"]}).safe,0);
 const test=read({held:20000,jobs:[{...job,advanceBalance:5000}]});
 assert.equal(test.expected.unmatched,15000);
 assert.equal(test.expected.yearEnd.left,180000);
 assert.equal(test.expected.monthly.length,36);
});
test("use only identified principal to reduce the financing hold, once, on the date paid",()=>{
 const receipt=move("Financing",10000),principal={...move("Debt service",-7000,4),principalOnly:true};
 const test=read({moves:[receipt,principal,move("Debt service",-500,5)]});
 assert.equal(test.expected.daily[0].left,200000);
 assert.equal(test.expected.daily[4].ownRoom,200000);
 assert.equal(test.expected.yearEnd.debt,3000);
 assert.equal(test.expected.yearEnd.left,199500);
 assert.equal(test.expected.yearEnd.bank,202500);
 assert.equal(test.safe,0);
});
test("tax is estimated from operating earnings, separately held across years and never recorded as cash paid",()=>{
 const r=read({tax:1000,moves:[move("Other income",20000),move("Other expense",-2000),move("Other income",1000,365)]});
 assert.equal(r.expected.daily[0].tax,6400);
 assert.equal(r.expected.yearEnd.tax,6400);
 assert.equal(r.expected.yearEnd.bank,218000);
 assert.equal(r.expected.yearEnd.left,211600);
 assert.equal(r.expected.end.tax,6700);
 assert.equal(r.expected.end.left,212300);
});
test("the CFO, cash and owner capacity all use one scheduled ledger",()=>{
 const lender={...move("Lender draw",300000),label:"ICCU"};
 const test=read({held:5000,moves:[lender,move("Contractor",-210000,5)]});
 assert.equal(test.expected.firstBank,undefined);
 assert.equal(test.expected.yearEnd.left,285000);
 assert.equal(test.expected.monthly.reduce((a,v)=>a+v.inflow-v.outflow,0),90000);
 assert.equal(test.risk,test.expected.throughPlan);
 assert.equal(test.drawChecks[0].date,start);
 assert.ok(!("late" in test)&&!("delay" in test));
 assert.ok(!test.issues.some(t=>/delay|later than|ICCU/i.test(t)));
});
test("unconfirmed stage funding stays visible without manufacturing cash, moving costs or declaring work paid",()=>{
 const bank={...job,progressBasis:"bank" as const,contract:900000,collected:0,unbilled:900000};
 const stage={...move("Client payment",300000,4),job:bank.id,source:"Progress plan",label:"Framing",
  progress:{phase:"lender",ref:"B!1",condition:"Inspection",gross:300000,direct:0,credit:0}};
 const past={...stage,id:"past",date:day(start,-1)};
 const pending={...stage,id:"undated",date:""};
 const bill={...move("Bill",-210000,2),source:"QuickBooks",estimated:false,job:bank.id};
 const r=read({jobs:[bank],moves:[stage,past,pending,bill]});
 assert.deepEqual(r.drawChecks.map(v=>[v.id,v.date,v.overdue]),[
   ["past",past.date,true],["undated","",false],[stage.id,stage.date,false]]);
 assert.equal(r.drawChecks[0].condition,"Inspection");
 assert.equal(r.expected.firstBank?.date,bill.date);
 assert.equal(r.expected.daily[2].bank,-10000);
 assert.equal(r.expected.daily[4].bank,290000);
 assert.equal(r.expected.yearEnd.bank,290000);
 assert.ok(!r.drawChecks.some(m=>m.id===bill.id));
});
test("keep funded planning and committed work, switch both sides of optional construction",()=>{
 const client={...move("Client payment",40000),job:8,source:"Progress plan",progress:{phase:"garage",gross:42000,condition:"Pending",direct:0,credit:2000,ref:"stage"},optionalScope:true};
 const cost={...move("Project cost",-32000),source:"Progress plan",job:8,planPhase:"garage"};
 const bill={...move("Bill",-750),source:"QuickBooks",job:8,committed:true,planPhase:"garage"};
 const prep={...cost,id:"prep",planPhase:"planning"};
 const info:Snapshot={...d,jobs:[{...job,progressBasis:"advance",plannedReserve:{start:6000,entries:[]},guide:{statements:[[day(start,3),2000,1000,1000]],labor:[],agreement:"",notes:[],terms:""}}],moves:[client,cost,bill,prep]};
 const clean=committedView(info);
 assert.deepEqual(clean.moves,[bill,prep]);
 assert.equal(clean.jobs[0].constructionExcluded,true);
 assert.equal(clean.jobs[0].plannedReserve?.entries[0].amount,-4000);
 assert.equal(committedView(info,true).moves.length,4);
 assert.equal(info.jobs[0].constructionExcluded,undefined);
 assert.equal(info.moves.length,4);
});
test("review stops pay recommendations but preserves the exact cash schedule",()=>{
 const a=read({moves:[move("Owner pay",-9500,14)],warnings:["Unresolved"]});
 assert.equal(a.paydays[0].capacity,null);
 assert.equal(a.paydays[0].pay,9500);
 assert.equal(a.expected.yearEnd.bank,190500);
 assert.equal(a.expected.daily[14].low,190500);
});
test("include the last day of a 13-week pay review across a short February",()=>{
 const last="2029-02-01",deadline=day(last,90);
 const r=read({today:"2028-02-02",moves:[
  {...move("Owner pay",-2500),date:last},
  {...move("Bill",-300000),date:deadline}
 ]});
 assert.equal(r.paydays.at(-1)?.date,last);
 assert.equal(r.paydays.at(-1)?.tight.date,deadline);
 assert.ok(r.paydays.at(-1)!.tight.ownRoom<0);
});
test("a confirmed tax link pays from the original provision once without reducing savings or company expenses twice",()=>{
 const snap={...d,tax:12000,reserve:15000};
 const b=defaults();
 const entry={id:"tax-1",job:0,kind:"Tax" as const,amount:-4000,estimated:false,included:false,repeat:"Once" as const,date:day(start,5),label:"Quarterly tax",end:""};
 b.base.entries=[entry];
 const prior=plan(snap,b,"Expected");
 assert.equal(prior.plannedHolds,4000);
 const link={id:entry.id,label:entry.label,date:entry.date,amount:4000,hold:12000,proof:"Reviewed estimated payment"};
 b.taxLinks=[link];
 const f=plan(snap,b,"Expected");
 assert.equal(f.plannedHolds,0);
 assert.equal(f.free,prior.free+4000);
 assert.equal(prior.cash,f.cash);
 assert.equal(f.days[5].outgoing,4000);
 assert.equal(f.days[4].goal,27000);
 assert.equal(f.days[5].goal,23000);
 const r=decisions(snap,f,b,"Expected",undefined,false);
 assert.equal(r.expected.daily[4].tax,12000);
 assert.equal(r.expected.daily[5].tax,8000);
 assert.equal(r.expected.daily[5].goal,15000);
 assert.equal(r.expected.daily[4].ownRoom,r.expected.daily[5].ownRoom);
 assert.equal(r.expected.daily[5].bank,196000);
 assert.equal(r.earnings.net,0);
 for(const mismatch of [{amount:3900},{date:start},{label:"Another tax"},{hold:11000},{proof:""}]){
  const changed=plan(snap,{...b,taxLinks:[{...link,...mismatch}]},"Expected");
  assert.equal(changed.plannedHolds,4000);
  assert.equal(changed.days[5].goal,27000);
  assert.ok(changed.errors.some(e=>e.includes("tax payment")));
 }
 const overflow=plan(snap,{...b,base:{...b.base,entries:[entry,{...entry,id:"tax-2",amount:-9000}]},taxLinks:[link,{...link,id:"tax-2",amount:9000}]},"Expected");
 assert.equal(overflow.days[5].goal,27000);
 assert.ok(overflow.errors.some(e=>e.includes("exceed")));
});
test("same-amount posted tax candidate blocks advice, keeps the obligation for review and invalidates release",()=>{
 const b=defaults();
 b.base.entries=[{id:"tx",label:"Quarterly tax",job:0,amount:-4000,kind:"Tax",estimated:false,included:false,repeat:"Once",end:"",date:start}];
 b.taxLinks=[{id:"tx",label:"Quarterly tax",amount:4000,hold:12000,date:start,proof:"Accountant review"}];
 const snap={...d,tax:12000,actuals:[{...move("Purchase",-4000),source:"QuickBooks"}]};
 const f=plan(snap,b,"Expected");
 assert.ok(f.errors.some(e=>e.includes("may already be recorded")));
 assert.equal(f.days[0].taxUsed,undefined);
 assert.equal(f.days[0].outgoing,4000);
 assert.equal(decisions(snap,f,b,"Expected",undefined,false).safe,0);
});
test("the customer hold breakdown reconciles to the current day and leaves unexplained dollars protected",()=>{
 const check=read({held:19000,jobs:[{...job,held:12000,plannedReserve:{start:8500,entries:[]}}]}).expected;
 assert.equal(check.mapped,8500);
 assert.equal(check.jobHolds[0].held,12000);
 assert.equal(check.jobHolds[0].mapped,8500);
 assert.equal(check.unmatched,10500);
 assert.equal(check.daily[0].jobMoney,19000);
});
test("a second customer's advance cannot consume the first customer's hold in any view",()=>{
 const a={...job,id:1,held:14000,plannedReserve:{start:0,entries:[]}};
 const b={...job,id:2,held:0,advanceBalance:5000,progressBasis:"advance" as const,plannedReserve:{start:5000,entries:[{date:day(start,3),amount:-1000}]}};
 const snap={...d,held:14000,jobs:[a,b],moves:[{...move("Project cost",-1000,3),job:2}]};
 const f=plan(snap,book,"Expected");
 assert.equal(f.customerFunds.opening,19000);
 assert.equal(f.customerFunds.unmatched,14000);
 assert.equal(f.free,snap.bank-19000);
 assert.equal(f.days[0].cash,snap.bank);
 const result=decisions(snap,f,book,"Expected",undefined,false);
 const v=result.expected;
 assert.equal(v.daily[0].jobMoney,19000);
 assert.equal(v.daily[3].jobMoney,18000);
 assert.equal(v.daily[3].low,snap.bank-19000);
 assert.equal(v.check.daily[0].held,19000);
 // Same-job overlap is covered once. A larger company liability remains
 // protected. Disabling either job never releases an opening balance.
 const same=plan({...snap,jobs:[{...b,held:14000}]},book,"Expected");
 assert.equal(same.customerFunds.opening,14000);
 assert.equal(same.customerFunds.unmatched,9000);
 const larger=plan({...snap,held:22000},book,"Expected");
 assert.equal(larger.customerFunds.opening,22000);
 assert.equal(larger.customerFunds.unassigned,3000);
 const canceled=plan(snap,book,"Expected",{id:"off",name:"Off",entries:[],changes:[],cancel:[1,2]});
 assert.equal(canceled.customerFunds.opening,19000);
 assert.equal(canceled.customerFunds.unmatched,19000);
 assert.equal(decisions(snap,canceled,book,"Expected",undefined,false).expected.daily[3].jobMoney,19000);
});
test("a partial month stays separate from 36 complete months and the last payroll window has 91 days",()=>{
 const today="2031-01-17",end="2034-01-31";
 const due=day(end,90);
 const snap={...d,today,moves:[
   {...move("Subscription",-120),repeat:"1st & 15th" as const},
   {...move("Owner pay",-2000),date:end},
   {...move("Bill",-300000),date:due},
   {...move("Bill",-500000),date:day(due,1)}
 ]};
 const f=plan(snap,book,"Expected");
 const r=decisions(snap,f,book,"Expected",undefined,false);
 assert.equal(f.end,end);
 assert.equal(f.events.filter(m=>m.kind==="Subscription").length,72);
 assert.deepEqual(f.events.filter(m=>m.kind==="Subscription").slice(-2).map(m=>m.date),["2034-01-01","2034-01-15"]);
 assert.equal(r.expected.monthly.length,37);
 assert.equal(r.expected.monthly[0].date,"2031-01-31");
 assert.equal(r.expected.monthly[13].date,"2032-02-29");
 assert.equal(r.expected.daily.length,f.days.length);
 assert.equal(r.expected.coverage.length,f.days.length+365);
 assert.equal(r.expected.coverage.at(-1)?.date,day(end,365));
 assert.equal(r.expected.end.bank,d.bank-72*120-2000);
 assert.equal(r.expected.end.bank,f.cash);
 assert.equal(r.paydays.at(-1)?.tight.date,due);
 assert.ok(r.paydays.at(-1)!.tight.bank<0);
 assert.equal(r.expected.daily.find(x=>x.date===due),undefined);
 assert.equal(r.issues.some(x=>x.includes("extended cash check")),false);
});
