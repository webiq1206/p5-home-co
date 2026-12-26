import test from "node:test";
import assert from "node:assert/strict";
import {reconcileMoves,subcontractBalance} from "../app/admin/finance/cash-forecast/matching.ts";
import {orderBalances} from "../app/lib/finance/qbo/lines.ts";
import type {Move, Snapshot} from "../app/admin/finance/cash-forecast/model.ts";

const today="2031-01-02";
const data:Snapshot={today,sync:"",connected:true,fresh:true,warnings:[],bank:50000,operating:50000,
  savings:0,undeposited:0,held:0,tax:0,reserve:0,cards:0,taxDue:0,burn:0,ar:0,ap:0,overdue:0,ytd:null,
  jobs:[],moves:[],pipeline:[],accounts:[],actuals:[]};
const vendor:Move={id:"order",job:1,label:"Vendor",party:"Vendor",amount:-30000,kind:"Materials",
  date:today,source:"Operating plan",estimated:true};
const bill:Move={...vendor,id:"Bill:13",kind:"Bill",estimated:false,source:"QuickBooks"};
const paid:Move={...bill,id:"BillPayment:19",kind:"BillPayment"};

test("same job, party, date and amount are insufficient to clear an unrelated job cost",()=>{
  for(const party of ["Vendor",""]){
    const same={...vendor,label:party||"Due",party};
    const due={...bill,label:party||"Bill",party};
    const f=reconcileMoves([same,due],{...data,actuals:[paid]},new Map());
    assert.deepEqual(f.scheduled.map(m=>m.id).sort(),[bill.id,vendor.id]);
    assert.equal(f.duplicates.length,0);
    assert.equal(f.matches.length,0);
    assert.ok(f.conflicts.length);
  }
});
test("one project invoice number used by two bills cannot retire a plan",()=>{
  const ref={...vendor,document:"ABC"};
  const due={...bill,document:"ABC"};
  const same={...due,id:"Bill:22"};
  const result=reconcileMoves([ref,due,same],data,new Map());
  assert.equal(result.scheduled.length,3);
  assert.ok(result.conflicts.length);
});
test("an inconsistent original amount, void or credit restores the payment for review",()=>{
  const ref={...vendor,document:"B6"};
  const check={...paid,document:"B6",documentKey:"Bill:13",faceAmount:-30000,documentBalance:0};
  const run=(actuals:Move[])=>reconcileMoves([ref],{...data,actuals},new Map());
  assert.equal(run([check,check]).scheduled.length,0);
  for(const rows of [[{...check,faceAmount:-31000}],[check,{...check,kind:"Voided",amount:0}],
    [check,{...check,id:"return",kind:"VendorCredit",amount:30000}]]){
    const f=run(rows);
    assert.deepEqual(f.scheduled,[ref]);
    assert.ok(f.conflicts.length);
  }
  assert.deepEqual(run([]).scheduled,[ref]);
});
test("a partial bill reduces only the linked order line and a void or deletion restores it",()=>{
  const po={txn_type:"PurchaseOrder",qbo_id:"20",raw:{POStatus:"Open",Line:[
    {Id:"3",Amount:900,LinkedTxn:[{TxnType:"Bill",TxnId:"8"}]},
    {Id:"4",Amount:900}]}};
  const bill={txn_type:"Bill",qbo_id:"8",raw:{Line:[{Amount:300.01,LinkedTxn:[
    {TxnType:"PurchaseOrder",TxnId:"20",TxnLineId:"3"}]}]}};
  const last={...bill,qbo_id:"9",raw:{Line:[{...bill.raw.Line[0],Amount:599.99}]}};
  assert.deepEqual([...orderBalances([bill,bill,po]).values()],[{amount:599.99,review:false},{amount:900,review:false}]);
  assert.deepEqual(orderBalances([po,bill,last]).get("20:1"),{amount:0,review:false});
  const voided={...bill,raw:{...bill.raw,TxnStatus:"Voided"}};
  const refund={...bill,txn_type:"Purchase",raw:{...bill.raw,Credit:true}};
  for(const docs of [[po],[po,voided],[po,refund]])assert.deepEqual(orderBalances(docs).get("20:1"),{amount:900,review:true});
  assert.equal(orderBalances([bill,{...po,raw:{...po.raw,POStatus:"Closed"}}]).size,0);
});

test("only named subcontract lines reduce the commitment, with credits reversing that reduction",()=>{
  const item={key:"Bill:12:1",txnType:"Bill",vendorId:"v",description:"Subcontract #W2 · progress",paid:170,unpaid:30};
  const unrelated={...item,key:"Bill:12:2",description:"Subcontract #W21"};
  const credit={...item,key:"VendorCredit:18:1",txnType:"VendorCredit",paid:-50,unpaid:0};
  const other={...item,key:"Purchase:3:1",description:"Tools"};
  assert.deepEqual(subcontractBalance(30000,"v","W2",[item,item,credit,unrelated]),{remaining:15000,review:false});
  assert.deepEqual(subcontractBalance(30000,"v","W2",[other]),{remaining:30000,review:true});
  assert.deepEqual(subcontractBalance(30000,null,"W2",[item]),{remaining:30000,review:true});
  assert.deepEqual(subcontractBalance(30000,"v","W2",[item,{...item,paid:200}]),{remaining:30000,review:true});
});
