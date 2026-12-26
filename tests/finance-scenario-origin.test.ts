import test from "node:test";
import assert from "node:assert/strict";
import {blank,defaults,plan,periodEnd,type Snapshot,type Book,type Entry} from "../app/admin/finance/cash-forecast/model.ts";
import {comparisonChanges,markNewScenarios,prepareOrigins,validOrigin,visibleScenarios} from "../app/admin/finance/cash-forecast/scenario-origin.ts";

const today="2032-02-29";
const d:Snapshot={today,sync:"2032-02-29T14:00:00.000Z",connected:true,fresh:true,warnings:[],bank:100000,operating:100000,
    savings:0,undeposited:0,held:0,tax:0,reserve:30000,cards:0,taxDue:0,burn:0,ar:0,ap:0,overdue:0,
    ytd:null,jobs:[],moves:[],pipeline:[],accounts:[{name:"Example",balance:100000}],actuals:[]};
const receipt:Entry={id:"one",job:0,label:"First",amount:60000,date:"2032-03-10",estimated:true,included:false,kind:"Other income",repeat:"Once",end:""};
const payment:Entry={...receipt,id:"two",label:"Second",kind:"Vehicle",amount:-120000};
function make(){
    const previous=defaults();
    previous.base.entries.push(receipt);
    const trial=blank("Proposal","trial");
    trial.entries.push(payment);
    const draft=markNewScenarios(previous,{...previous,cases:[trial]});
    return {draft,previous};
}
function saved(){
    const {draft,previous}=make();
    const result=prepareOrigins(d,previous,draft);
    assert.ok(result.ok);
    return result.book;
}
test("hide old lender timing previews without dropping stored edits or changing scheduled cash",()=>{
    const book=saved();
    const cases=[...book.cases,blank("ICCU +30","shift"),blank("ICCU 60 days late","slow"),
        blank("Idaho Central Credit Union 90-day delay","later"),blank("ICCU draw 1","draw"),
        blank("Client pays 30 days late","client"),blank("ICCU credit +3000","credit")];
    const changed={...cases[1],changes:[{id:"verified",skip:false,date:"2032-04-12"}]};
    assert.deepEqual(visibleScenarios([changed]),[changed]);
    const full={...book,cases};
    const before=JSON.stringify(full);
    assert.deepEqual(visibleScenarios(cases).map(s=>s.id),["trial","draw","client","credit"]);
    assert.equal(visibleScenarios(cases)[0],cases[0]);
    assert.equal(JSON.stringify(full),before);
    assert.equal(plan(d,full,"Expected").cash,plan(d,book,"Expected").cash);
});
test("save the original pair on identical dates including leap day and intraday cash lows",()=>{
    const {draft,previous}=make(),input=JSON.stringify(draft);
    const result=prepareOrigins(d,previous,draft);
    assert.ok(result.ok);
    assert.equal(JSON.stringify(draft),input);
    const item=result.book.cases[0],pair=item.origin!;
    assert.equal("keepOrigin" in item,false);
    assert.equal(pair.start,today);
    assert.equal(pair.end,periodEnd(today));
    assert.equal(pair.when,"First save");
    assert.equal(pair.opening,100000);
    assert.equal(pair.operating.closing,160000);
    assert.equal(pair.alternative.closing,40000);
    assert.equal(pair.alternative.low,-20000);
    assert.equal(pair.alternative.zero,receipt.date);
    assert.ok(validOrigin(pair));
    assert.ok(validOrigin({...pair,end:"2034-02-27"})); // prior 24-month calculation
    assert.ok(!validOrigin({...pair,end:"2034-02-26"}));
    assert.equal(plan(d,result.book,"Expected",item).cash,40000);
    assert.equal(plan(d,result.book,"Expected").cash,160000);
    assert.ok(JSON.stringify(pair).length<1200);
    assert.doesNotMatch(JSON.stringify(pair),/Vehicle|Other income|Example/);
});
test("edited operating and scenario schedules remain live without replacing the original",()=>{
    const b=saved(),before=JSON.stringify(b.cases[0].origin);
    const edited:Book={...b,base:{...b.base,entries:[{...receipt,date:"2032-03-21"}]},cases:[{...b.cases[0],entries:[{...payment,amount:-80000}]}]};
    const result=prepareOrigins(d,b,edited);
    assert.ok(result.ok);
    const origin=result.book.cases[0].origin!,operating=plan(d,edited,"Expected"),scenario=plan(d,edited,"Expected",edited.cases[0]);
    assert.equal(JSON.stringify(origin),before);
    const notes=comparisonChanges(origin,operating,scenario,d.sync,false).join(" ");
    assert.match(notes,/operating plan has different payment dates/);
    assert.match(notes,/scenario has different payment dates/);
    assert.equal(operating.cash,origin.operating.closing);
    assert.equal(scenario.cash,80000);
    assert.equal(origin.alternative.closing,40000);
});
test("avoid misleading direct comparisons across dates, refreshed books or temporary overlays",()=>{
    const b=saved(),origin=b.cases[0].origin!,base=plan(d,b,"Expected"),alt=plan(d,b,"Expected",b.cases[0]);
    assert.deepEqual(comparisonChanges(origin,base,alt,d.sync,false),[]);
    assert.match(comparisonChanges(origin,base,alt,"fresh",false).join(" "),/sync changed/);
    assert.match(comparisonChanges(origin,base,alt,d.sync,true).join(" "),/temporary settings/);
    const shifted=plan({...d,today:"2032-03-01"},b,"Expected");
    const notes=comparisonChanges(origin,shifted,alt,d.sync,false);
    assert.equal(notes.length,1);assert.match(notes[0],/dates moved/);
});
test("legacy plans have no invented history and copies get a separate first reference",()=>{
    const {previous}=make(),legacy={...previous,cases:[blank("Legacy","old")]};
    const none=prepareOrigins(d,previous,legacy);
    assert.ok(none.ok);assert.equal(none.book.cases[0].origin,undefined);
    const selected=prepareOrigins(d,legacy,{...legacy,cases:[{...legacy.cases[0],keepOrigin:true}]});
    assert.ok(selected.ok);assert.equal(selected.book.cases[0].origin?.when,"Later comparison");
    const old=selected.book,copy=markNewScenarios(old,{...old,cases:[...old.cases,{...old.cases[0],id:"copy"}]});
    assert.equal(copy.cases[1].origin,undefined);
    const result=prepareOrigins(d,old,copy);
    assert.ok(result.ok);assert.equal(result.book.cases[1].origin?.when,"First save");
    assert.equal(result.book.cases[0].origin?.when,"Later comparison");
});
test("opt out, block stale captures, flag conditional estimates and enforce storage limits",()=>{
    const {previous,draft}=make();
    const opted=prepareOrigins({...d,fresh:false},previous,{...draft,cases:[{...draft.cases[0],keepOrigin:undefined}]});
    assert.ok(opted.ok);assert.equal("keepOrigin" in opted.book.cases[0],false);
    assert.equal(prepareOrigins({...d,fresh:false},previous,draft).ok,false);
    assert.equal(prepareOrigins({...d,connected:false},previous,draft).ok,false);
    assert.equal(prepareOrigins({...d,sync:"not a date"},previous,draft).ok,false);
    const warnings=prepareOrigins({...d,warnings:["Example"]},previous,draft);
    assert.ok(warnings.ok);assert.equal(warnings.book.cases[0].origin?.provisional,true);
    const large={...draft,base:{...draft.base,name:"x".repeat(350000)}};
    assert.equal(prepareOrigins(d,previous,large).ok,false);
});
test("inconsistent saved amounts and impossible dates fail validation",()=>{
    const o=saved().cases[0].origin!;
    assert.equal(validOrigin({...o,opening:o.opening+1}),false);
    assert.equal(validOrigin({...o,start:"invalid"}),false);
    assert.equal(validOrigin({...o,alternative:{...o.alternative,lowDate:"2030-01-01"}}),false);
    assert.equal(validOrigin({...o,alternative:{...o.alternative,zero:""}}),false);
    assert.equal(validOrigin({...o,operating:{...o.operating,incoming:NaN}}),false);
});
