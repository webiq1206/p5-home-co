import {test} from "node:test";
import assert from "node:assert/strict";
import type {ChangeOrderView,BudgetLineView,CostRow} from "../app/lib/finance/dashboard.ts";
import {refreshedJob} from "../app/lib/finance/project-refresh.ts";
import {projectBooks,type SalesDoc,type NativeBudget} from "../app/lib/finance/project-books.ts";

const head={status:"Active",contract:110,contractType:"Fixed Price"};
const link={connected:true,customer:"1",realm:"1",project:"400",parent:"2",budget:"",currentSync:true,uniqueLeaf:true};
function quote(price:number,cost:number|null=70,id="1",status="Accepted",project="400"):SalesDoc{
  return {txn_type:"Estimate",qbo_id:id,total:String(price),doc_number:id,balance:null,
    raw:{TxnStatus:status,ProjectRef:{value:project},Line:[{Id:"1",Description:"Scope of work",Amount:price,CostAmount:cost}]}};
}
const change:ChangeOrderView={id:1,number:"B",title:"Revised scope",price:20,cost:10,status:"approved",decidedOn:null,note:null,qboEstimateId:"2"};
const run=(docs:SalesDoc[],changes:ChangeOrderView[]=[],native:NativeBudget|null=null,overrides={})=>
  refreshedJob(head,changes,{...link,...overrides},false,docs,projectBooks(docs,[],[],native));
const locked:NativeBudget={project:"400",id:"88",state:"LOCKED",updated:new Date().toISOString(),
  items:[{key:"budget:1",item:"",account:"2",label:"Supplies",cost:7400,price:null}]};

test("fixed price, internal cost and linked changes refresh independently, once each",()=>{
  for(const price of [93.43,122.27]){
    const v=run([quote(price,65.04),quote(38,14,"2"),quote(404,330,"3","Pending")],[change]);
    assert.equal(v.contract,price);
    assert.equal(v.changes[0].price,38);
    assert.equal(v.cost?.budget,79.04);
    assert.equal(change.price,20);
  }
  const v=run([quote(110,92),quote(23,18,"2","Pending")],[{...change,status:"pending"}]);
  assert.equal(v.contract,110);assert.equal(v.changes[0].price,23);assert.equal(v.cost?.budget,92);
  assert.equal(run([quote(115,null)]).contract,115);
  assert.equal(run([quote(115,null)]).cost,null);
});
test("a locked budget replaces stale local amounts, while private projection overrides survive",()=>{
  const local=[{title:"Scope of work",id:1,price:110,budget:84,projectedEntry:79}] as BudgetLineView[];
  const docs=[quote(120)];
  const b=projectBooks(docs,[],local,{...locked,items:[{...locked.items[0],label:"Scope of work"}]},false,{},true);
  const result=refreshedJob(head,[],link,false,docs,b);
  assert.equal(b.lines[0].cost,7400);
  assert.equal(result.cost?.budget,74);assert.equal(result.cost?.projected,79);
  assert.equal(local[0].budget,84);
  assert.equal(run(docs,[],locked,{budget:"77"}).cost,null);
  assert.equal(run(docs,[],locked,{budgetFailures:1}).cost,null);
  assert.equal(run(docs,[],{...locked,archived:true}).cost,null);
  assert.equal(run(docs,[],{...locked,updated:"2020-01-01"}).cost,null);
  assert.equal(run(docs,[],null,{budget:"88"}).cost,null);
  assert.equal(run(docs,[],{...locked,state:"DRAFT"}).cost?.budget,70);
});
test("wrong links, ambiguous accepted estimates, expired imports, unverified changes and caps require review",()=>{
  const base=quote(115);
  const manual={...change,qboEstimateId:null};
  for(const r of [run([base],[],null,{currentSync:false}),run([base],[],null,{uniqueLeaf:false}),
    run([quote(111,70,"1","Accepted","404")]),run([base,quote(23,16,"2")]),run([base,base]),
    run([base],[change]),run([base],[manual]),run([base,quote(120,38,"2","Pending")],[change])]){
      assert.equal(r.contract,110);assert.equal(r.cost,null);assert.ok(r.review.length);
  }
  assert.equal(run([quote(145,120,"1","Pending")]).contract,110);
  assert.equal(run([{...base,raw:{...base.raw,PrivateNote:"Cost-plus, spending cap"}}]).contract,110);
  assert.equal(run([{...base,raw:{...base.raw,TotalCostAmount:24}}]).cost,null);
});

test("unmatched expenses are additional and an unmatched projection is never silently removed",()=>{
  const local=[{title:"Scope of work",id:1,price:110,budget:70,projectedEntry:null}] as BudgetLineView[];
  const docs=[quote(110)];
  const expense={key:"paid",paid:10,unpaid:0,committed:0,match:{lineId:null},description:"Other"} as CostRow;
  const source=projectBooks(docs,[expense],local,null,false,{},true);
  assert.equal(source.projected,8000);
  assert.equal(source.budget,7000);
  for(const rows of [[{...local[0],title:"Old title",projectedEntry:99}],
    [{...local[0],title:"Old title",progress:"complete" as const}],
    [...local,{...local[0],id:2,projectedEntry:99}]]){
    const b=projectBooks(docs,[],rows,null,false,{},true);
    const r=refreshedJob(head,[],link,false,docs,b);
    assert.equal(r.cost?.budget,70);
    assert.equal(r.cost?.projected,null);
    assert.ok(r.review.some(s=>s.includes("adjustments")));
  }
});
