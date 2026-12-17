import { test } from "node:test";
import assert from "node:assert/strict";
import { balanceByAccount } from "../app/lib/finance/qbo/balance.ts";
import { schema } from "../app/admin/finance/cash-forecast/store.ts";
import { blank, defaults, money, month, monthsUntil, periods, plan, recurring, spread, sum, views, type Snapshot, type Move, type Entry } from "../app/admin/finance/cash-forecast/model.ts";
const snapshot: Snapshot = { today: "2026-12-16", sync: "", connected: true, fresh: true, warnings: [], bank: 100000, operating: 100000, savings: 0, undeposited: 3000, held: 0, tax: 0, reserve: 25000, cards: 0, taxDue: 0, burn: 0, ar: 0, ap: 0, overdue: 0, ytd: null, jobs: [], moves: [], pipeline: [], accounts: [], actuals: [] };
const move: Move = { id: "a", amount: -10000, job: 0, label: "Expense", source: "QuickBooks", date: "2026-12-20", kind: "Bill", estimated: false };
const entry: Entry = { id: "b", amount: -10000, job: 0, label: "Renewal", date: "2026-12-31", kind: "Subscription", estimated: false, included: false, repeat: "Monthly", end: "" };
test("calendar anchors never drift after a short month", () => {
    assert.equal(month("2028-01-31", 1), "2028-02-29");
    assert.equal(month("2028-02-29", 12), "2029-02-28");
    assert.equal(monthsUntil("2027-01-31", "2027-02-28"), 1);
    const r = recurring({ ...move, repeat: "Monthly", date: "2026-12-31" }, "2027-02-01", "2027-04-30");
    assert.deepEqual(r.map(x => x.date), ["2027-02-28", "2027-03-31", "2027-04-30"]);
    for (const [repeat, count] of [["Weekly", 5], ["Biweekly", 3], ["Quarterly", 1], ["Annual", 1]] as const)
        assert.equal(recurring({ ...move, date: "2026-12-01", end: "2026-12-30", repeat }, "2026-12-01", "2028-01-01").length, count);
});
test("intramonth low and first cash exhaustion survive a positive month end", () => {
    const b = defaults();
    b.rules.gross = 25;
    b.rules.size = 150000;
    const result = plan({ ...snapshot, moves: [{ ...move, amount: -120000 }, { ...move, id: "r", date: "2026-12-30", amount: 140000 }] }, b, "Expected");
    assert.equal(result.zero, "2026-12-20");
    assert.equal(result.breach, result.zero);
    assert.equal(result.low, -20000);
    assert.equal(result.cash, 120000);
    assert.equal(result.gap, 45000);
    assert.equal(result.salesNeeded, 180000);
    assert.equal(result.jobsNeeded, 2);
    assert.equal(result.sign, "2026-11-06");
    assert.equal(result.lead, "2026-10-07");
    for (const group of views) {
        const rows = periods(result.days, group);
        assert.equal(rows.at(-1)?.cash, result.cash);
        assert.equal(rows.reduce((s, x) => s + x.incoming - x.outgoing, 0), 20000);
    }
});
test("late AR stays out, late AP appears once, unsupported dates do not become cash", () => {
    const b = defaults(), d = { ...snapshot, moves: [{ ...move, date: "2026-10-01" }, { ...move, id: "r", date: "2026-11-30", amount: 5000 }, { ...move, id: "v", date: "" }] };
    const base = plan(d, b, "Expected");
    assert.equal(base.pending.length, 2);
    assert.equal(base.events[0].date, snapshot.today);
    assert.equal(base.cash, 90000);
    b.base.changes = [{ id: "r", date: "2026-12-25", skip: false }];
    assert.equal(plan(d, b, "Expected").cash, 95000);
    assert.equal(plan(d, b, "Conservative").events[1].date, "2027-01-08");
    assert.equal(plan(d, b, "Optimistic").events[1].date, "2026-12-18");
});
test("operating burn covers existing spend, incremental payroll stays incremental", () => {
    const b = defaults();
    b.rules.burn = 31000;
    b.base.entries = [{ ...entry, included: true }];
    const s = blank("Hire", "c");
    s.entries = [{ ...entry, id: "d", kind: "Payroll" }];
    const base = plan(snapshot, b, "Expected");
    assert.equal(sum(base.events.filter(e => e.date.startsWith("2026-12"))), -16000);
    assert.equal(sum(base.events.filter(e => e.date.startsWith("2027-01"))), -31000);
    assert.equal(plan(snapshot, b, "Expected", s).cash, base.cash - 240000);
    assert.equal(plan(snapshot, b, "Expected").cash, base.cash);
    assert.equal(spread(31001, "2027-01-01", "2027-12-31").reduce((n, x) => n + x[1], 0), 31001);
});
test("skip one occurrence, preserve schedule and source amounts", () => {
    const b = defaults();
    b.base.entries = [entry];
    const s = blank("Pause", "c");
    s.changes = [{ id: "b@2027-01-31", date: "", skip: true }];
    assert.equal(plan(snapshot, b, "Expected", s).events.length, 23);
    assert.equal(plan(snapshot, b, "Expected").events.length, 24);
    assert.equal(plan({ ...snapshot, moves: [move, move] }, defaults(), "Expected").events.length, 1);
    assert.equal(plan({ ...snapshot, moves: [{ ...move, date: entry.date }] }, b, "Expected").pending.length, 1);
});
test("no unsupported spend, zero and unbounded runway are distinct", () => {
    const base = plan({ ...snapshot, held: 90000, ap: 1500, cards: 10000, taxDue: 500 }, defaults(), "Expected");
    assert.equal(base.free, -27000);
    assert.equal(base.safe, 0);
    assert.equal(base.runway, null);
    assert.equal(plan({ ...snapshot, bank: 0 }, defaults(), "Expected").runway, 0);
    assert.equal(plan({ ...snapshot, bank: -1 }, defaults(), "Expected").salesNeeded, null);
});
test("reject invalid dates, non-cent values, mismatched directions and duplicate IDs", () => {
    const b = defaults();
    b.base.entries = [entry];
    assert.ok(schema.safeParse(b).success);
    for (const v of [{ amount: 1 }, { amount: 0 }, { amount: -10.33 }, { date: "2026-02-29" }, { end: "2025-01-01" }, { amount: -Infinity }])
        assert.equal(schema.safeParse({ ...b, base: { ...b.base, entries: [{ ...entry, ...v }] } }).success, false);
    assert.equal(schema.safeParse({ ...b, cases: [b.base] }).success, false);
});
test("balance sheet ignores parent and subtotal duplication and retains credit signs", () => {
    const amounts = balanceByAccount({ Rows: { Row: [{ Header: { ColData: [{ id: "a" }, { value: "0.00" }] }, Rows: { Row: [{ ColData: [{ id: "b" }, { value: "1,234.56" }] }, { ColData: [{ id: "c" }, { value: "-2.01" }] }] }, Summary: { ColData: [{ id: "a" }, { value: "1,232.55" }] } }] } });
    assert.deepEqual([...amounts.values()], [0, 1234.56, -2.01]);
});

