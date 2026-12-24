import {test} from "node:test";
import assert from "node:assert/strict";
import {defaults,plan,sum,type Snapshot} from "../app/admin/finance/cash-forecast/model.ts";
import {budgetKinds,type OperatingBudget} from "../app/admin/finance/cash-forecast/cost-rules.ts";
import {schema} from "../app/admin/finance/cash-forecast/store.ts";

const snapshot:Snapshot={
  today:"2030-12-24",sync:"",connected:true,fresh:true,warnings:[],bank:50000000,operating:50000000,
  savings:0,undeposited:0,held:0,tax:0,reserve:0,cards:0,taxDue:0,burn:0,ar:0,ap:0,overdue:0,
  ytd:null,jobs:[],actuals:[],pipeline:[],accounts:[],moves:[]
};
const budget:OperatingBudget={
  start:"2030-12-01",payday:"2031-01-15",advertising:"2031-01-01",annual:20_000_000,
  payFrequency:"Semimonthly",monthly:budgetKinds.slice(1).map(kind=>({kind,amount:0}))
};
function pay(d:Snapshot=snapshot,b:OperatingBudget=budget){
  const forecast=plan(d,schema.parse({...defaults(),budget:b}),"Expected");
  assert.deepEqual(forecast.errors,[]);
  return forecast.events.filter(e=>e.kind==="Owner pay");
}

test("a January 15 start has one January payday and 24 exact installments through the following January 1",()=>{
  const rows=pay();
  assert.deepEqual(rows.slice(0,4).map(r=>[r.date,r.amount]),[
    ["2031-01-15",-833333],["2031-02-01",-833334],["2031-02-15",-833333],["2031-03-01",-833333]
  ]);
  const year=rows.filter(e=>e.date<"2032-01-15");
  assert.equal(year.length,24);
  assert.equal(year.at(-1)?.date,"2032-01-01");
  assert.equal(sum(year),-budget.annual);
  assert.equal(sum(year.slice(0,23)),-19_166_667);
  assert.deepEqual(rows.filter(r=>r.date.startsWith("2032-02")).map(r=>r.date),["2032-02-01","2032-02-15"]);
});

test("a first-of-month start pays on the first and fifteenth each month without drifting",()=>{
  const rows=pay(snapshot,{...budget,payday:"2031-01-01"}).filter(e=>e.date<"2032-01-01");
  const months=Array.from({length:12},(_,i)=>"2031-"+String(i+1).padStart(2,"0"));
  assert.deepEqual(rows.map(e=>e.date),months.flatMap(m=>[m+"-01",m+"-15"]));
  assert.equal(sum(rows),-budget.annual);
  assert.equal(schema.safeParse({...defaults(),budget:{...budget,payday:"2031-01-07"}}).success,false);
});

test("a partial or full first payment reduces only its own payday, including after a midmonth refresh",()=>{
  const date="2031-02-01";
  for(const n of [0,1,2]){
    const ownerPayPosted=Array.from({length:n},()=>({date,amount:416667}));
    const rows=pay({...snapshot,today:date,ownerPayPosted});
    assert.equal(sum(rows.filter(e=>e.date===date)),-833334+n*416667);
    assert.equal(rows.find(e=>e.date==="2031-02-15")?.amount,-833333);
  }
  const posted=[{date,amount:833334}];
  const fromMidmonth=pay({...snapshot,today:"2031-02-10",ownerPayPosted:posted});
  assert.deepEqual(fromMidmonth.slice(0,3).map(e=>[e.date,e.amount]),[
    ["2031-02-15",-833333],["2031-03-01",-833333],["2031-03-15",-833334]
  ]);
});

test("issued December draws are held once and a legacy weekly register cannot add paychecks",()=>{
  const ownerDraw={date:"2030-12-23",total:1600000,remaining:800000,cleared:800000};
  const d:Snapshot={...snapshot,ownerDraw,moves:[{
    id:"owners",label:"Combined",source:"Owner register",kind:"Owner pay",job:0,date:snapshot.today,
    repeat:"Weekly",included:true,estimated:true,amount:-384615
  }]};
  const result=plan(d,{...defaults(),budget},"Expected");
  assert.deepEqual(result.events.filter(e=>e.date<"2031-02-01").map(e=>[e.date,e.kind,e.amount]),[
    [snapshot.today,"Distribution",-800000],["2031-01-15","Owner pay",-833333]
  ]);
});

test("monthly, weekly and legacy schedules preserve their original frequency",()=>{
  const monthly=pay(snapshot,{...budget,payFrequency:"Monthly",payday:"2031-01-31"});
  assert.deepEqual(monthly.slice(0,3).map(e=>e.date),["2031-01-31","2031-02-28","2031-03-31"]);
  assert.equal(sum(monthly.slice(0,12)),-budget.annual);
  for(const payFrequency of ["Weekly",undefined] as const){
    const weekly=pay(snapshot,{...budget,payFrequency});
    assert.deepEqual(weekly.slice(0,3).map(e=>e.date),["2031-01-15","2031-01-22","2031-01-29"]);
    assert.equal(sum(weekly.slice(0,52)),-budget.annual);
  }
});
