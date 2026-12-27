import assert from "node:assert/strict";
import {test} from "node:test";
import {paymentOrigin,traceCashLow} from "../app/admin/finance/cash-forecast/cash-trail.ts";
import {mapFor,period} from "../app/admin/finance/cash-forecast/map-reserves.ts";
import {decisions} from "../app/admin/finance/cash-forecast/cfo.ts";
import {defaults,plan,type Snapshot,type Move} from "../app/admin/finance/cash-forecast/model.ts";

const today="2030-12-27";
function move(id:string,date:string,amount:number):Move{
 return {id,date,amount,kind:amount<0?"Bill":"Client payment",source:"Registry",estimated:false,label:"Fixture",job:0};
}
function fixture(){
 const moves=[
   move("a",today,10000),move("b","2031-01-02",20000),move("c","2031-01-02",-20000),
   move("d","2031-01-04",-20000),move("e","2031-01-09",-188500),move("f","2031-01-09",55000),
 ];
 const d:Snapshot={today,bank:200000,operating:195000,savings:5000,tax:0,reserve:0,cards:0,
   ar:0,ap:0,held:0,overdue:0,ytd:0,undeposited:0,taxDue:0,burn:0,connected:true,fresh:true,sync:today,
   warnings:[],accounts:[{name:"Synthetic",balance:200000}],actuals:[],moves,pipeline:[],jobs:[],balanceSync:today,
   taxBasis:{rate:0,confirmed:true,calculated:0,book:2000,source:"Fixture"}};
 const b=defaults();b.rules.reserve=0;b.rules.minimum=10000;
 const f=plan(d,b,"Expected");
 const view=mapFor(d,f,b,undefined,decisions(d,f,b,"Expected",undefined,false));
 assert.deepEqual(view.failures,[]);
 return view;
}

test("each date range explains the same low, with earlier payments and separate savings",()=>{
 const view=fixture(),low=view.all.low;
 const trail=traceCashLow(view,low);
 assert.ok(trail);
 assert.equal(low.date,"2031-01-09");
 assert.deepEqual(traceCashLow(view,view.near.low),trail);
 assert.deepEqual(traceCashLow(view,period([low]).low),trail);
 assert.equal(trail.start,"2031-01-01");assert.equal(trail.end,"2031-01-08");
 assert.equal(trail.opening,210000);
 assert.equal(trail.received,20000);assert.equal(trail.paid,40000);
 assert.deepEqual(trail.dates.map(p=>p.date),["2031-01-02","2031-01-04"]);
 assert.equal(low.opening,190000);assert.equal(low.low,1500);
 assert.deepEqual(trail.payments.map(m=>m.id),["e"]);
 assert.deepEqual(trail.deposits.map(m=>m.id),["f"]);
 assert.equal(low.tax,2000);assert.equal(low.operating,3000);
 assert.equal(low.outside,-3500);assert.equal(low.short,13500);
 assert.equal(trail.after,51500);assert.equal(trail.recovered,"2031-01-10");
});

test("a partial opening month never invents earlier payments",()=>{
 const view=fixture(),trail=traceCashLow(view,view.days[0]);
 assert.ok(trail);assert.equal(trail.start,today);assert.equal(trail.end,undefined);
 assert.equal(trail.opening,200000);assert.equal(trail.after,205000);
 assert.equal(trail.paid,0);assert.equal(trail.received,0);
 assert.deepEqual(trail.dates,[]);
});

test("a mismatch, a repeated payment or a failed forecast blocks the breakdown",()=>{
 const view=fixture(),low=view.all.low;
 assert.equal(traceCashLow({...view,failures:["Check balances"]},low),null);
 const prior=view.days.find(p=>p.date==="2031-01-04")!;
 prior.items[0].amount++;
 assert.equal(traceCashLow(view,low),null);
 prior.items[0].amount--;
 prior.items[0].id="c";
 assert.equal(traceCashLow(view,low),null);
});

test("payment detail keeps source references, preview status and date changes",()=>{
 const m={...move("line",today,25000),document:"Sample 42",optionalScope:true,simulation:true,retimed:true};
 assert.equal(paymentOrigin(m),"Payment schedule · Sample 42 · Proposal · Preview · Date changed");
 assert.equal(paymentOrigin({...move("bill",today,-25000),source:"QuickBooks"}),"QuickBooks");
});
