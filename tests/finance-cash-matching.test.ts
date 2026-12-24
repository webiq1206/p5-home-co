import test from "node:test";
import assert from "node:assert/strict";
import {blank, defaults, periods, plan, sum, type Entry, type Job, type Move, type Snapshot} from "../app/admin/finance/cash-forecast/model.ts";
import {configuredBudget, schema} from "../app/admin/finance/cash-forecast/store.ts";
import {incomeFor} from "../app/admin/finance/cash-forecast/income.ts";

const today = "2027-01-01";
const snap: Snapshot = {today, sync:"", connected:true, fresh:true, warnings:[], bank:100000, operating:100000,
    savings:0, undeposited:0, held:0, tax:0, reserve:5000, cards:0, taxDue:0, burn:0, ar:0, ap:0,
    overdue:0, ytd:null, jobs:[], moves:[], actuals:[], pipeline:[], accounts:[]};
const job: Job = {id:1, name:"Lake", status:"Active", brand:"P5", signed:true, contract:30000, approved:0,
    pending:0, collected:0, open:0, unbilled:30000, budget:20000, actual:0, paid:0, committed:0, remaining:0,
    net:null, gross:10000, earned:0, held:0, start:today, finish:"2027-01-11", notes:[]};
const charge: Move = {id:"Purchase:11", job:0, amount:-3100, kind:"Card charge", source:"QuickBooks",
    date:today, label:"Acme Inc. · Purchase", party:"Acme Inc.", estimated:false};
const entry: Entry = {id:"manual", job:0, amount:-3100, kind:"Subscription", date:"2027-01-03",
    repeat:"Once", end:"", label:"ACME Inc · Software", included:true, estimated:false};
const bill: Move = {...charge, id:"Bill:1", kind:"Bill", label:"Acme Inc. · Bill · S-2", document:"S-2"};
const book = (...entries: Entry[]) => {
    const b = defaults();
    b.base.entries = entries;
    return b;
};

test("a posted purchase covers one recurrence and its allowance, with no movement of opening cash", () => {
    const d = {...snap, actuals:[charge, {...charge}], overhead:[{kind:"Subscription", amount:3100}]};
    const b = book({...entry, repeat:"Monthly"});
    const f = plan(d,b,"Expected");
    assert.equal(f.matches.length,1);
    assert.equal(f.matches[0].planned.id,"manual@2027-01-03");
    assert.equal(f.matches[0].actual.id,charge.id);
    assert.equal(f.matches[0].remaining,0);
    assert.equal(f.days[0].opening,d.bank);
    const months = periods(f.days,"Month");
    assert.equal(months[0].outgoing,0);
    assert.equal(months[1].outgoing,3100);
    assert.equal(f.cash,d.bank-23*3100);
    assert.equal(f.plannedHolds,0);
    assert.deepEqual(d.actuals,[charge,charge]);
});

test("ambiguous evidence, unrelated activity, and same-dollar transfers cannot settle a plan", () => {
    for (const actuals of [
        [charge,{...charge,id:"Purchase:12"}], [charge,{...charge,amount:-2000}],
        [{...charge,kind:"Transfer"}], [{...charge,kind:"Payment to review"}], [{...charge,kind:"Purchase credit",amount:3100}],
        [{...charge,date:"2026-12-28"}], [{...charge,date:"2027-01-02"}], [{...charge,party:"Acme Inc North"}],
        [{...charge,party:undefined,label:"Purchase · 123"}], [{...charge,job:1}], [{...charge,amount:-3050}]
    ]) {
        const f = plan({...snap,actuals},book(entry),"Expected");
        assert.equal(f.matches.length,0);
        assert.equal(sum(f.events),-3100);
    }
    const two = plan({...snap,actuals:[charge]},book(entry,{...entry,id:"second",label:"Acme Inc · Hosting"}),"Expected");
    assert.equal(two.matches.length,0);
    assert.equal(sum(two.events),-6200);
    assert.equal(plan({...snap,actuals:[charge]},book({...entry,kind:"Card payment"}),"Expected").matches.length,0);
});

