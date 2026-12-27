import test from "node:test";
import assert from "node:assert/strict";
import {analyzeDecision,type Advice} from "../app/admin/finance/cash-forecast/advisor.ts";
import {blank,defaults,plan,type Snapshot,type Move} from "../app/admin/finance/cash-forecast/model.ts";

const today="2027-01-01";
const snap:Snapshot={today,sync:today,balanceSync:today,connected:true,fresh:true,warnings:[],bank:10_000_000,
    operating:10_000_000,savings:0,undeposited:0,held:0,tax:10000,reserve:90000,cards:0,taxDue:0,burn:10000,
    ar:0,ap:0,overdue:0,ytd:null,jobs:[],moves:[],actuals:[],pipeline:[],accounts:[]};
const book=defaults();
book.rules.gross=30;
const windowFor=(r:Advice,label:string,mode="Expected")=>r.horizons.find(h=>h.mode===mode&&h.label===label)!;
const invoice:Move={id:"Invoice:1",date:today,amount:90000,label:"Fixture",kind:"Invoice",job:0,source:"QuickBooks",estimated:false};
const bill:Move={...invoice,id:"Bill:1",kind:"Bill",amount:-60000};

test("fifteen decision windows preserve opening cash, daily lows and the base model without writes",()=>{
    const data={...snap,moves:[invoice,bill]};
    const backup=structuredClone({data,book});
    const advice=analyzeDecision(data,book,undefined,{kind:"priorities"});
    assert.equal(advice.horizons.length,15);
    assert.equal(advice.targets.reserve,100000);
    assert.equal(advice.targets.monthlyBurn,10000);
    for(const mode of ["Expected","Conservative","Optimistic"] as const){
        const baseline=plan(data,book,mode);
        const full=windowFor(advice,"36 months",mode);
        assert.equal(full.low,baseline.low);
        assert.equal(full.lowDate,baseline.lowDate);
        assert.equal(full.baselineLow,full.low);
        assert.equal(full.close,baseline.cash);
        assert.equal(full.net,full.close-data.bank);
        assert.equal(full.low<=data.bank+bill.amount,true);
    }
    assert.equal(windowFor(advice,"30 days").through,"2027-01-30");
    assert.equal(windowFor(advice,"365 days").through,"2027-12-31");
    assert.deepEqual({data,book},backup);
});

test("annual hire preserves cents and overhead changes every month while a distribution happens once",()=>{
    const base=analyzeDecision(snap,book,undefined,{kind:"priorities"});
    const hire=analyzeDecision(snap,book,undefined,{kind:"hire",amount:1200001,burden:25});
    assert.equal(hire.targets.monthlyBurn,135000);
    assert.equal(windowFor(hire,"365 days").outgoing-windowFor(base,"365 days").outgoing,1500001);
    assert.equal(windowFor(hire,"24 months").outgoing-windowFor(base,"24 months").outgoing,3000002);
    const overhead=analyzeDecision(snap,book,undefined,{kind:"overhead",amount:2500,start:"2027-01-31"});
    assert.equal(windowFor(overhead,"30 days").close,windowFor(base,"30 days").close);
    assert.equal(windowFor(overhead,"365 days").outgoing,150000);
    for(const kind of ["spend","distribute"] as const){
        const single=analyzeDecision(snap,book,undefined,{kind,amount:4444});
        assert.equal(windowFor(single,"24 months").outgoing-windowFor(base,"24 months").outgoing,4444);
        assert.equal(single.targets.breakEven,base.targets.breakEven);
    }
});

test("advertising replaces rather than stacks with the existing plan, and fixed commitments stay",()=>{
    const data={...snap,overhead:[{kind:"Advertising",amount:7000},{kind:"Accounting",amount:3000}]};
    const ad=analyzeDecision(data,book,undefined,{kind:"marketing",amount:5000});
    assert.equal(ad.targets.monthlyBurn,8000);
    for(const mode of ["Expected","Conservative","Optimistic"]){
        const first=windowFor(ad,"365 days",mode);
        assert.equal(first.incoming,0);
    }
    assert.equal(windowFor(ad,"365 days").outgoing,96000);
    const fixed={...invoice,id:"reserved",kind:"Advertising",amount:-8000,committed:true};
    const locked=analyzeDecision({...data,moves:[fixed]},book,undefined,{kind:"marketing",amount:5000});
    assert.equal(windowFor(locked,"365 days").outgoing,99000);
    assert.ok(locked.warnings.some(w=>w.includes("commitments exceed")));
});

test("collection delay leaves financing and obligations alone, and never invents an ambiguous receipt",()=>{
    const financing={...invoice,id:"loan",kind:"Financing",amount:11000};
    const d={...snap,moves:[invoice,bill,financing]};
    const delay=analyzeDecision(d,book,undefined,{kind:"delay",days:35});
    assert.equal(windowFor(delay,"30 days").incoming,11000);
    assert.equal(windowFor(delay,"90 days").incoming,101000);
    const baseline=analyzeDecision(d,book,undefined,{kind:"priorities"});
    assert.equal(windowFor(delay,"24 months").close,windowFor(baseline,"24 months").close);
    const ambiguous=analyzeDecision({...d,moves:[invoice,{...invoice,id:"repeat"}]},book,undefined,{kind:"delay",days:45,amount:90000});
    assert.equal(ambiguous.targets.safeSpend,null);
    assert.equal(windowFor(ambiguous,"30 days").incoming,180000);
    const nearEnd=analyzeDecision({...d,moves:[{...invoice,date:"2029-12-30"}]},book,undefined,{kind:"delay",days:7});
    assert.equal(windowFor(nearEnd,"36 months").incoming,0);
    assert.ok(nearEnd.calculations.some(c=>c.includes("beyond")));
});

