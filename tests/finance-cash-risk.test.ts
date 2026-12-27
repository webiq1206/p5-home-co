import assert from "node:assert/strict";
import {test} from "node:test";
import {decisions} from "../app/admin/finance/cash-forecast/cfo.ts";
import {reconcileMap} from "../app/admin/finance/cash-forecast/map-reconciliation.ts";
import {mapFor} from "../app/admin/finance/cash-forecast/map-reserves.ts";
import {blank,defaults,plan,type Mode,type Move,type Scenario,type Snapshot} from "../app/admin/finance/cash-forecast/model.ts";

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

import {cashRisks,exampleMinimum} from "../app/admin/finance/cash-forecast/cash-risk.ts";
import {applyRecord,type BankRecord} from "../app/admin/finance/cash-forecast/bank-record.ts";
import {parseOpening,previewOpening,statementMatches} from "../app/admin/finance/cash-forecast/bank-opening.ts";

test("the global warning survives year filtering, recovery and a positive near-term low",()=>{
 const {d,f,view}=read({moves:[move("before","2032-05-17",-110000),move("deposit","2032-05-17",125000),move("next","2033-06-04",-140000)]});
 const r=cashRisks(view,"");
 assert.deepEqual(view.failures,[]);
 assert.equal(r.near.low.outside,100000);
 assert.equal(r.all.firstNegative?.date,"2032-05-17");
 assert.equal(r.year.low.outside,-10000);
 assert.equal(r.year.low.cash,115000);
 assert.equal(r.year.gap,exampleMinimum+10000);
 assert.equal(r.all.shortfall,25000);
 assert.equal(cashRisks(view,"2031").status,"negative");
 assert.equal(cashRisks(view,"2031").year.shortfall,0);
 assert.equal(r.all.low.date,"2033-06-04");
 view.all.below.shift();
 assert.match(reconcileMap(d,f,view).join(" "),/shortfall/);
});

test("the example never changes cash and zero is an explicit minimum",()=>{
 const b=defaults();
 const initial=read({},b);
 assert.equal(initial.view.minimumSet,false);
 assert.equal(initial.view.policy.minimum,0);
 assert.equal(cashRisks(initial.view,"").minimum,exampleMinimum);
 b.base.reservePlan={minimum:2300,caps:[],priority:"Tax",lookAhead:180};
 assert.equal(read({},b).view.policy.minimum,2300);
 b.rules.minimum=0;
 const explicit=read({},b);
 assert.equal(cashRisks(explicit.view,"").minimum,0);
 const s={...blank("Plan","s"),reservePlan:{...b.base.reservePlan,minimum:87000}};
 assert.equal(cashRisks(read({},b,"Expected",s).view,"").minimum,87000);
});

test("a one-time balance preview cannot validate the ledger or carry to a new date",()=>{
 const entry={date:today,current:98532,available:90010,tax:302,operating:501};
 const clone=previewOpening(base,entry);
 assert.equal(clone.bank,90010);
 assert.equal(clone.operating,89207);
 assert.equal(base.bank,100000);
 assert.equal(statementMatches(clone),false);
 assert.equal(previewOpening(base,{...entry,date:"2031-12-13"}),base);
 for(const v of [NaN,2.5,-1,120000])assert.equal(parseOpening({...entry,tax:v},today),null);
 const {view}=read(clone);
 assert.equal(view.available,null);
 assert.equal(view.all.opening,90010);
 assert.deepEqual(view.failures,[]);
});

test("bank snapshot excludes unavailable cash and matching checks once, without changing posted records",()=>{
 const when="2031-12-11";
 const data:Snapshot={...base,ownerDraw:{date:when,total:20000,remaining:20000,cleared:0},
   reconciliation:[{id:"test",name:"Fixture",balance:100000,card:false}],
   moves:[{...move("issued:1:"+when,when,-7000),job:1,original:when,source:"Issued payment",committed:true},move("keep",today,-7000)]};
 const record:BankRecord={date:today,book:100000,account:"test",current:73000,available:65000,from:92000,issued:7000,owner:20000,
   share:0,shareAvailable:0,other:0,hold:8000,rows:[[when,"Deposit",8000,null],[when,"Book receipt",null,8000],[when,"Check A",-10000,null],[when,"Check B",-10000,null],[when,"Check C",-7000,null]]};
 const v=applyRecord(data,record);
 assert.equal(v.bank,73000);
 assert.equal(v.operating,65000);
 const {view,f}=read(v);
 assert.equal(f.free,65000-f.plannedHolds-f.protectedToday-f.customerFunds.opening);
 assert.deepEqual(view.failures,[]);
 assert.equal(view.days[0].restricted,8000);
 assert.equal(view.days[4].restricted,0);
 assert.equal(view.days[4].outside,66000);
 assert.equal(view.all.incoming,0);
 assert.equal(view.all.outgoing,7000);
 assert.equal(v.ownerDraw?.remaining,0);
 assert.equal(v.moves.length,1);
 assert.equal(data.moves.length,2);
 assert.equal(v.moves[0].id,"keep");
 assert.equal(applyRecord(v,record),v);
 assert.equal(applyRecord(data,{...record,available:65001}),data);
 assert.equal(applyRecord(data,{...record,book:100001}),data);
 assert.equal(applyRecord(data,{...record,rows:[]}),data);
 assert.equal(applyRecord({...data,today:"2032-01-01"},record).bank,100000);
 assert.equal(applyRecord({...data,moves:[...data.moves,data.moves[0]]},record).bank,100000);
 assert.equal(read(v).view.all.low.outside,58000);
});