test("partial amounts require the actual document, and an open balance always takes priority", () => {
    const paid: Move = {...charge,job:1,kind:"Payment",id:"Payment:1",amount:20000,document:"1010",party:"Lake"};
    const due: Entry = {...entry,job:1,kind:"Client payment",amount:30000,label:"Invoice #1010"};
    const d = {...snap,jobs:[job],actuals:[paid]};
    const f = plan(d,book(due),"Expected");
    assert.equal(f.matches[0].remaining,10000);
    assert.equal(sum(f.events),10000);
    assert.equal(plan(d,book({...due,label:"Invoice #1011"}),"Expected").matches.length,0);
    const invoice = {...paid,id:"Invoice:1",kind:"Invoice",amount:10000,faceAmount:30000,date:"2027-02-07"};
    const open = plan({...d,moves:[invoice]},book(due),"Expected");
    assert.equal(open.matches.length,0);
    assert.equal(open.pending[0].source,"Possible duplicate");
    assert.deepEqual(open.events.map(x=>x.id),[invoice.id]);
    assert.equal(sum(open.events),10000);
    const supplier = plan({...snap,actuals:[{...bill,kind:"BillPayment",amount:-1000}]},
        book({...entry,label:"Acme Inc Bill #S-2"}),"Expected");
    assert.equal(supplier.matches[0].remaining,-2100);
    assert.equal(sum(supplier.events),-2100);
});

test("open bills survive posted template IDs, distinct document IDs and unrelated equal payments", () => {
    const first = {...bill,template:"T"};
    const second = {...first,id:"Bill:2",document:"S-3"};
    const issued: Move = {...first,id:"template:T",source:"QuickBooks schedule",included:true};
    const data = {...snap,moves:[first,first,second,issued],postedTemplates:[{template:"T",date:today}]};
    const b = book({...entry,date:today,label:"North Wind"});
    const f = plan(data,b,"Expected");
    assert.deepEqual(f.events.map(x=>x.id),[first.id,second.id,entry.id]);
    assert.equal(sum(f.events),-9300);
    const repeated = plan({...snap,moves:[first]},book(entry,{...entry,id:"other",label:"Acme Inc · Hosting"}),"Expected");
    assert.equal(repeated.pending.length,1);
    assert.equal(sum(repeated.events),-6200);
});

test("selected overrides and simulations stay separate from matching, without mutating source entries", () => {
    const b = book(entry), d = {...snap,actuals:[charge]};
    const s = blank("Trial","trial");
    s.entries = [{...entry,id:"new"}];
    s.changes = [{id:entry.id,amount:-5000,date:"2027-01-08",skip:false}];
    assert.equal(schema.safeParse({...b,cases:[s]}).success,true);
    const f = plan(d,b,"Expected",s);
    assert.equal(f.matches.length,0);
    assert.equal(sum(f.events),-8100);
    assert.equal(f.events.at(-1)?.date,"2027-01-08");
    assert.equal(plan(d,b,"Expected").cash,snap.bank);
    assert.equal(entry.amount,-3100);
    s.changes[0].amount=5000;
    const wrong = plan(d,b,"Expected",s);
    assert.ok(wrong.errors.some(x=>x.includes("direction")));
    assert.equal(sum(wrong.events),-6200);
    s.changes[0].skip=true;
    assert.equal(sum(plan(d,b,"Expected",s).events),-3100);
});

test("payments clear before receipts for lows and runway while each period still closes at net cash", () => {
    const moves = [{...bill,date:"2027-01-10",amount:-120000},
        {...bill,date:"2027-01-10",id:"Invoice:2",kind:"Invoice",amount:140000}];
    const f = plan({...snap,moves},defaults(),"Expected");
    assert.equal(f.breach,"2027-01-10");
    assert.equal(f.zero,f.breach);
    assert.equal(f.low,-20000);
    assert.equal(f.lowDate,f.breach);
    assert.equal(f.gap,25000);
    assert.equal(f.safe,0);
    assert.equal(f.days[9].low,-20000);
    assert.equal(f.days[9].cash,120000);
    const month = periods(f.days,"Month")[0];
    assert.equal(month.low,-20000);
    assert.equal(month.lowDate,"2027-01-10");
    assert.equal(month.cash,120000);
    assert.equal(f.cash,120000);
});

test("monthly owner pay preserves annual cents, original end-of-month anchor and manual included pay", () => {
    const b = book({...entry,kind:"Owner pay",label:"Advance",amount:-15000});
    const budget = configuredBudget("2027-01-01,2027-01-31,2027-01-01,200000,0,0,0,0,0,0,0,0,0,0")!;
    b.budget = {...budget,payFrequency:"Monthly"};
    assert.ok(schema.safeParse(b).success);
    const register: Move = {...charge,id:"owners",source:"Owner register",repeat:"Weekly",amount:-300000,kind:"Owner pay",included:true};
    const f = plan({...snap,moves:[register]},b,"Expected");
    assert.equal(sum(f.events),-40000000);
    assert.equal(f.events.some(x=>x.source==="Owner register"),false);
    const pay = f.events.filter(x=>x.id.startsWith("payday:"));
    assert.deepEqual(pay.slice(0,3).map(x=>x.date),["2027-01-31","2027-02-28","2027-03-31"]);
    assert.equal(pay[13].date,"2028-02-29");
    assert.equal(pay[0].amount,-1666667+15000);
    assert.equal(sum(f.events.filter(e=>e.date<"2028-01-01")),-20000000);
});