import {expenseKind,splitExpenses} from "../app/admin/finance/cash-forecast/cost-rules.ts";
import {normalizeRecurring} from "../app/lib/finance/qbo/recurring.ts";
import type {Job} from "../app/admin/finance/cash-forecast/model.ts";

test("a larger subscription cannot erase payroll, benefits or marketing, even with an isolated scenario",()=>{
    const overhead=splitExpenses([
        {name:"Website marketing",group:"Expenses",monthly:300},
        {name:"Software",group:"Expenses",monthly:50},
        {name:"Wages",group:"Expenses",monthly:800},
        {name:"Payroll taxes",group:"Expenses",monthly:100},
        {name:"Health insurance",group:"Expenses",monthly:50},
        {name:"Job materials",group:"COGS",monthly:8500},
    ],150000,20000);
    assert.equal(overhead.reduce((s,v)=>s+v.amount,0),150000);
    assert.equal(expenseKind("Google Ads"),"Advertising");
    assert.equal(expenseKind("Payroll service fees"),"Overhead");
    const d={...snapshot,today:"2027-01-01",overhead,burn:150000};
    const b=defaults();
    b.base.entries=[{...entry,date:"2027-01-03",included:true,amount:-30000}];
    const base=plan(d,b,"Expected");
    const jan=base.events.filter(m=>m.date.startsWith("2027-01"));
    assert.equal(sum(jan),-175000);
    assert.equal(sum(jan.filter(m=>m.kind==="Payroll")),-80000);
    assert.equal(sum(jan.filter(m=>m.kind==="Advertising")),-30000);
    const scenario=blank("Hire","abc");
    scenario.entries=[{...entry,id:"hire",kind:"Payroll",included:true,amount:-50000,date:"2027-01-15",repeat:"15th & month end"}];
    assert.equal(plan(d,b,"Expected",scenario).cash,base.cash-48*50000);
    assert.equal(plan(d,b,"Expected").cash,base.cash);
    assert.ok(schema.safeParse({...b,cases:[scenario]}).success);
});
test("twice monthly honors leap years and inclusive end dates, annual renewals do not stack on monthly averages",()=>{
    assert.deepEqual(recurring({...move,date:"2028-01-16",repeat:"15th & month end",end:"2028-03-15"},"2028-01-01","2028-05-01").map(m=>m.date),
        ["2028-01-31","2028-02-15","2028-02-29","2028-03-15"]);
    const b=defaults();
    b.base.entries=[{...entry,repeat:"Annual",date:"2027-11-01",amount:-120000,included:true}];
    const f=plan({...snapshot,today:"2027-01-01",burn:10000,overhead:[{kind:"Subscription",amount:10000}]},b,"Expected");
    assert.equal(sum(f.events),-240000);
});
test("open orders and contractor schedules draw once against dated work on a job with an unconfirmed price",()=>{
    const j={id:2,name:"Test",status:"Active",signed:false,start:"",finish:"",remaining:90000,committed:20000,actual:10000} as Job;
    const d={...snapshot,jobs:[j],moves:[
        {...move,job:2},
        {...move,id:"po",kind:"Purchase order",job:2,amount:-20000,included:true},
        {...move,id:"job",kind:"Project cost",job:2,amount:-70000,included:true,source:"Job budget"},
    ]};
    const b=defaults();
    b.base.entries=[{...entry,job:2,kind:"Contractor",amount:-40000,repeat:"Once",included:true}];
    const f=plan(d,b,"Expected");
    assert.equal(sum(f.events),-100000);
    assert.equal(f.events.find(m=>m.id==="job")?.amount,-30000);
    const s=blank("Stop","stop");s.cancel=[2];
    assert.equal(sum(plan(d,b,"Expected",s).events),-30000);
    assert.equal(sum(plan({...d,jobs:[{...j,actual:0,committed:0,status:"Proposal"}],moves:[]},defaults(),"Expected").events),0);
});
test("automated QuickBooks purchases respect month ends, credits, limits, exclusions and posting IDs",()=>{
    const info={Active:true,Name:"Tool",RecurType:"Automated",ScheduleInfo:{IntervalType:"Monthly",NumInterval:1,DayOfMonth:31,NextDate:"2027-02-28"}};
    const item={TotalAmt:35.48,RecurringInfo:info,EntityRef:{name:"Example"}};
    const report=normalizeRecurring([{Id:"1",Purchase:item},{Id:"2",Purchase:{...item,Credit:true}},
        {Id:"3",Bill:{...item,RecurringInfo:{...info,Active:false}}},
        {Id:"4",Bill:{...item,RecurringInfo:{...info,ScheduleInfo:{...info.ScheduleInfo,MaxOccurrences:3}}}},
        {Id:"5",Purchase:{...item,CurrencyRef:{value:"CAD"}}}]);
    assert.equal(report.rows.length,2);
    assert.equal(report.review.length,2);
    assert.equal(report.rows[0].amount,3548);
    assert.equal(report.rows[1].repeat,"Once");
    const template={...move,...report.rows[0],source:"QuickBooks schedule",amount:-3548,template:"1"};
    const d={...snapshot,moves:[template],postedTemplates:[{template:"1",date:"2027-02-28"}]};
    assert.equal(plan(d,defaults(),"Expected").events[0].date,"2027-03-31");
    const match=plan({...snapshot,moves:[template,{...move,date:template.date,amount:template.amount}]},defaults(),"Expected");
    assert.equal(match.pending.length,1);
    assert.equal(sum(match.events.filter(m=>m.date===template.date)),-3548);
});

