import assert from "node:assert/strict";
import {test} from "node:test";
import {decisions} from "../app/admin/finance/cash-forecast/cfo.ts";
import {mapFor} from "../app/admin/finance/cash-forecast/map-reserves.ts";
import {emptyTest,testReceipts,whatIf,type TestInputs} from "../app/admin/finance/cash-forecast/map-what-if.ts";
import {defaults,plan,type Move,type Snapshot} from "../app/admin/finance/cash-forecast/model.ts";

const today="2031-12-28";
function move(id:string,date:string,amount:number,kind=amount>0?"Client payment":"Bill"):Move{
  return {id,date,amount,kind,job:0,label:id,estimated:false,source:"Registry"};
}
function build(moves:Move[],overrides:Partial<Snapshot>={}){
  const d:Snapshot={today,connected:true,fresh:true,sync:today,balanceSync:today,warnings:[],
    bank:100000,operating:90000,savings:10000,undeposited:0,tax:0,reserve:10000,held:0,cards:0,
    taxDue:0,burn:0,ar:0,ap:0,overdue:0,ytd:0,accounts:[{name:"Test cash",balance:100000}],
    taxBasis:{rate:0,confirmed:true,calculated:0,book:0,source:"Test"},moves,jobs:[],pipeline:[],
    actuals:[],...overrides};
  const b=defaults();
  b.rules.minimum=5000;
  const f=plan(d,b,"Expected");
  const view=mapFor(d,f,b,undefined,decisions(d,f,b,"Expected",undefined,false));
  assert.deepEqual(view.failures,[]);
  const run=(input:Partial<TestInputs>,index=1)=>whatIf(d,f,view,view.years[index],{...emptyTest,...input});
  return {d,f,view,run};
}

test("one delayed receipt can change a low without changing closing cash, including leap day",()=>{
  const {run,f,view}=build([move("a","2032-02-28",80001),move("b","2032-02-28",80001),
    move("bill","2032-02-29",-180000)]);
  const saved=structuredClone(f.events);
  const result=run({receipt:"a",days:"1"});
  assert.ok(result.ok);
  assert.equal(result.annual.before.low,70002);
  assert.equal(result.annual.after.low,-9999);
  assert.equal(result.annual.after.first,"2032-02-29");
  assert.equal(result.annual.lowChange,-80001);
  assert.equal(result.annual.closeChange,0);
  assert.equal(result.annual.after.closing,70002);
  assert.equal(result.months[1].after.low,-9999);
  assert.equal(result.months[2].lowChange,0);
  assert.deepEqual(f.events,saved);
  assert.equal(view.years[1].low.outside,70002);
  const reset=run({});
  assert.ok(reset.ok);
  assert.deepEqual(reset.annual.before,reset.annual.after);
});

test("delays follow receipts between years, retain full payments and count an extra cost just once",()=>{
  const {run,f}=build([move("one","2031-12-31",3000,"Invoice"),move("two","2031-12-31",1000,"Lender draw"),
    move("debt","2031-12-31",2000,"Financing"),move("undated","",50000),move("bill","2032-01-01",-6000)]);
  assert.deepEqual(testReceipts(f).map(m=>m.id).sort(),["one","two"]);
  const input={days:"1",dollars:"$1,020.05",date:"2032-01-01"};
  const opening=run(input,0),annual=run(input);
  assert.ok(opening.ok&&annual.ok);
  assert.equal(opening.months.length,1);
  assert.equal(opening.annual.closeChange,-4000);
  assert.equal(annual.shifted.length,2);
  assert.equal(annual.annual.after.low,90000+2000-6000-102005);
  assert.equal(annual.annual.closeChange,-102005);
  assert.ok(annual.months.every(m=>m.closeChange===-102005));
});

test("a delay can't hide beyond the map or be counted again in late months",()=>{
  const {run}=build([move("end","2034-12-31",18099),move("early","2034-12-30",900)]);
  const result=run({days:"1"},3);
  assert.ok(result.ok);
  assert.equal(result.beyond.length,1);
  assert.equal(result.beyond[0].date,"2035-01-01");
  assert.equal(result.excluded,18099);
  assert.equal(result.annual.closeChange,-18099);
});

test("the test keeps reserve contributions fixed even when the extra cost would prevent them",()=>{
  const {run,view}=build([],{reserve:45000});
  const expected=view.years[1].points.at(-1)!;
  assert.ok(expected.operating>10000);
  const result=run({dollars:"900",date:"2032-01-01"});
  assert.ok(result.ok);
  assert.equal(result.annual.after.closing,10000-expected.operating);
  assert.ok(result.annual.after.low<0);
});

test("a hold release restores access once, with the unavailable share still excluded",()=>{
  const {run}=build([move("one","2031-12-28",1200)],{
    savings:0,operating:96000,reserve:0,holdRelease:"2031-12-31",
    bankRecord:{date:today,account:"test",book:99000,from:99000,current:99000,available:96000,
      share:1000,shareAvailable:0,other:0,hold:3000,owner:1,issued:1,rows:[]}
  });
  const result=run({days:"5"},0);
  assert.ok(result.ok);
  assert.equal(result.annual.after.low,96000);
  assert.equal(result.annual.after.closing,99000);
  assert.equal(result.annual.closeChange,-1200);
});

test("invalid input and a changed source never present plausible test balances",()=>{
  const {run,f}=build([move("a","2032-02-28",1200)]);
  for(const input of [{days:"-1"},{days:"1.4"},{days:"366"},{receipt:"no-longer-present"},
    {dollars:"-10",date:today},{dollars:"0.001",date:today},{dollars:"50"},{dollars:"50",date:"2032-02-30"},
    {dollars:"50",date:"2031-12-27"},{dollars:"50",date:"2035-01-01"}]){
    assert.equal(run(input).ok,false);
  }
  f.events.push({...f.events[0]});
  assert.equal(run({}).ok,false);
});
