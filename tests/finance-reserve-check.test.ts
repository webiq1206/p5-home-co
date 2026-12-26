import assert from "node:assert/strict";
import test from "node:test";
import {day, defaults, month, plan, type Job, type Move, type Snapshot} from "../app/admin/finance/cash-forecast/model.ts";
import {reserveCheck} from "../app/admin/finance/cash-forecast/reserve-check.ts";

const today="2031-06-12";
const project:Job={id:1,name:"Test",brand:"Test",status:"Active",start:today,finish:"2031-10-01",
    signed:true,contract:50000,budget:10000,collected:50000,earned:0,held:0,actual:0,paid:0,
    approved:0,committed:0,unbilled:0,pending:0,remaining:0,open:0,net:10000,gross:10000,notes:[]};
const bank:Job={...project,progressBasis:"bank",collected:0,unbilled:50000};
const advance:Job={...project,progressBasis:"advance",plannedReserve:{start:6000,entries:[]}};
const snapshot:Snapshot={today,bank:10000,operating:10000,reserve:2500,tax:500,burn:0,
    jobs:[],moves:[],pipeline:[],actuals:[],accounts:[],ap:0,ar:0,ytd:null,held:0,undeposited:0,
    savings:0,taxDue:0,cards:0,overdue:0,connected:true,fresh:true,sync:"",warnings:[]};
function move(n:number,amount:number,job=0,id="item"+n+":"+amount):Move{
    return {id,job,amount,date:day(today,n),label:id,estimated:true,source:"Progress plan",
        kind:amount<0?"Project cost":"Client payment"};
}
function forecast(jobs:Job[],moves:Move[],dates:Record<string,number>={}){
    const book=defaults();
    book.base.changes=Object.entries(dates).map(([id,n])=>({id,date:day(today,n),skip:false}));
    return plan({...snapshot,jobs,moves},book,"Expected");
}

test("reserve uses bills before deposits, counts tax once and excludes the next year's first day",()=>{
    const next={...move(365,-20000),date:month(today,12)};
    const f=forecast([], [move(2,-7000),move(3,-500),move(3,5000),next]);
    const result=reserveCheck(f);
    assert.equal(result.limit,3000);
    assert.equal(result.firstReserve,day(today,3));
    assert.equal(result.firstNegative,undefined);
    assert.equal(result.gap,500);
    assert.deepEqual(result.low,{date:day(today,3),bank:2500,held:0,available:2500});
    assert.ok(f.cash<0);
});

test("a customer balance is unavailable even when the bank is positive",()=>{
    const f=forecast([advance],[move(1,-1500),move(2,-3500),move(3,-5500)]);
    const r=reserveCheck(f);
    assert.equal(r.firstReserve,day(today,1));
    assert.equal(r.firstUncovered,day(today,2));
    assert.equal(r.firstNegative,day(today,3));
    assert.equal(r.gap,9500);
    assert.equal(r.low.available,-6500);
});

test("money reserved for one job is released once for its costs, never for another job's payments",()=>{
    const job={...advance,plannedReserve:{start:6000,entries:[{date:day(today,1),amount:-2500}]}};
    const same=reserveCheck(forecast([job],[move(1,-2500,1),move(1,-1800)]));
    assert.equal(same.low.held,3500);
    assert.equal(same.low.available,2200);
    const other=reserveCheck(forecast([job],[move(1,-4300)]));
    assert.equal(other.low.held,6000);
    assert.equal(other.low.available,-300);
});

test("moving an advance early cannot make it available for overhead",()=>{
    const job={...advance,collected:45000,unbilled:5000,plannedReserve:{start:0,entries:[{date:day(today,4),amount:5000}]}};
    const r=reserveCheck(forecast([job],[move(4,5000,1,"draw"),move(3,-9000)],{draw:1}));
    assert.equal(r.low.available,1000);
    assert.equal(r.firstReserve,day(today,3));
    assert.match(r.caveat??"",/original schedule/);
});

test("lender funding reserves the original trade stage even if a draw is moved earlier",()=>{
    const f=forecast([bank],[move(4,15000,1,"draw"),move(5,-7200,1),move(5,-3300,1),
        move(2,-12000),move(3,9000),move(6,35000,1),move(7,-25000,1)],{draw:1});
    const before=structuredClone(f.events);
    const r=reserveCheck(f);
    assert.deepEqual(r.low,{date:day(today,2),bank:13000,held:10500,available:2500});
    assert.deepEqual(r.bankLow,{date:today,bank:10000});
    assert.equal(r.firstReserve,day(today,2));
    assert.equal(r.gap,500);
    assert.deepEqual(f.events,before);
});

