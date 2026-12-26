import test from "node:test";
import assert from "node:assert/strict";
import {blank, defaults, plan, sum, type Entry, type Job, type Move, type Snapshot} from "../app/admin/finance/cash-forecast/model.ts";
import {progressSnapshot, type ProgressPlan} from "../app/admin/finance/cash-forecast/progress-plan.ts";
import {incomeFor} from "../app/admin/finance/cash-forecast/income.ts";

const start="2030-01-02",finish="2030-03-05";
const job:Job={id:5,registryKey:"example",name:"Example",status:"Active",brand:"Example",signed:true,
    contract:100000,approved:0,pending:0,collected:30000,open:0,unbilled:70000,budget:50000,
    actual:0,paid:0,committed:0,remaining:50000,net:50000,gross:50000,earned:0,held:0,start,finish,
    notes:[],incomePlan:{revenue:100000,cost:50000,office:0}};
const schedule:ProgressPlan={asOf:start,jobs:[{key:"example",mode:"fixed",invoice:"",contract:100000,
    received:30000,budget:50000,spent:0,held:0,holds:[],
    lines:[["03",24000,20000,0,[0],"91","2"]],
    draws:[["2030-02-01","Work",40000,40000,"base","Schedule!1",""],[finish,"Final",30000,30000,"base","Schedule!2",""]],
    costs:[["2030-01-15","Material",20000,"base","Cost!7"],["2030-02-15","Installation",30000,"base","Cost!8"]]}]};
const input:Snapshot={today:start,bank:60000,operating:60000,savings:0,undeposited:0,held:0,
    tax:0,reserve:0,cards:0,taxDue:0,burn:0,ar:0,ap:0,overdue:0,ytd:null,sync:"",connected:true,
    fresh:true,warnings:[],jobs:[job],moves:[],actuals:[],pipeline:[],accounts:[]};
const base=defaults();
base.base.changes=[{id:"stage:5:1",date:"2030-01-31",skip:false}];
const first:Entry={id:"first",job:5,label:"One",kind:"Client payment",amount:15000,date:"2030-01-06",repeat:"Once",end:"",included:false,estimated:true};
const second:Entry={...first,id:"second",label:"Two",kind:"Materials",amount:-10000,date:"2030-01-30"};
const split={...blank("Proposal","proposal"),changes:[
    {id:"stage:5:1",date:"2030-01-28",skip:false,amount:25000},
    {id:"work:5:Cost:7:0",date:"2030-01-20",skip:false,amount:-10000}
],entries:[first,second]};
function run(changes:Partial<Job>={},moves:Move[]=[],scenario=split){
    const costLines=[{division:"03",price:24000,budget:20000,actual:changes.actual??0,committed:0,complete:false,docId:"91",lineId:"2"}];
    return plan(progressSnapshot({...input,jobs:[{...job,costLines,...changes}],moves},schedule),base,"Expected",scenario);
}
const totals=(f:ReturnType<typeof plan>)=>[sum(f.events.filter(e=>e.amount>0)),-sum(f.events.filter(e=>e.amount<0))];

test("an exact split changes cash dates without inventing a missing draw or another operating expense",()=>{
    const before=JSON.stringify([input,split,base,schedule]);
    const f=run();
    assert.deepEqual(totals(f),[70000,50000]);
    assert.equal(f.incompleteReceipts,false);
    assert.deepEqual(f.errors,[]);
    assert.equal(f.events.find(m=>m.id==="first")?.progress?.gross,15000);
    assert.equal(f.events.find(m=>m.id==="second")?.splitOf,"work:5:Cost:7:0");
    const income=incomeFor(f,split,f.start,f.end,"Expected",base.rules);
    assert.equal(income.expenses,0);
    assert.equal(income.net,50000);
    assert.equal(JSON.stringify([input,split,base,schedule]),before);
});

