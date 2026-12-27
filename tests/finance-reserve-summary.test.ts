import assert from "node:assert/strict";
import {test} from "node:test";
import {defaults,plan,type Snapshot} from "../app/admin/finance/cash-forecast/model.ts";
import {decisions} from "../app/admin/finance/cash-forecast/cfo.ts";
import {lockedChange} from "../app/admin/finance/cash-forecast/period-lock.ts";
import {capsOn,distribute,mapFor,type Policy} from "../app/admin/finance/cash-forecast/map-reserves.ts";
import {reservePlanSchema} from "../app/admin/finance/cash-forecast/map-reserves-schema.ts";
import {reserveBalance,reserveDraft,reserveLimitInput} from "../app/admin/finance/cash-forecast/reserve-summary.ts";

const today="2031-01-01",second="2031-01-15",third="2031-02-01";
const data:Snapshot={today,bank:200000,operating:195000,savings:5000,tax:10000,reserve:0,cards:0,
 ar:0,ap:0,held:0,overdue:0,ytd:0,undeposited:0,taxDue:0,burn:0,connected:true,fresh:true,sync:today,
 warnings:[],accounts:[{name:"Bank",balance:200000}],actuals:[],moves:[],pipeline:[],jobs:[],balanceSync:today,
 taxBasis:{rate:0,confirmed:true,calculated:0,book:2000,source:"Fixture"}};
const policy:Policy={priority:"Tax",lookAhead:60,minimum:20000,caps:[]};
function fixture(payment=0){
 const book=defaults();
 book.rules.reserve=10000;book.rules.minimum=policy.minimum;
 book.base.reservePlan=policy;
 if(payment){
   book.base.entries=[{id:"t",label:"Tax payment",job:0,amount:-payment,kind:"Tax",estimated:false,included:false,repeat:"Once",end:"",date:today}];
   book.taxLinks=[{id:"t",label:"Tax payment",amount:payment,hold:data.tax,date:today,proof:"Review"}];
 }
 const f=plan(data,book,"Expected"),report=decisions(data,f,book,"Expected",undefined,false);
 return {view:mapFor(data,f,book,undefined,report),coverage:report.expected.coverage};
}
test("saved today is separate from estimated additions and funded tax payments",()=>{
 const {view}=fixture(5000),s=reserveBalance(data,view.days,today);
 assert.ok(s);
 assert.deepEqual([s.openingTax,s.openingOperating,s.paid],[2000,3000,2000]);
 assert.deepEqual([s.addedTax,s.addedOperating,s.total,s.after],[5000,7000,15000,180000]);
 assert.equal(s.after+s.total,195000);
 assert.deepEqual([view.all.incoming,view.all.outgoing,view.all.closing],[0,5000,195000]);
});
test("pause two dates, keep bank total intact and predict catch-up on the next transfer",()=>{
 const {view,coverage}=fixture();
 const paused=reserveDraft(policy,[today,second],{tax:"0",operating:"0"});
 assert.ok("plan" in paused);
 const days=distribute(data,view.days,coverage,paused.plan);
 assert.equal(reserveBalance(data,days,second)?.total,5000);
 assert.equal(reserveBalance(data,days,third)?.total,20000);
 assert.equal(reserveBalance(data,view.days,today)?.total,20000);
 assert.deepEqual(days.map(p=>p.cash),view.days.map(p=>p.cash));
 const resume=reserveDraft(paused.plan,[today,second],{tax:"",operating:""});
 assert.deepEqual(resume,{plan:policy});
});
test("partial edits retain mixed limits, dates before and after, and closed history",()=>{
 const p:Policy={...policy,caps:[
   {date:"2030-12-15",end:"2031-02-15",tax:80,operating:100},
   {date:second,end:second,operating:200}
 ]};
 const original=structuredClone(p);
 const result=reserveDraft(p,[today,second],{tax:"12.34"});
 assert.ok("plan" in result);
 assert.ok(reservePlanSchema.safeParse(result.plan).success);
 assert.deepEqual(p,original);
 assert.deepEqual(capsOn(result.plan,today),{tax:1234,operating:100});
 assert.deepEqual(capsOn(result.plan,second),{tax:1234,operating:200});
 for(const date of ["2030-12-15",third])assert.deepEqual(capsOn(result.plan,date),capsOn(p,date));
 const before=defaults();before.base.reservePlan=p;
 const after=structuredClone(before);after.base.reservePlan=result.plan;
 assert.equal(lockedChange(before,after,today),undefined);
 const {view,coverage}=fixture();
 const due=distribute(data,view.days,coverage,result.plan).filter(p=>p.due).slice(0,2);
 assert.deepEqual(reserveLimitInput(due,"operating"),{value:"",placeholder:"Varies"});
 assert.equal(reserveLimitInput(due,"tax").value,"12.34");
});
test("unexplained savings and invalid amounts do not produce usable figures",()=>{
 const {view:{days}}=fixture();
 for(const d of [{...data,reserveAccountsVerified:false},{...data,taxBasis:undefined},{...data,accounts:[]},{...data,taxBasis:{...data.taxBasis!,book:6000}}]){
   assert.equal(reserveBalance(d,days,today),null);
 }
 assert.equal(reserveBalance(data,[{...days[0],tax:1}],today),null);
 assert.equal(reserveBalance(data,days,"2030-12-31"),null);
 for(const value of ["-5","3.001","abc","1000000000.01"])assert.ok("error" in reserveDraft(policy,[today],{tax:value}));
});