test("sales goals use earnings, profit and overhead, not the value of invoices or customer advances",()=>{
    const data={...snap,moves:[invoice]};
    const goals=analyzeDecision(data,book,undefined,{kind:"revenue"});
    assert.equal(goals.targets.breakEven,400000);
    assert.equal(goals.targets.additionalSales,1000000);
    assert.equal(analyzeDecision(data,book,undefined,{kind:"revenue",amount:900000}).targets.additionalSales,900000);
    assert.equal(analyzeDecision(data,book,undefined,{kind:"profit",amount:30000}).targets.additionalSales,500000);
    const missing=analyzeDecision(data,defaults(),undefined,{kind:"profit"});
    assert.equal(missing.targets.additionalSales,null);
    assert.equal(missing.targets.breakEven,null);
});

test("reserves change the floor but not the bank, unknown amounts and scenarios withhold spending capacity",()=>{
    const covered={...snap,overhead:[{kind:"Owner pay",amount:9000},{kind:"Payroll tax",amount:1000}]};
    const fixed=analyzeDecision(covered,book,undefined,{kind:"reserve",amount:10000000});
    const days=analyzeDecision(snap,book,undefined,{kind:"reserve",days:90});
    assert.equal(windowFor(fixed,"30 days").close,windowFor(days,"30 days").close);
    assert.equal(fixed.targets.reserve,10010000);
    assert.equal(days.targets.reserve,Math.ceil(10000*12*90/365)+snap.tax);
    assert.equal(fixed.targets.safeSpend,0);
    const s=blank("Case","case");
    for(const r of [
        analyzeDecision({...snap,warnings:["Check payroll"]},book,undefined,{kind:"priorities"}),
        analyzeDecision({...snap,fresh:false},book,undefined,{kind:"vendors"}),
        analyzeDecision(snap,book,undefined,{kind:"hire",amount:20000}),
        analyzeDecision(snap,book,undefined,{kind:"hire",amount:-1}),
        analyzeDecision(snap,book,undefined,{kind:"overhead",amount:200,start:"2027-02-30"}),
        analyzeDecision(snap,book,s,{kind:"spend",amount:2000})
    ]){
        assert.equal(r.provisional,true);
        assert.equal(r.targets.safeSpend,null);
        assert.ok(r.warnings.length>0);
    }
});

test("vendor due dates require evidence and history omits a partial current month",()=>{
    const history=["2026-11","2026-12","2027-01"].map((month,i)=>({month,lines:[{kind:"Rent",name:"lease",amount:1000+i*100}]}));
    const d={...snap,actualMonths:history,moves:[invoice,bill,{...bill,id:"guess",needsDate:true},{...bill,id:"future",date:"2027-08-01"}]};
    const advice=analyzeDecision(d,book,undefined,{kind:"vendors"});
    assert.deepEqual(advice.deadlines,[{date:today,label:"Fixture",kind:"Bill",amount:-60000}]);
    assert.deepEqual(advice.history,[{month:"2026-11",overhead:1000},{month:"2026-12",overhead:1100}]);
    assert.ok(advice.calculations.some(s=>s.includes("higher")));
});

test("next payment follows the earliest scheduled receipt, not all payments, including across scenario timing",()=>{
    const second={...invoice,id:"Invoice:2",date:"2027-01-03",amount:45000};
    const d={...snap,moves:[second,invoice]};
    const next=analyzeDecision(d,book,undefined,{kind:"delay",days:35,nextOnly:true});
    assert.equal(windowFor(next,"30 days").incoming,45000);
    assert.equal(windowFor(next,"90 days").incoming,135000);
    const tied={...d,moves:[invoice,{...second,date:today}]};
    const both=analyzeDecision(tied,book,undefined,{kind:"delay",days:35,nextOnly:true});
    assert.equal(windowFor(both,"30 days").incoming,135000);
    assert.match(both.recommendation,/earliest date/);
    const chosen=analyzeDecision(tied,book,undefined,{kind:"delay",days:35,nextOnly:true,amount:45000});
    assert.equal(windowFor(chosen,"30 days").incoming,90000);
});