import {configuredBudget} from "../app/admin/finance/cash-forecast/store.ts";
import {actualMonths,budgetTotal} from "../app/admin/finance/cash-forecast/cost-rules.ts";
test("monthly operating plan starts on schedule and preserves annual gross across weekly rounding",()=>{
    const raw="2027-01-01,2027-01-08,2027-01-01,97000,600,400,1200,750,520,890,250,410,200,750";
    const b=defaults(),budget=configuredBudget(raw);
    assert.ok(budget);
    assert.equal(configuredBudget(raw+",45"),undefined);
    assert.equal(configuredBudget(raw.replace("01-08","02-29")),undefined);
    b.budget=budget;
    assert.ok(schema.safeParse(b).success);
    const forecast=plan({...snapshot,overhead:[{kind:"Advertising",amount:20000}],burn:20000},b,"Expected");
    const year=forecast.events.filter(m=>m.date.startsWith("2027-"));
    const pay=year.filter(m=>m.kind==="Owner pay");
    assert.equal(pay.length,52);
    assert.equal(sum(pay),-9700000);
    assert.equal(pay[0].date,"2027-01-08");
    assert.equal(sum(year.filter(m=>m.kind==="Advertising")),-480000);
    assert.equal(sum(year),-budget.annual-12*(budgetTotal(budget)-Math.round(budget.annual/12)));
    assert.equal(forecast.events.some(m=>m.date.startsWith("2026-")),false);
});
test("an issued payment uses its allowance once, and remains covered after the charge clears",()=>{
    const schedule={...move,amount:-30000,source:"QuickBooks schedule",date:"2026-12-20",kind:"Advertising",included:true,repeat:"Monthly",template:"A"} as Move;
    const bill={...move,id:"bill",amount:-30000};
    const input={...snapshot,today:"2026-12-01",moves:[schedule,bill],overhead:[{kind:"Advertising",amount:30000}],burn:30000};
    const total=(d:Snapshot)=>sum(plan(d,defaults(),"Expected").events.filter(e=>e.date.startsWith("2026-12")));
    assert.equal(total(input),-30000);
    const postedTemplates=[{template:"A",date:schedule.date}];
    assert.equal(total({...input,postedTemplates}),-30000);
    assert.equal(total({...input,today:"2026-12-21",moves:[schedule],postedTemplates}),0);
    assert.equal(total({...input,today:"2026-12-21",moves:[],actualMonths:[{month:"2026-12",lines:[{kind:"Advertising",name:"Ads",amount:30000}]}]}),0);
    assert.equal(money(-0),"$0.00");
});
test("posted actuals retain credits and the expense control total without counting job COGS",()=>{
    const actuals=actualMonths({periods:[{start:"2026-11-01",end:null,label:"Nov"}],totals:{Expenses:[600]},
        accounts:[{group:"Expenses",name:"Software",amounts:[-20]},{group:"Expenses",name:"Marketing",amounts:[500]},
            {group:"COGS",name:"Job costs",amounts:[9999]}]});
    assert.deepEqual(actuals[0].lines.map(l=>[l.kind,l.amount]),[["Subscription",-2000],["Advertising",50000],["Overhead",12000]]);
});

