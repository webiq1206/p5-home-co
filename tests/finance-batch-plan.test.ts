import test from "node:test";
import assert from "node:assert/strict";
import {adoptable, emptyBatch, parseAmount, seriesOf, pasteBatch, previewBatch, type Batch, type BatchRow} from "../app/admin/finance/cash-forecast/batch-plan.ts";
import {blank, defaults, plan, type Job, type Move, type Snapshot} from "../app/admin/finance/cash-forecast/model.ts";
const today="2030-01-02";
const data:Snapshot={today,bank:100000,operating:100000,savings:0,undeposited:0,held:0,
    tax:0,reserve:20000,cards:0,taxDue:0,burn:0,ar:0,ap:0,overdue:0,ytd:null,sync:"",connected:true,
    fresh:true,warnings:[],jobs:[],moves:[],actuals:[],pipeline:[],accounts:[]};
const row:BatchRow={id:"truck",date:"2030-01-31",dollars:"123.45",job:0,kind:"Vehicle",label:"Truck",repeat:"Monthly",end:"2030-03-31"};
const draft:Batch={...emptyBatch(),id:"trial",name:"Trial",rows:[row]};
const invoice:Move={id:"inv",date:"2030-01-20",label:"Invoice",job:0,source:"QuickBooks",estimated:false,kind:"Client payment",amount:45000};

test("parse pasted dollars to integer cents and reject bad lines atomically",()=>{
    assert.equal(parseAmount("$1,232.05"),123205);
    for(const v of ["9.001","1e5","1,20.20","", "0","$-1"])assert.throws(()=>parseAmount(v));
    const rows=pasteBatch("2030-01-03\tCustomer\t+25.02\n2030-01-04\tCost\t-12.28",()=>"item");
    assert.deepEqual(rows.map(r=>[r.kind,r.dollars]),[["Other income","25.02"],["Other expense","12.28"]]);
    assert.throws(()=>pasteBatch("2030-01-03\tCustomer\t25\nbad",()=>"x"));
});

test("combined multi-add and phase costs keep P5 compensation inside payroll",()=>{
    const book=defaults(),saved=JSON.stringify(book);
    const p=previewBatch(data,book,undefined,{...draft,rows:[row,{...row,id:"cash",kind:"Other income",label:"Cash",dollars:"500",repeat:"Once"}],
        jobs:[{id:"phase",name:"Work",start:today,finish:"2030-01-15",collect:"2030-01-23",revenue:"2500",cost:"2000",office:"250"}],overrun:"10"});
    assert.equal(saved,JSON.stringify(book));
    assert.deepEqual(p.after.events.filter(m=>m.label==="Truck").map(m=>m.date),["2030-01-31","2030-02-28","2030-03-31"]);
    assert.equal(p.after.cash,100000-3*12345+50000+250000-192500);
    assert.equal(p.base.cash,100000);
    assert.equal(plan(data,p.next,"Expected").cash,100000);
});

test("adopt only selected edits and remove the simulation copy so it counts once",()=>{
    const d={...data,moves:[invoice]};
    const trial=previewBatch(d,defaults(),undefined,{...draft,edits:[{id:"inv",date:"2030-02-19"}],rows:[row,{...row,id:"other",label:"Other",dollars:"10"}]});
    const before=JSON.stringify(trial.next);
    const keep=previewBatch(d,trial.next,trial.next.cases[0],{...emptyBatch(),target:"adopt",adopt:["entry:truck","edit:inv"]});
    assert.equal(keep.id,"base");
    assert.equal(keep.after.cash,145000-3*12345);
    assert.equal(keep.after.events.find(m=>m.id==="inv")?.date,"2030-02-19");
    assert.deepEqual(keep.next.cases[0].entries.map(e=>e.id),["other"]);
    assert.deepEqual(keep.next.cases[0].changes,[]);
    assert.equal(plan(d,keep.next,"Expected",keep.next.cases[0]).cash,trial.after.cash);
    assert.equal(JSON.stringify(trial.next),before);
    assert.equal(d.moves[0].date,"2030-01-20");
    assert.throws(()=>previewBatch(d,keep.next,keep.next.cases[0],{...emptyBatch(),target:"adopt",adopt:["entry:truck"]}));
});