test("project dates and cost pressure change estimates only, retaining actual obligations and fixed amounts", () => {
    const work: Move = {...charge,job:1,id:"line:1",source:"Job budget",kind:"Project cost",amount:-10001,date:"2027-01-06",estimated:true};
    const tax = {...bill,source:"Reserve hold",kind:"Payroll tax",id:"taxDue"};
    const ms = {...bill,job:1,source:"Milestone",kind:"Client payment",amount:30000,id:"ms:1",date:"2027-01-19",estimated:true};
    const d = {...snap,jobs:[{...job,remaining:20001}],moves:[work,bill,tax,ms]};
    const s = blank("New timing","scenario");
    s.dates=[{job:1,start:"2027-02-01",finish:"2027-02-21"}];
    s.overrun=10;
    s.excludeKinds=["Subscription","Bill","Payroll tax"];
    assert.ok(schema.safeParse({...book(entry),cases:[s]}).success);
    const f = plan(d,book(entry),"Expected",s);
    assert.equal(f.jobs[0].start,"2027-02-01");
    assert.equal(f.events.find(e=>e.id===work.id)?.date,"2027-02-11");
    assert.equal(f.events.find(e=>e.id===ms.id)?.date,ms.date);
    assert.equal(sum(f.events.filter(e=>e.kind==="Project cost")),-22001);
    assert.equal(sum(f.events.filter(e=>!e.job)),-6200);
    assert.equal(f.events.some(e=>e.id===entry.id),false);
    assert.equal(job.start,today);
    assert.equal(work.amount,-10001);
    s.changes=[{id:work.id,date:"2027-03-01",amount:-9000,skip:false}];
    const override=plan(d,defaults(),"Conservative",s).events.find(e=>e.id===work.id)!;
    assert.equal(override.amount,-9000);
    assert.equal(override.date,"2027-03-01");
});

test("saved exclusions do not remove commitments, reserve holds, job scope, simulation entries or receipts", () => {
    const tax = {...bill,source:"Reserve hold",kind:"Payroll tax",id:"taxDue"};
    const contract = {...bill,source:"Registry",kind:"Contractor",id:"sub",committed:true,amount:-5000};
    const cost = {...entry,id:"job",kind:"Subscription",job:1,estimated:true};
    const receipt = {...entry,id:"cash",kind:"Other income",amount:9000};
    const scenario = blank("Pause","pause");
    scenario.excludeKinds = ["Payroll tax","Subscription","Other income","Contractor","Bill"];
    scenario.entries = [{...entry,id:"trialSubscription"}];
    scenario.changes = [bill,tax,contract].map(m=>({id:m.id,date:"",skip:true}));
    const f = plan({...snap,jobs:[job],moves:[bill,tax,contract]},book(entry,cost,receipt),"Expected",scenario);
    assert.deepEqual(f.events.map(e=>e.id).sort(),["Bill:1","cash","job","sub","taxDue","trialSubscription"]);
    assert.deepEqual(f.removed.map(e=>e.id),[entry.id]);
    assert.ok(f.errors.some(x=>x.includes("commitment")));
});

test("a signed milestone takes priority over a differently named duplicate deposit on another day", () => {
    const milestone: Move = {...charge,id:"ms:7",date:"2027-01-06",job:1,kind:"Client payment",label:"Signing",
        source:"Milestone",amount:30000,estimated:true};
    const deposit: Entry = {...entry,label:"Deposit",date:"2027-01-07",job:1,amount:30000,kind:"Client payment"};
    const data = {...snap,jobs:[job],moves:[milestone]};
    const f = plan(data,book(deposit),"Expected");
    assert.equal(sum(f.events),30000);
    assert.equal(f.events[0].id,milestone.id);
    assert.equal(f.pending[0].id,deposit.id);
    assert.ok(f.errors.some(x=>x.includes("unbilled contract balance")));
    assert.ok(f.issues.some(x=>x.move?.id===deposit.id));
    const s = blank("Extra work","extra");
    s.entries=[{...deposit,id:"added"}];
    assert.equal(sum(plan(data,book(deposit),"Expected",s).events),60000);
    const partlyPaid = {...job,collected:15000,open:10000,unbilled:5000};
    const invoice = {...milestone,source:"QuickBooks",kind:"Invoice",id:"Invoice:1",amount:10000};
    const balance = plan({...snap,jobs:[partlyPaid],moves:[invoice]},book({...deposit,amount:5000},
        {...deposit,id:"other",amount:1,date:"2027-01-10"}),"Expected");
    assert.equal(sum(balance.events),15000);
    assert.equal(balance.pending[0].id,"other");
});