test("December starts preserve annual pay over a 53-Friday year, a 52-Friday year and a midyear refresh",()=>{
    const b=defaults();
    b.budget=configuredBudget("2026-12-01,2026-12-18,2026-12-17,136000,790,1400,100,200,400,500,700,300,150,200");
    assert.ok(b.budget);
    const project=(today:string)=>plan({...snapshot,today},b,"Expected").events;
    const upcoming=project("2026-12-17");
    const owner=(e:Move)=>e.kind==="Owner pay";
    const december=upcoming.filter(e=>e.date.startsWith("2026-12"));
    assert.equal(sum(december.filter(owner)),-Math.round(2*b.budget.annual/52));
    assert.equal(sum(december.filter(e=>e.kind==="Advertising")),-Math.round(140000*15/31));
    const full=project("2027-01-01").filter(owner);
    for (const [year,n] of [["2027",53],["2028",52]] as const){
        const yearPay=full.filter(e=>e.date.startsWith(year));
        assert.equal(yearPay.length,n);
        assert.equal(sum(yearPay),-b.budget.annual);
        assert.ok(yearPay.every(m=>Math.abs(-m.amount-b.budget!.annual/n)<1));
    }
    assert.deepEqual(project("2027-06-02").filter(e=>owner(e)&&e.date<"2028-01-01"),
        full.filter(e=>e.date>="2027-06-02"&&e.date<"2028-01-01"));
});