test("protected amounts, actuals, invalid dates and duplicates reject the whole draft",()=>{
    const d={...data,moves:[invoice],actuals:[{...invoice,id:"posted",date:"2029-12-15"}]};
    const run=(patch:Partial<Batch>)=>previewBatch(d,defaults(),undefined,{...draft,...patch});
    for(const id of ["inv","posted"])assert.throws(()=>run({edits:[{id,date:"2030-01-23",dollars:"1"}]}));
    for(const date of ["2029-01-04","2030-02-30","2033-01-01",""])assert.throws(()=>run({rows:[{...row,date}]}));
    assert.throws(()=>run({rows:[row,{...row,id:"copy",date:"2030-02-28",repeat:"Once"}]}),/duplicate/);
    assert.throws(()=>run({jobs:[{id:"f",start:today,finish:today,collect:today,name:"Test",revenue:"1",cost:"1",office:"2"}]}));
});

test("a date-only update keeps the prior cost override and preserves untouched dates",()=>{
    const book=defaults(),expense={...invoice,id:"estimate",source:"Allowance",kind:"Materials",amount:-900,estimated:true};
    book.base.changes=[{id:"estimate",date:today,skip:false,amount:-700}];
    const p=previewBatch({...data,moves:[expense,invoice]},book,undefined,{...draft,rows:[],edits:[{id:"estimate",date:"2030-02-02"}]});
    assert.equal(p.after.events.find(m=>m.id==="estimate")?.amount,-700);
    assert.equal(p.after.events.find(m=>m.id==="inv")?.date,invoice.date);
    assert.equal(p.after.cash,p.before.cash);
});

test("splitting a contracted draw preserves exact cents and both parts stay out of adoption",()=>{
    const job:Job={id:9,name:"Test",status:"Active",brand:"Test",signed:true,contract:45000,approved:0,pending:0,collected:0,open:0,
        unbilled:45000,budget:0,actual:0,paid:0,committed:0,remaining:0,net:45000,gross:45000,earned:0,held:0,start:today,
        finish:"2030-02-20",notes:[],progressOriginals:[{id:"inv",amount:45000}]};
    const progress={...invoice,job:9,source:"Progress plan",estimated:true,progress:{phase:"base" as const,gross:45000,direct:0,credit:0,condition:"Work",ref:"Example"}};
    const d={...data,jobs:[job],moves:[progress]};
    const split={id:"inv",date:"2030-01-10",split:{id:"tail",date:"2030-02-14",dollars:"201.11"}};
    const p=previewBatch(d,defaults(),undefined,{...draft,rows:[],edits:[split]});
    assert.equal(p.after.cash,145000);
    assert.equal(p.after.events.find(e=>e.id==="tail")?.amount,24889);
    assert.deepEqual(adoptable(p.next.cases[0],p.after,p.base),[]);
    assert.throws(()=>previewBatch(d,defaults(),undefined,{...draft,target:"current",rows:[],edits:[split]}));
    assert.throws(()=>previewBatch(d,defaults(),undefined,{...draft,rows:[],edits:[{id:"inv",date:today,dollars:"1"}]}));
    assert.throws(()=>previewBatch(d,defaults(),blank("Old","old"),draft));
});
test("pick one series forward and recategorize only untouched draft entries",()=>{
    const b=previewBatch(data,defaults(),undefined,{...draft,target:"current"});
    const repeat=b.after.events.filter(m=>m.label==="Truck");
    assert.equal(seriesOf(repeat[1],repeat,true).length,2);
    assert.equal(seriesOf(repeat[1],repeat,false).length,3);
    const changed=previewBatch(data,b.next,undefined,{...emptyBatch(),target:"current",edits:[{id:repeat[1].id,date:repeat[1].date,category:"Equipment"}]});
    assert.equal(changed.after.events.filter(m=>m.kind==="Equipment").length,3);
    assert.equal(changed.after.cash,b.after.cash);
    assert.throws(()=>previewBatch({...data,moves:[invoice]},b.next,undefined,{...emptyBatch(),target:"current",edits:[{id:"inv",date:today,category:"Financing"}]}));
});
