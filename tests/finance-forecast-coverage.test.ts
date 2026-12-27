import assert from "node:assert/strict";
import {test} from "node:test";
import {committedView,decisions} from "../app/admin/finance/cash-forecast/cfo.ts";
import {checkMessages,compareScope,coverageNotes,scopeLabel} from "../app/admin/finance/cash-forecast/forecast-coverage.ts";
import {mapFor} from "../app/admin/finance/cash-forecast/map-reserves.ts";
import {defaults,plan,type Move,type Snapshot} from "../app/admin/finance/cash-forecast/model.ts";

const today="2031-12-14";
const base:Snapshot={today,sync:today,balanceSync:today,connected:true,fresh:true,warnings:[],
  bank:100000,operating:100000,savings:0,undeposited:0,tax:0,reserve:0,cards:0,taxDue:0,burn:0,
  ar:0,ap:0,held:0,overdue:0,ytd:0,accounts:[{name:"Fixture bank",balance:100000}],
  actuals:[],moves:[],pipeline:[],jobs:[],taxBasis:{rate:0,confirmed:true,calculated:0,book:0,source:"Fixture"}};
function fixture(){
  const moves:Move[]=[];
  for(const [phase,amount,cost] of [["garage",12001,9000],["house",55000,40000],["change",3000,2499]] as const){
    moves.push({id:phase+"in",date:"2032-06-14",amount,job:1,label:phase,estimated:true,source:"Progress plan",
      kind:"Client payment",optionalScope:true,progress:{phase,condition:"Test",gross:amount,credit:0,direct:0,ref:phase}},
     {id:phase+"out",date:"2032-06-15",amount:-cost,job:1,label:phase,estimated:true,source:"Progress plan",
      kind:"Project cost",planPhase:phase});
  }
  return {...base,moves,jobs:[{id:1,name:"Test job",brand:"Test",status:"Active",signed:true,contract:0,
    approved:0,pending:0,collected:0,open:0,unbilled:0,budget:0,actual:0,paid:0,committed:0,remaining:0,
    net:null,gross:0,earned:0,held:0,finish:"2032-12-22",start:today,notes:[]}]};
}

function inspect(raw:Snapshot,construction=false,changes=false,book=defaults()){
 const d=committedView(raw,construction,changes),f=plan(d,book,"Expected");
 const map=mapFor(d,f,book,undefined,decisions(d,f,book,"Expected",undefined,false));
 return {d,f,map,c:compareScope(raw,{f,map},book,"Expected",undefined,{construction,changes})};
}

test("all four scope selections use the same comparison and keep receipts and payments together",()=>{
 const raw=fixture(),initial=structuredClone(raw);
 for(const construction of [false,true])for(const changes of [false,true]){
   const {c}=inspect(raw,construction,changes);
   assert.ok(c);
   assert.equal(c.defaultYear,"2032");
   assert.deepEqual(c.issues,[]);
   assert.equal(c.baseActive,!construction&&!changes);
   assert.equal(c.fullActive,construction&&changes);
   const {base,full,current}=c.byYear.get("2032")!;
   assert.equal(full.incoming-base.incoming,70001);
   assert.equal(full.outgoing-base.outgoing,51499);
   assert.equal(current.closing-base.closing,(construction?18001:0)+(changes?501:0));
   assert.equal(c.phaseTotals(full).reduce((n,p)=>n+p.incoming-p.outgoing,0),full.closing-base.closing);
   assert.equal(scopeLabel(c.can,{construction,changes}),"Proposed construction "+(construction?"included":"excluded")+
     " · Pending changes "+(changes?"included":"excluded"));
 }
 assert.deepEqual(raw,initial);
 assert.equal(inspect(base).c,null);
});

test("cross-year edits carry through to the next opening while unscheduled money is flagged",()=>{
 const raw=fixture(),book=defaults();
 book.base.changes=[{id:"housein",date:"2033-01-01",skip:false},{id:"changein",date:"",skip:true}];
 const {c,d,f,map}=inspect(raw,true,true,book);
 assert.ok(c);
 const a=c.byYear.get("2032")!,b=c.byYear.get("2033")!;
 assert.equal(a.full.incoming-a.base.incoming,12001);
 assert.equal(b.full.opening,a.full.closing);
 assert.equal(b.full.closing-b.base.closing,15502);
 assert.ok(c.reviews.some(s=>s.includes("Change order")&&s.includes("no receipt")));
 assert.ok(coverageNotes(d,f,map).some(s=>s.includes("Excluded from this plan")&&s.includes("change")));
});

test("conflicting imports and missing project schedules are called out before spending",()=>{
 const item=fixture().moves[0];
 const {d,f,map}=inspect({...base,progressFailed:true,moves:[item,{...item,amount:item.amount+1}]},true,true);
 const notes=checkMessages(d,f,map);
 assert.ok(notes.some(s=>s.includes("Conflicting source entries")));
 assert.ok(notes.some(s=>s.includes("schedule unavailable")));
 const verified={...d,progressDate:today,warnings:["Invoice amount changed."]};
 const checks=checkMessages(verified,f,map);
 assert.ok(checks.includes("Invoice amount changed."));
 assert.ok(!checks.some(s=>s.includes("schedule unavailable")));
 assert.equal(map.available,null);
});

test("matching changes to unrelated receipts and costs cannot hide in a zero net difference",()=>{
 const raw=fixture(),{map,f,c}=inspect(raw);
 assert.deepEqual(c?.reviews,[]);
 const year=map.years.find(y=>y.start==="2032-01-01")!;
 year.incoming+=1;
 year.outgoing+=1;
 const check=compareScope(raw,{map,f},defaults(),"Expected",undefined,{construction:false,changes:false});
 assert.ok(check?.reviews.some(s=>s.includes("outside the listed proposals")&&s.includes("0.01")));
});
