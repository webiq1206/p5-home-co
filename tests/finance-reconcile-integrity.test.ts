import {test} from "node:test";
import assert from "node:assert/strict";
import {defaults,plan,sum,type Snapshot,type Move,type Entry} from "../app/admin/finance/cash-forecast/model.ts";
import {missingReports,reportChecks} from "../app/admin/finance/cash-forecast/sync-coverage.ts";

const today="2031-01-31";
const snap:Snapshot={today,sync:"",connected:true,fresh:true,warnings:[],bank:9000000,operating:9000000,
    savings:0,undeposited:0,held:0,tax:0,reserve:0,cards:0,taxDue:0,burn:0,ar:0,ap:0,overdue:0,ytd:null,
    jobs:[],actuals:[],pipeline:[],accounts:[],moves:[]};
const invoice:Entry={id:"sample",date:"2031-02-15",job:0,label:"Vendor Bill #A15",kind:"Materials",
    amount:-100000,estimated:true,included:false,repeat:"Once",end:""};
const posted:Move={id:"BillPayment:1",job:0,label:"Vendor",party:"Vendor",date:"2031-01-30",kind:"BillPayment",
    amount:-30000,estimated:false,source:"QuickBooks",document:"A15",documentKey:"Bill:42",faceAmount:-100000,documentBalance:0};
const final={...posted,id:"BillPayment:2",date:today,amount:-70000};
const book=()=>({...defaults(),base:{...defaults().base,entries:[invoice]}});
test("split checks with the same linked bill retire the plan in cents, once, despite drift",()=>{
    const result=plan({...snap,actuals:[final,posted,posted]},book(),"Expected");
    assert.deepEqual(result.matches.map(m=>[m.actual.id,m.remaining]),[[posted.id,-70000],[final.id,0]]);
    assert.equal(result.cash,snap.bank);
    assert.equal(result.events.length,0);
    const partial=plan({...snap,actuals:[{...posted,documentBalance:-70000}]},book(),"Expected");
    assert.equal(sum(partial.events),-70000);
    assert.equal(partial.matches.length,1);
});
test("reject conflicting records, repeated document numbers, credits, and shared references",()=>{
    for(const actuals of [[posted,{...posted,amount:-20000}],[posted,{...final,documentKey:"Bill:55"}],
        [posted,{...final,kind:"Purchase credit"}],[posted,{...final,amount:-80000}],
        [posted,{...final,documentBalance:-1}],[{...posted,documentKey:undefined}]]){
        const result=plan({...snap,actuals},book(),"Expected");
        assert.equal(result.matches.length,0);
        assert.equal(sum(result.events),invoice.amount);
    }
    const two=book();
    two.base.entries.push({...invoice,id:"other",date:"2031-02-18"});
    const ambiguous=plan({...snap,actuals:[posted,final]},two,"Expected");
    assert.equal(ambiguous.matches.length,0);
    assert.equal(ambiguous.safe,0);
});
test("an early or late display date must not revive a posted bill",()=>{
    const b=book();
    b.base.changes=[{id:invoice.id,date:"2031-03-05",skip:false}];
    const bill={...posted,date:"2031-03-01",kind:"Bill",id:"Bill:42",amount:-70000};
    const f=plan({...snap,moves:[bill],actuals:[{...posted,documentBalance:-70000}]},b,"Expected");
    assert.deepEqual(f.events.map(m=>[m.id,m.amount]),[[bill.id,-70000]]);
    assert.equal(f.matches.length,0);
});
test("a rescheduled client invoice consumes only payments linked to that job",()=>{
    const b=book();
    b.base.entries=[{...invoice,job:1,label:"Invoice #88",amount:100000,kind:"Client payment"}];
    b.base.changes=[{id:invoice.id,date:"2031-03-03",amount:100000,skip:false}];
    const receive:Move={...posted,id:"Payment:1",job:1,kind:"Payment",party:"Client",label:"Client",
        amount:25000,document:"88",documentKey:"Invoice:6",faceAmount:100000,documentBalance:60000};
    const second={...receive,id:"Payment:2",amount:15000};
    const jobs=[{id:1,name:"Sample",brand:"",status:"Active",signed:true,contract:100000,approved:0,pending:0,
        collected:40000,open:0,unbilled:60000,budget:100,actual:0,paid:0,committed:0,remaining:0,net:null,gross:1000,
        earned:0,held:0,start:today,finish:"2031-04-01",notes:[]}];
    const r=plan({...snap,jobs,actuals:[receive,second,{...second,id:"Payment:3",job:2}]},b,"Expected");
    assert.equal(r.matches.length,2);
    assert.deepEqual(r.events.map(m=>[m.date,m.amount]),[["2031-03-03",60000]]);
    const stale=plan({...snap,jobs,actuals:[receive,second],fresh:false},b,"Expected");
    assert.equal(stale.matches.length,0);
    assert.equal(stale.safe,0);
});
test("early checking draws are applied once across month boundaries and respect a changed gross payday",()=>{
    const b=defaults();
    b.budget={start:"2031-01-01",annual:2400000,payday:"2031-01-15",payFrequency:"Semimonthly",monthly:[],advertising:"2031-01-01"};
    const actual={id:"first",amount:50000,date:today};
    const checks=(rows:Snapshot["ownerPayPosted"])=>plan({...snap,ownerPayPosted:rows},b,"Expected").events
        .filter(m=>m.kind==="Owner pay").slice(0,2).map(m=>[m.date,m.amount]);
    assert.deepEqual(checks([actual,actual]),[["2031-02-01",-50000],["2031-02-15",-100000]]);
    assert.deepEqual(checks([actual,{...actual,id:"second"}]),[["2031-02-15",-100000],["2031-03-01",-100000]]);
    assert.deepEqual(checks([{...actual,amount:5000}])[0],["2031-02-01",-100000]);
    assert.deepEqual(checks([{...actual,date:"2031-01-25"}])[0],["2031-02-01",-100000]);
    b.base.changes=[{id:"payday:2031-02-01",date:"",amount:-80000,skip:false}];
    assert.deepEqual(checks([{...actual,amount:40000}])[0],["2031-02-01",-40000]);
});
test("a newer transaction pull cannot mark previously cached reports current",()=>{
    const start="2031-01-31T10:00:00Z",older="2031-01-31T09:30:00Z",now=Date.parse(start)+60000;
    assert.equal(missingReports({Report:1,BalanceSheet:1,RecurringReport:1}).length,0);
    assert.equal(missingReports({Report:0,BalanceSheet:1,RecurringReport:1,TimeUnavailable:1}).length,2);
    assert.deepEqual(reportChecks(start,now,{balance:start,history:start,recurring:start}),[]);
    const gaps=reportChecks(start,now,{balance:start,history:older,recurring:start,recurringFailed:true});
    assert.equal(gaps.length,2);
    for(const flags of [{connected:false},{fresh:false},{integrityChecks:gaps},{warnings:["Review budget"]}]){
        assert.equal(plan({...snap,...flags},defaults(),"Expected").safe,0);
    }
});