test("reserve recommendation considers historical overhead and withholds capacity on missing payroll or taxes",()=>{
    const history=["2026-11","2026-12"].map(month=>({month,lines:[{kind:"Payroll",name:"wages",amount:36500}]}));
    const r=analyzeDecision({...snap,actualMonths:history},book,undefined,{kind:"reserve"});
    assert.ok(r.calculations.some(s=>s.includes("Planning assumption")&&s.includes("$1,080.00")));
    for(const kind of ["Owner pay","Payroll tax"]){
        const incomplete=analyzeDecision({...snap,overhead:[{kind,amount:10000}]},book,undefined,{kind:"spend"});
        assert.equal(incomplete.targets.safeSpend,null);
    }
    const covered={...snap,overhead:[{kind:"Owner pay",amount:9000},{kind:"Payroll tax",amount:1000}]};
    const full=analyzeDecision(covered,book,undefined,{kind:"spend"});
    assert.ok(full.targets.safeSpend&&full.targets.safeSpend>0);
    const restricted=analyzeDecision({...covered,held:9_800_000},book,undefined,{kind:"distribute",amount:110000});
    assert.equal(restricted.targets.safeSpend,null);
});

test("priority actions identify the first reserve breach and the largest actual overhead increase",()=>{
    const before={...bill,id:"1",date:"2027-01-02"},later={...bill,id:"2",date:"2027-01-20"};
    const history=["2026-11","2026-12"].map((month,i)=>({month,lines:[
        {name:"Campaign",kind:"Advertising",amount:1000+i*2000},
        {name:"Licenses",kind:"Licenses",amount:2000+i*1000}
    ]}));
    const data={...snap,bank:130000,moves:[before,later],actualMonths:history};
    const advice=analyzeDecision(data,book,undefined,{kind:"priorities"});
    assert.match(advice.actions[0],/2027-01-02/);
    assert.ok(advice.actions.some(a=>a.includes("Advertising")&&a.includes("$20.00")));
});

const phased:Snapshot={...snap,bank:90000,operating:90000,burn:0,reserve:1200000,
    reserveBuild:{start:"2026-12-23",finish:"2027-12-23",protected:25000},
    moves:[{...invoice,id:"funds",kind:"Financing",amount:60000}]};

test("a phased goal uses each day's balance, with separate dates for the bank low and largest savings gap",()=>{
    const advice=analyzeDecision(phased,book,undefined,{kind:"reserve"});
    const initial=windowFor(advice,"30 days"), spring=windowFor(advice,"90 days"), year=windowFor(advice,"365 days");
    assert.equal(advice.targets.protectedNow,35000);
    assert.equal(advice.targets.reserve,1210000);
    assert.equal(initial.low,90000);
    assert.equal(initial.headroom,30000);
    assert.equal(initial.gap,0);
    assert.equal(initial.gapDate,"");
    assert.equal(spring.lowDate,today);
    assert.equal(spring.gapDate,"2027-03-15");
    assert.equal(spring.gapGoal,310000);
    assert.equal(spring.gap,160000);
    assert.equal(year.gapDate,"2027-12-15");
    assert.equal(year.gap,1060000);
    assert.equal(year.firstShort,undefined);
    assert.match(advice.recommendation,/Scheduled bills are covered.*2027-12-15/);
    assert.match(advice.actions[0],/2027-02-01/);
    for(const mode of ["Expected","Conservative","Optimistic"] as const){
        const f=plan(phased,book,mode);
        const full=windowFor(advice,"36 months",mode);
        assert.equal(full.gap,f.gap);
        assert.equal(full.close,f.cash);
        assert.equal(full.outgoing,0);
    }
});

test("a missed bill is identified separately even if the largest savings gap is months later",()=>{
    const data={...phased,moves:[{...bill,date:"2027-01-02",amount:-100000},{...phased.moves[0],date:"2027-01-02"}]};
    const advice=analyzeDecision(data,book,undefined,{kind:"priorities"});
    const full=windowFor(advice,"36 months");
    assert.equal(full.low,-10000);
    assert.equal(full.firstShort,"2027-01-02");
    assert.equal(full.gapDate,"2027-12-15");
    assert.equal(full.gap,1160000);
    assert.match(advice.actions[0],/2027-01-02.*pause new savings/);
    assert.match(advice.recommendation,/short by \$100.00 on 2027-01-02/);
});

test("a future goal cannot release funded savings, taxes or client funds for spending today",()=>{
    const data={...phased,burn:10000,held:20000,overhead:[{kind:"Owner pay",amount:9000},{kind:"Payroll tax",amount:1000}],
        moves:[{...phased.moves[0],amount:3000000}]};
    const base=analyzeDecision(data,book,undefined,{kind:"spend"});
    // Jan 1 now includes the first savings step. The conservative payment
    // is 2,020 cents before receipts, leaving 90,000 - 2,020 - 10,000 - 50,000.
    assert.equal(base.targets.safeSpend,27980);
    const higher=analyzeDecision(data,book,undefined,{kind:"reserve",amount:1800000});
    assert.equal(higher.targets.safeSpend,2980);
    const lower=analyzeDecision(data,book,undefined,{kind:"reserve",amount:1000});
    assert.equal(lower.targets.reserve,35000);
    assert.equal(lower.targets.safeSpend,null);
    const cost=analyzeDecision(data,book,undefined,{kind:"spend",amount:10000});
    assert.equal(cost.targets.safeSpend,17980);
    assert.equal(windowFor(higher,"24 months").close,windowFor(base,"24 months").close);
});