test("a timing edit does not charge the same vendor again after payment posts", () => {
    const b = book({...entry,date:"2026-12-20",amount:-10000});
    b.base.changes = [{id:entry.id,date:"2027-01-03",skip:false}];
    const f = plan({...snap,actuals:[{...charge,id:"BillPayment:9",kind:"BillPayment",amount:-10000}]},b,"Expected");
    assert.equal(f.matches.length,1);
    assert.equal(f.matches[0].planned.date,"2027-01-03");
    assert.equal(f.events.length,0);
    assert.equal(f.cash,snap.bank);
    assert.deepEqual(f.errors,[]);
});

test("one-cent overrides cannot erase outstanding QuickBooks liabilities or fixed commitments", () => {
    const moves = [{...bill,amount:-10000},
        {...bill,id:"cards",kind:"Card payment",source:"Reserve hold",amount:-10000},
        {...bill,id:"sub",kind:"Contractor",source:"Registry",committed:true,amount:-10000}];
    const b = defaults();
    b.base.changes = moves.map(m=>({id:m.id,skip:false,date:"2027-01-12",amount:-1}));
    const f = plan({...snap,moves},b,"Expected");
    assert.equal(sum(f.events),-30000);
    assert.ok(f.events.every(e=>e.amount===-10000 && e.date==="2027-01-12"));
    assert.ok(f.errors.some(e=>e.includes("fixed")));
});

test("income and cash apply price changes to uncommitted work only, including undated commitments", () => {
    const b = defaults();
    const s = blank("Pressure","stress");
    s.overrun = 20;
    for (const committed of [5000,20000]) {
        const j = {...job,remaining:20000,committed,incomePlan:{revenue:30000,cost:20000,office:0}};
        const po = {...bill,job:1,kind:"Purchase order",id:"po:7",amount:-committed,included:true,committed:true};
        for (const moves of [[po],[]]) {
            for (const mode of ["Expected","Conservative","Optimistic"] as const) {
                const f = plan({...snap,jobs:[j],moves},b,mode,s);
                const pct = mode==="Expected" ? 20 : mode==="Conservative" ? 30 : 15;
                const expected = 20000 + (20000-committed)*pct/100;
                const income = incomeFor(f,s,today,j.finish,mode,b.rules);
                assert.equal(income.cost,expected);
                assert.equal(income.profit,30000-expected);
                assert.equal(income.outgoing,expected);
                assert.equal(f.events.find(e=>e.kind==="Purchase order")?.amount,-committed);
                const start = incomeFor(f,s,today,"2027-01-05",mode,b.rules);
                const end = incomeFor(f,s,"2027-01-06",j.finish,mode,b.rules);
                assert.equal(start.cost+end.cost,expected);
            }
        }
    }
});

test("a weekly payroll budget supersedes the register without moving dates or scaling the salary", () => {
    const b = defaults();
    b.budget = {start:today,payday:"2027-01-08",annual:9700000,monthly:[],advertising:today};
    const register: Move = {...charge,id:"owners",source:"Owner register",repeat:"Weekly",amount:-300000,
        kind:"Owner pay",included:true,estimated:true};
    const d = {...snap,moves:[register]};
    for (const mode of ["Conservative","Expected","Optimistic"] as const) {
        const f = plan(d,b,mode);
        const year = f.events.filter(e=>e.date.startsWith("2027"));
        assert.equal(year.length,52);
        assert.equal(year[0].date,"2027-01-08");
        assert.equal(sum(year),-9700000);
    }
    assert.equal(plan(d,defaults(),"Expected").events[0].source,"Owner register");
});

test("an issued template and matching purchase consume the same allowance only once", () => {
    const template: Move = {...charge,source:"QuickBooks schedule",id:"template:T",kind:"Subscription",
        repeat:"Monthly",included:true,estimated:true,template:"T"};
    const f = plan({...snap,overhead:[{kind:"Subscription",amount:6200}],moves:[template],
        actuals:[{...charge,template:"T"}],postedTemplates:[{template:"T",date:today}]},book(entry),"Expected");
    assert.equal(f.matches.length,1);
    const jan = periods(f.days,"Month")[0];
    assert.equal(jan.outgoing,3100);
    assert.ok(jan.items.every(e=>e.source==="Allowance"));
});
