import assert from "node:assert/strict";
import test from "node:test";
import {cashDuplicates} from "../app/admin/finance/cash-forecast/cash-duplicates.ts";
import {defaults, plan, type Entry, type Job, type Move, type Snapshot} from "../app/admin/finance/cash-forecast/model.ts";

const today = "2032-01-01", date = "2032-02-10";
const job:Job = {id:7, name:"Test remodel", status:"Active", brand:"Sample", signed:true,
    contract:100000, approved:0, pending:0, collected:100000, open:0, unbilled:0, budget:28125,
    actual:0, paid:0, committed:0, remaining:28125, net:71875, gross:71875, earned:100000,
    held:0, start:today, finish:date, notes:[], progressBasis:"fixed"};
const trade:Move = {id:"work:7:1", job:7, label:"Trim rough-in", amount:-28125, date,
    source:"Progress plan", kind:"Project cost", estimated:true, included:true};
const manual:Entry = {id:"entry", job:7, label:"  TRIM  rough in ", amount:-28125, date,
    kind:"Contractor", estimated:false, included:false, repeat:"Once", end:""};
const input:Snapshot = {today, sync:"", connected:true, fresh:true, warnings:[], bank:150000,
    operating:150000, savings:0, undeposited:0, held:0, tax:0, reserve:0, cards:0, taxDue:0,
    burn:0, ar:0, ap:0, overdue:0, ytd:null, jobs:[job], moves:[trade], pipeline:[], accounts:[], actuals:[]};

function forecast(entry:Entry, moves:Move[]=[trade]) {
    const b = defaults();
    b.base.entries = [entry];
    return plan({...input,moves},b,"Expected");
}

test("a manual job cost can repeat a progress trade even under a different category",()=>{
    const f = forecast(manual);
    const day = f.days.find(d=>d.date===date)!;
    const before = structuredClone(day);
    const reviews = cashDuplicates(f);
    assert.equal(reviews.length,1);
    assert.match(reviews[0],/duplicate.*Test remodel.*Trim rough-in.*\$281\.25.*2032-02-10/i);
    assert.deepEqual(day,before);
    assert.equal(day.outgoing,56250);
    assert.equal(f.cash,input.bank-56250);
    day.items.reverse();
    assert.deepEqual(cashDuplicates(f),reviews);
});

test("matching requires a dated, cent-exact cost for the same job and normalized label",()=>{
    for (const change of [{date:"2032-02-11"},{amount:-28124},{job:8},{job:0},
        {label:"Trim rough-in 2"},{kind:"Payroll"},{amount:28125,kind:"Other income"}]) {
        const f = forecast({...manual,...change});
        assert.deepEqual(cashDuplicates(f),[]);
    }
    const overdue = forecast({...manual,date:"2031-12-24"},[{...trade,date:"2031-12-15"}]);
    assert.equal(overdue.days[0].items.length,2);
    assert.deepEqual(cashDuplicates(overdue),[]);
});

test("a skipped cost, a separate document or a split installment is not a second funded trade",()=>{
    const b = defaults();
    b.base.entries = [manual];
    b.base.changes = [{id:trade.id,date,skip:true}];
    const skipped = plan(input,b,"Expected");
    assert.equal(skipped.removed.length,1);
    assert.deepEqual(cashDuplicates(skipped),[]);
    for (const other of [{...trade,splitOf:"work:7:0",simulation:true},
        {...trade,source:"QuickBooks",kind:"Bill"}, {...trade,source:"Job budget"}]) {
        assert.deepEqual(cashDuplicates(forecast(manual,[other])),[]);
    }
});

test("weekly payroll has distinct occurrence IDs, but applying an ID again on another day is flagged once",()=>{
    const f = forecast({...manual,job:0,kind:"Payroll",date:today,repeat:"Weekly"},[]);
    assert.ok(f.events.length>150);
    assert.deepEqual(cashDuplicates(f),[]);
    const first = f.days[0].items[0];
    for (const d of [f.days[1],f.days[2]]) d.items.push({...first,date:d.date});
    const reviews = cashDuplicates(f);
    assert.equal(reviews.length,1);
    assert.match(reviews[0],/duplicate.*2032-01-01.*ID/i);
});