test("QBO partial and full settlements replace saved splits even after the parent move disappears",()=>{
    for(const [paid,spent] of [[15000,10000],[1000,1000],[40000,20000]]) {
        const f=run({collected:job.collected+paid,unbilled:job.unbilled-paid,actual:spent,paid:spent});
        assert.deepEqual(totals(f),[70000-paid,50000-spent]);
        assert.equal(f.events.some(m=>m.id==="first"||m.id==="second"),false);
        assert.equal(f.errors.filter(e=>e.includes("split")).length,2);
        if(paid<40000)assert.equal(f.events.find(e=>e.id==="stage:5:1")?.date,"2030-01-31");
    }
});

test("open documents replace both halves and retain only balances still due",()=>{
    const invoice:Move={job:5,id:"invoice",label:"Invoice",source:"QuickBooks",kind:"Invoice",estimated:false,
        amount:12000,faceAmount:40000,date:"2030-01-18",milestoneName:"Work"};
    const bill:Move={...invoice,id:"bill",kind:"Bill",amount:-7000,faceAmount:-20000};
    const f=run({open:12000,collected:58000,unbilled:30000,paid:13000,actual:20000},[invoice,bill]);
    assert.deepEqual(totals(f),[42000,37000]);
    assert.equal(f.events.filter(m=>m.source==="QuickBooks").length,2);
    assert.equal(f.events.length,4);
});

test("only the matching split retires, unrelated new payments and expenses remain incremental",()=>{
    const extra={...first,id:"new-scope",amount:15001};
    const other={...second,id:"extra-materials",amount:-2500};
    const different={...first,id:"company",job:0,kind:"Other income"};
    const demo={...split,entries:[...split.entries,extra,other,different]};
    const f=run({collected:70000,unbilled:30000},[],demo);
    assert.deepEqual(totals(f),[60001,52500]);
    assert.equal(f.events.some(m=>m.id==="first"),false);
    assert.equal(f.events.find(m=>m.id==="second")?.amount,-10000);
    for(const m of [extra,other,different])assert.equal(f.events.find(e=>e.id===m.id)?.source,"What-if");
    assert.equal(incomeFor(f,demo,f.start,f.end,"Expected",base.rules).expenses,2500);
    const restored=run();
    assert.deepEqual(totals(restored),[70000,50000]);
    assert.equal(restored.events.filter(m=>m.splitOf).length,2);
});

test("ambiguous additions are kept and flagged for review before spending",()=>{
    const duplicate={...first,id:"new-scope"};
    const twoEntries=run({},[],{...split,entries:[...split.entries,duplicate]});
    const twoParents=run({},[],{...split,changes:[...split.changes,
        {id:"stage:5:2",date:finish,skip:false,amount:15000}]});
    for(const f of [twoEntries,twoParents]){
        assert.equal(f.events.find(m=>m.id===first.id)?.source,"What-if");
        assert.equal(f.errors.filter(e=>e.includes("split")).length,1);
        assert.equal(f.safe,0);
    }
    assert.equal(twoEntries.events.find(m=>m.id===duplicate.id)?.amount,15000);
});

test("a payment sent directly to trades by a lender is applied only once across both parts",()=>{
    const bank=structuredClone(schedule);
    bank.jobs[0].mode="bank";
    bank.jobs[0].budget=55000;
    bank.jobs[0].draws[0][2]=35000;
    bank.jobs[0].draws[0][4]="lender";
    const loanSplit=structuredClone(split);
    loanSplit.changes[0].amount=20000;
    const snapshot=progressSnapshot({...input,jobs:[{...job,budget:55000}]},bank);
    const f=plan(snapshot,base,"Expected",loanSplit);
    assert.deepEqual(totals(f),[65000,50000]);
    assert.equal(f.events.reduce((n,e)=>n+(e.progress?.direct??0),0),5000);
    assert.equal(f.conditionalReceipts,35000);
    assert.equal(f.incompleteReceipts,false);
    assert.deepEqual(f.errors,[]);
});
