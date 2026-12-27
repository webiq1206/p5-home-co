import assert from "node:assert/strict";
import {test} from "node:test";
import {decisions} from "../app/admin/finance/cash-forecast/cfo.ts";
import {displayYear,savedNow,comparePayments} from "../app/admin/finance/cash-forecast/map-summary.ts";
import {mapFor} from "../app/admin/finance/cash-forecast/map-reserves.ts";
import {defaults,plan,type Mode,type Move,type Scenario,type Snapshot} from "../app/admin/finance/cash-forecast/model.ts";

const today="2031-12-14";
const base:Snapshot={today,sync:today,balanceSync:today,connected:true,fresh:true,warnings:[],
  bank:100000,operating:100000,savings:0,undeposited:0,tax:0,reserve:0,cards:0,taxDue:0,burn:0,
  ar:0,ap:0,held:0,overdue:0,ytd:0,accounts:[{name:"Fixture bank",balance:100000}],
  actuals:[],moves:[],pipeline:[],jobs:[],taxBasis:{rate:0,confirmed:true,calculated:0,book:0,source:"Fixture"}};
const move=(id:string,date:string,amount:number):Move=>({id,label:id,date,amount,job:0,
  estimated:false,source:"Registry",kind:amount<0?"Bill":"Client payment"});
function read(changes:Partial<Snapshot>,book=defaults(),mode:Mode="Expected",scenario?:Scenario){
  const d={...base,...changes},f=plan(d,book,mode,scenario);
  const view=mapFor(d,f,book,scenario,decisions(d,f,book,mode,scenario,false));
  return {d,f,view};
}

test("today’s savings use funded balances, never targets or planned transfers",()=>{
  const d={...base,tax:18000,reserve:50000,savings:10000,taxBasis:{...base.taxBasis!,book:3000}};
  assert.deepEqual(savedNow(d),{tax:3000,operating:7000,total:10000,remaining:90000});
  assert.equal(savedNow({...d,taxBasis:undefined}).tax,null);
  assert.equal(savedNow({...d,savings:0}).operating,null);
  for(const changes of [{accounts:[]},{savings:-1},{savings:NaN},{reserveAccountsVerified:false}]){
    assert.equal(savedNow({...d,...changes}).remaining,null);
    assert.equal(read({...d,...changes}).view.available,null);
  }
});

test("displayed year and change include the prior balance and both sides of a zero net change",()=>{
  const before=read({moves:[move("a","2031-12-31",5000)]});
  const after=read({moves:[move("a","2032-01-01",5000),move("b","2032-05-01",-5000)]});
  const a=displayYear(before.view,""),b=displayYear(after.view,"");
  assert.equal(a.start,"2032-01-01");
  assert.equal(displayYear(before.view,"2031").start,today);
  assert.deepEqual(comparePayments(before.f,after.f,a,b),{
    rows:[{id:0,incoming:5000,outgoing:5000}],incoming:5000,outgoing:5000,opening:-5000,net:-5000
  });
  assert.equal(comparePayments(before.f,after.f,a,after.view.years[0]),null);
  assert.equal(comparePayments(before.f,after.f,a,{...b,closing:b.closing-1}),null);
  assert.equal(comparePayments(before.f,after.f,a,{...b,incoming:b.incoming-1,outgoing:b.outgoing-1}),null);
});
