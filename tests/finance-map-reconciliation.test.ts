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

test("the partial opening, 14th and 15th, year boundary, leap day and final cent all tie out",()=>{
  const {d,f,view}=read({moves:[
    move("in",today,2502),move("out",today,-2501),move("second half","2031-12-15",-1),
    move("year end","2031-12-31",2),move("new year","2032-01-01",-3),
    move("leap day","2032-02-29",5),move("last day","2034-12-31",-4)
  ]});
  assert.deepEqual(reconcileMap(d,f,view),[]);
  assert.deepEqual(reconcileMap(d,structuredClone(f),structuredClone(view)),[]);
  assert.equal(view.months.length,37);
  const halves=view.halves;
  assert.equal(halves.length,74);
  assert.deepEqual(halves.slice(0,3).map(p=>[p.start,p.end,p.net]),[
    [today,today,1],["2031-12-15","2031-12-31",1],["2032-01-01","2032-01-14",-3]
  ]);
  assert.deepEqual(view.years.map(p=>[p.opening,p.closing]),[
    [100000,100002],[100002,100004],[100004,100004],[100004,100000]
  ]);
  assert.equal(view.all.low.outside,97499);
  assert.equal(view.all.outgoing,2509);
  assert.equal(view.all.incoming,2509);
});

test("pending, posted, excluded and delayed receipts stay outside the dated ledger in a draft",()=>{
  const scenario=blank("Timing draft","draft");
  scenario.changes=[{id:"skip",date:"",skip:true},{id:"rescheduled",date:"2032-02-01",skip:false}];
  const {d,f,view}=read({today:"2032-01-01",actuals:[move("posted","2031-12-31",90)],moves:[
    move("pending","",100),move("overdue","2031-12-31",101),move("skip","2032-03-01",102),
    move("rescheduled","2032-03-02",103),move("delayed","2034-12-31",104)
  ]},defaults(),"Conservative",scenario);
  assert.ok(f.pending.some(m=>m.id==="pending"));
  assert.ok(f.pending.some(m=>m.id==="overdue"));
  assert.ok(f.removed.some(m=>m.id==="skip"));
  const delayed=f.pending.find(m=>m.date>f.end&&m.id==="delayed");
  assert.ok(delayed);
  assert.equal(view.months.length,36);
  assert.equal(view.all.incoming,103);
  assert.equal(view.days.find(p=>p.incoming)?.date,"2032-02-15");
  assert.deepEqual(reconcileMap(d,f,view),[]);
  assert.deepEqual(reconcileMap(d,{...f,events:[...f.events,delayed]},view),[]);
  f.days[0].items.push({...f.pending[0],date:f.start});
  assert.match(reconcileMap(d,f,view).join(" "),/no scheduled entry/);
});

test("the same amount may recur, but a movement cannot be dropped, repeated or swapped",()=>{
  const {d,f,view}=read({moves:[move("one",today,-101),move("two",today,-101)]});
  assert.deepEqual(reconcileMap(d,f,view),[]);
  assert.match(reconcileMap(d,{...f,events:[...f.events,f.events[0]]},view).join(" "),/repeated forecast/);
  assert.match(reconcileMap(d,{...f,events:[...f.events,move("extra",today,1)]},view).join(" "),/extra.*missing/);
  const changed={...f.events[0],amount:-100};
  assert.match(reconcileMap(d,{...f,events:[changed,f.events[1]]},view).join(" "),/amount/);
  const duplicate=[f.events[0],f.events[0]];
  const days=[{...view.days[0],items:duplicate},...view.days.slice(1)];
  assert.match(reconcileMap(d,f,{...view,days}).join(" "),/map entries/);
  f.days[0].items=duplicate;
  assert.match(reconcileMap(d,f,view).join(" "),/twice/);
});

test("a balanced map with a different payment ID withholds spending money without changing the cash totals",()=>{
  const d={...base,moves:[move("original",today,-123)]},book=defaults();
  book.rules.minimum=0;
  const f=plan(d,book,"Expected");
  // Isolate the map check from the unrelated account verification and payroll checks.
  const report={...decisions(d,f,book,"Expected",undefined,false),issues:[],safe:100};
  const before=mapFor(d,f,book,undefined,report);
  assert.equal(before.available,100);
  const changed={...f,events:[{...f.events[0],id:"replacement"}]};
  const after=mapFor(d,changed,book,undefined,report);
  assert.ok(after.all.balanced);
  assert.equal(after.all.closing,before.all.closing);
  assert.equal(after.available,null);
  assert.match(after.failures.join(" "),/original/);
  assert.ok(after.problems.includes(after.failures[0]));
});

test("funded transfers stay in the bank and linked tax payments release their hold once",()=>{
  const b=defaults();
  b.rules.reserve=15001;b.rules.minimum=1000;
  b.base.entries=[{id:"tax",label:"Tax",job:0,amount:-8001,kind:"Tax",estimated:false,
    included:false,repeat:"Once",end:"",date:"2031-12-16"}];
  b.taxLinks=[{id:"tax",label:"Tax",amount:8001,hold:20000,date:"2031-12-16",proof:"Verified"}];
  const {d,f,view}=read({operating:90000,savings:10000,tax:20000,taxBasis:{...base.taxBasis!,book:10000}},b);
  assert.deepEqual(reconcileMap(d,f,view),[]);
  const before=view.days[1],after=view.days[2];
  assert.deepEqual([before.toTax,before.toOperating,before.cash],[10000,15001,100000]);
  assert.deepEqual([after.tax,after.cash,after.outside],[11999,91999,before.outside]);
  assert.equal(view.all.outgoing,8001);
  after.outside-=8001;
  assert.match(reconcileMap(d,f,view).join(" "),/reserve transfers.*2031-12-16/);
  after.outside+=8001;
  before.cash-=before.toTax;
  assert.match(reconcileMap(d,f,view).join(" "),/Bank cash.*1,000\.00/);
});

test("one-cent errors in openings, lows, monthly, annual and full totals fail independently",()=>{
  const {d,f,view}=read({today:"2031-12-31",moves:[move("payment","2032-01-01",-1)]});
  assert.deepEqual(reconcileMap(d,f,view),[]);
  assert.equal(view.halves.length,73);
  assert.match(reconcileMap(d,{...f,cash:f.cash+1},view).join(" "),/closing balance/);
  assert.match(reconcileMap(d,{...f,end:"2034-12-30"},view).join(" "),/forecast dates/);
  assert.match(reconcileMap(d,f,{...view,days:view.days.slice(1)}).join(" "),/forecast dates/);
  const badDay={...view.days[1],opening:d.bank+1};
  const days=[view.days[0],badDay,...view.days.slice(2)];
  assert.match(reconcileMap(d,f,{...view,days}).join(" "),/opening cash on 2032-01-01/);
  assert.match(reconcileMap(d,f,{...view,months:view.months.slice(0,-1)}).join(" "),/monthly.*missing/);
  assert.match(reconcileMap(d,f,{...view,halves:view.halves.slice(1)}).join(" "),/1st and 15th dates/);
  view.months.at(-1)!.incoming+=1;
  view.halves[2].outgoing+=1;
  view.years[1].opening+=1;
  view.all.net+=1;
  view.near.low={...view.near.low,outside:view.near.low.outside-1};
  const errors=reconcileMap(d,f,view).join(" ");
  assert.match(errors,/monthly totals.*2034-12/);
  assert.match(errors,/1st and 15th totals.*2032-01-15/);
  assert.match(errors,/annual totals.*2032-01/);
  assert.match(errors,/full forecast totals/);
  assert.match(errors,/90-day.*lowest cash after savings/);
});
