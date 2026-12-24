import test from "node:test";
import assert from "node:assert/strict";
import {blank,defaults,plan,presets,sum,type Move,type Snapshot} from "../app/admin/finance/cash-forecast/model.ts";
import {protectedMove} from "../app/admin/finance/cash-forecast/matching.ts";
import {incomeFor} from "../app/admin/finance/cash-forecast/income.ts";
import {analyzeDecision} from "../app/admin/finance/cash-forecast/advisor.ts";

const today="2030-04-16";
const draw={date:"2030-04-12",total:100000,remaining:50000,cleared:50000};
const register:Move={id:"owners",label:"Combined",source:"Owner register",kind:"Owner pay",
    job:0,date:today,repeat:"Weekly",included:true,estimated:true,amount:-23077};
const data:Snapshot={today,sync:today,balanceSync:today,connected:true,fresh:true,warnings:[],
    bank:2000000,operating:2000000,savings:0,undeposited:0,held:0,tax:0,reserve:10000,
    cards:0,taxDue:0,burn:100000,ar:0,ap:0,overdue:0,ytd:null,jobs:[],actuals:[],pipeline:[],accounts:[],
    moves:[register],overhead:[{kind:"Owner pay",amount:100000}],ownerDraw:draw};
const april=(m:Move)=>m.date.startsWith("2030-04");
const may=(m:Move)=>m.date.startsWith("2030-05");
const makeBook=(payFrequency:"Monthly"|"Weekly")=>({...defaults(),budget:{
    start:"2030-04-01",payday:"2030-04-26",advertising:"2030-04-01",annual:1200000,payFrequency,monthly:[]}});

test("partial book posting is a single protected cash-only hold in every scenario",()=>{
    for (const b of [defaults(),makeBook("Monthly"),makeBook("Weekly")]) for (const mode of presets) {
        const normal=plan({...data,ownerDraw:undefined},b,mode);
        const f=plan(data,b,mode);
        const rows=f.events.filter(april);
        assert.equal(rows.length,1);
        const hold=rows[0];
        assert.ok(protectedMove(hold));
        assert.equal(hold.kind,"Distribution");
        assert.equal(hold.date,today);
        assert.equal(hold.original,draw.date);
        assert.equal(hold.amount,-draw.remaining);
        assert.equal(f.days[0].opening,data.bank);
        assert.equal(f.days[0].cash,data.bank-draw.remaining);
        assert.equal(f.plannedHolds,draw.remaining);
        assert.equal(f.free,data.bank-data.reserve-draw.remaining);
        assert.ok(f.issues.some(i=>i.title.includes("issued owner draws")));
        assert.deepEqual(f.events.filter(may),normal.events.filter(may));
        const income=incomeFor(f,undefined,today,"2030-04-30",mode,b.rules);
        assert.equal(income.expenses,0);
        assert.equal(income.net,0);
        assert.equal(income.outgoing,draw.remaining);
        assert.deepEqual(income.cashOnly,[{kind:"Distribution",amount:draw.remaining}]);
        const scenario=blank("Changed","test");
        scenario.excludeKinds=["Distribution","Owner pay"];
        scenario.changes=[{id:hold.id,skip:true,date:"2030-05-20",amount:-25}];
        assert.deepEqual(plan(data,b,mode,scenario).events.filter(april),rows);
    }
    assert.equal(analyzeDecision(data,defaults(),undefined,{kind:"spend"}).targets.safeSpend,null);
});

test("bank clearance and posting to the opening balance are independent",()=>{
    for (const cleared of [0,50000,100000]) for (const remaining of [0,50000,100000]) {
        const d={...data,bank:data.bank-draw.total+remaining,ownerDraw:{...draw,remaining,cleared},moves:[]};
        const f=plan(d,defaults(),"Expected");
        assert.equal(f.days[0].cash,data.bank-draw.total);
        assert.equal(f.plannedHolds,remaining);
        assert.equal(sum(f.events.filter(april))||0,-remaining||0);
        assert.equal(f.events.filter(april).length,remaining?1:0);
        assert.equal(f.issues.some(i=>i.title.includes("issued owner draws")),!!remaining||cleared<draw.total);
        assert.equal(sum(f.events.filter(may)),-100000);
    }
});

test("owner pay resumes next month even if the old draw has not posted",()=>{
    for (const remaining of [0,50000]) {
        const b=makeBook("Monthly");
        const f=plan({...data,today:"2030-05-01",ownerDraw:{...draw,remaining}},b,"Expected");
        assert.equal(f.days[0].outgoing,remaining);
        assert.equal(sum(f.events.filter(may)),-100000-remaining);
        assert.equal(f.events.filter(m=>may(m)&&m.kind==="Owner pay").length,1);
    }
});

test("manual payments, other overhead and taxes remain visible alongside an overlap warning",()=>{
    const b=makeBook("Monthly");
    b.base.entries.push({id:"manual",kind:"Owner pay",job:0,amount:-123,label:"Extra pay",date:"2030-04-24",
        end:"",repeat:"Once",included:true,estimated:false});
    const f=plan(data,{...b,budget:{...b.budget,monthly:[{kind:"Payroll tax",amount:3000},
        {kind:"Subscription",amount:6000}]}}, "Expected");
    assert.equal(f.events.find(e=>e.id==="manual")?.amount,-123);
    assert.equal(f.issues.find(i=>i.title.includes("duplicate owner payments"))?.amount,123);
    assert.equal(sum(f.events.filter(april)),-draw.remaining-123-1500-3000);
});

test("a future draw or invalid amount cannot suppress automatic owner pay",()=>{
    const b=makeBook("Monthly");
    for (const ownerDraw of [{...draw,date:"2030-04-17"},{...draw,remaining:-1},{...draw,cleared:100001},
        {...draw,total:0},{...draw,date:"2030-02-31"},{...draw,remaining:1.5}]) {
        const f=plan({...data,ownerDraw},b,"Expected");
        assert.equal(sum(f.events.filter(april)),-100000);
        if (ownerDraw.date<=today) assert.ok(f.errors.length);
    }
});