test("a late stage cannot reserve a second stage's costs or cash already paid out",()=>{
    const r=reserveCheck(forecast([bank],[move(1,12000,1,"late"),move(2,-1000,1),
        move(4,-17000),move(4,20000),move(5,38000,1),move(6,-18000,1)],{late:3}));
    assert.equal(r.low.available,4000);
    assert.equal(r.low.held,0);
    assert.equal(r.gap,0);
});
test("missing lender costs keep the receipt unavailable and flag a check",()=>{
    const r=reserveCheck(forecast([bank],[move(1,50000,1),move(2,-9000)]));
    assert.equal(r.low.available,1000);
    assert.match(r.caveat??"",/trade schedule/);
});
test("a partial schedule warns about missing payments",()=>{
    const f=forecast([],[]);
    assert.match(reserveCheck({...f,incompleteReceipts:true}).caveat??"",/incomplete/);
});

test("daily goals distinguish the largest savings shortfall from the lowest available cash",()=>{
    const f=forecast([], [move(1,-9000),move(18,3000),move(19,-2000),move(49,500)]);
    const days=f.days.map(d=>({...d,goal:d.date<"2031-07-01"?1000:3000}));
    const r=reserveCheck({...f,days});
    assert.equal(r.limit,3000);
    assert.equal(r.low.available,1000);
    assert.equal(r.low.date,day(today,1));
    assert.equal(r.firstReserve,"2031-07-01");
    assert.equal(r.firstNegative,undefined);
    assert.equal(r.firstUncovered,undefined);
    assert.equal(r.gap,1000);
    assert.deepEqual(r.worstGoal,{date:"2031-07-01",available:2000,goal:3000,short:1000});
    assert.deepEqual(r.monthly[0],{date:"2031-06-30",available:4000,goal:1000,short:0,low:1000});
    assert.deepEqual(r.monthly[1],{date:"2031-07-31",available:2500,goal:3000,short:500,low:2000});
    assert.equal(r.monthly.length,13);
    assert.equal(r.monthly[8].date,"2032-02-29");
    assert.deepEqual(r.monthly.at(-1),{date:"2032-06-11",available:2500,goal:3000,short:500,low:2500});
});

test("zero is a valid daily goal and dates without one still use the full target",()=>{
    const f=forecast([], [move(0,-10000)]);
    const days=f.days.map((d,i)=>({...d,goal:i===0?0:undefined}));
    const r=reserveCheck({...f,days});
    assert.equal(r.firstReserve,day(today,1));
    assert.equal(r.firstUncovered,undefined);
    assert.equal(r.gap,3000);
    assert.equal(r.worstGoal.date,day(today,1));
});

test("closing cash protects a lender draw received on the last day for next morning's bills",()=>{
    const f=forecast([bank],[move(18,9500,1),move(19,-8500,1)]);
    const r=reserveCheck(f);
    assert.deepEqual(r.monthly[0],{date:"2031-06-30",available:11000,goal:3000,short:0,low:10000});
    assert.equal(r.monthly[1].available,11000);
    assert.equal(r.monthly[1].low,11000);
    assert.equal(r.gap,0);
});

test("closing balances include remaining advances and apply same-day credits only once",()=>{
    const job={...advance,collected:45000,unbilled:5000,plannedReserve:{start:6000,entries:[
        {date:day(today,18),amount:-2500},{date:day(today,49),amount:5000}]}};
    const f=forecast([job],[move(18,-1500,1),move(49,5000,1)]);
    const r=reserveCheck(f);
    assert.deepEqual(r.monthly[0],{date:"2031-06-30",available:5000,goal:3000,short:0,low:4000});
    assert.deepEqual(r.monthly[1],{date:"2031-07-31",available:5000,goal:3000,short:0,low:5000});
    assert.equal(r.monthly[2].available,5000);
});

test("a split lender payment protects the original cost group on the chosen schedule",()=>{
 const split={...move(1,5000,1),simulation:true,splitOf:"draw",splitDate:day(today,4)};
 const f=forecast([bank],[split,move(3,-7500),move(5,-5000,1),move(31,-1000)]);
 const r=reserveCheck(f);
 assert.equal(r.low.available,1500);
 assert.equal(r.firstNegative,undefined);
 assert.equal(r.firstUncovered,undefined);
 assert.equal(r.daily.find(t=>t.date===day(today,3))?.held,5000);
 assert.equal(r.daily.find(t=>t.date===day(today,5))?.held,0);
 assert.equal(f.days[1].incoming,5000);
 assert.equal(f.days[31].cash,1500);
});

test("an actual schedule with the draw and bill on the same day protects cash before deposits",()=>{
 const f=forecast([bank],[move(3,-7500),move(5,-5000,1),move(5,5000,1)]);
 const r=reserveCheck(f);
 assert.equal(r.firstNegative,day(today,5));
 assert.equal(r.low.available,-2500);
 assert.equal(f.days[5].cash,2500);
});
