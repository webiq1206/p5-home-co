import {test} from "node:test";
import assert from "node:assert/strict";
import {projectBooks,type SalesDoc} from "../app/lib/finance/project-books.ts";

function pending(raw:SalesDoc["raw"]={}):SalesDoc{
  return {txn_type:"Estimate",qbo_id:"27",doc_number:"Q2",total:"120",balance:null,
    raw:{TxnStatus:"Pending",ProjectRef:{value:"309"},Line:[{Id:"1",Amount:120}],...raw}};
}

test("a pending lump sum refreshes separately from the signed work and receipts",()=>{
  const signed={...pending({TxnStatus:"Accepted",Line:[{Amount:20,CostAmount:14}]}),qbo_id:"26",doc_number:"Q1",total:"20"};
  for(const TotalCostAmount of ["84.98","95.01"]){
    const quote=pending({TotalCostAmount});
    const b=projectBooks([signed,quote],[],[]);
    const [q]=b.quotes;
    assert.deepEqual([q.id,q.doc,q.project,q.total,q.budgetConflict],["27","Q2","309",12000,false]);
    assert.equal(q.budget,Math.round(Number(TotalCostAmount)*100));
    assert.equal(q.lines[0].cost,null);
    assert.deepEqual([b.price,b.budget,b.projected,b.received,b.outstanding],[2000,1400,1400,0,0]);
  }
  const accepted=projectBooks([pending({TxnStatus:"Accepted",Line:[{Amount:120,CostAmount:95}]})],[],[]);
  assert.deepEqual([accepted.quotes.length,accepted.price,accepted.budget],[0,12000,9500]);
});

test("complete grouped lines supply one budget, even when the total is repeated",()=>{
  const Line=[{DetailType:"GroupLineDetail",GroupLineDetail:{Line:[
    {Id:"1",Amount:80,SalesItemLineDetail:{Qty:3,UnitCostPrice:"20.001"}},
    {Id:"2",Amount:40,SalesItemLineDetail:{CostAmount:"26.45"}}
  ]}},{DetailType:"SubTotalLineDetail",Amount:120}];
  for(const TotalCostAmount of [undefined,86.45]){
    const [q]=projectBooks([pending({Line,TotalCostAmount})],[],[]).quotes;
    assert.equal(q.budget,8645);
    assert.equal(q.budgetConflict,false);
  }
});

test("missing costs stay unknown, conflicts cannot be mistaken for missing amounts",()=>{
  for(const d of [pending(),pending({TotalCostAmount:0,Line:[{Amount:120,CostAmount:0}]})]){
    const [q]=projectBooks([d],[],[]).quotes;
    assert.equal(q.budget,null);
    assert.equal(q.budgetConflict,false);
  }
  const quote=pending({TotalCostAmount:90});
  for(const docs of [
    [quote,quote],[quote,pending({TxnStatus:"Accepted"})],[quote,pending({TotalCostAmount:80})],
    [pending({TotalCostAmount:"bad"})],[pending({TotalCostAmount:-1})],[pending({TotalCostAmount:"10.003"})],
    [pending({TotalCostAmount:90,CurrencyRef:{value:"EUR"}})],
    [pending({TotalCostAmount:90,Line:[{Amount:120,CostAmount:80}]})],
    [pending({Line:[{Id:"1",Amount:60,CostAmount:40},{Id:"1",Amount:60,CostAmount:40}]})],
    [pending({Line:[{Amount:60,CostAmount:40},{Amount:60}]})],
    [pending({Line:[{Amount:120,CostAmount:80.01,SalesItemLineDetail:{Qty:2,UnitCostPrice:40}}]})],
    [pending({Line:[{Amount:120,CostAmount:80,SalesItemLineDetail:{Qty:2,UnitCostPrice:30}}]})],
    [pending({Line:[{Amount:120,CostAmount:80,SalesItemLineDetail:{CostAmount:"oops"}}]})],
    [pending({Line:[{Amount:120,CostAmount:80,SalesItemLineDetail:{CostAmount:90}}]})]
  ]){
    const [q]=projectBooks(docs,[],[]).quotes;
    assert.equal(q.budget,null);
    assert.equal(q.budgetConflict,true);
  }
});
