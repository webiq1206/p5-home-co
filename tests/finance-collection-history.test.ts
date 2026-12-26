import {test} from "node:test";
import assert from "node:assert/strict";
import {collectionHistory} from "../app/admin/finance/cash-forecast/collection-history.ts";

type Payment=Parameters<typeof collectionHistory>[0][number];
type Invoice=Parameters<typeof collectionHistory>[1][number];
const from="2032-01-01",through="2032-12-31";
const invoice=(id:string,customer="A",party="Example"):Invoice=>({
    txn_type:"Invoice",qbo_id:id,customer,header_customer:customer,party,split:false,total:"123.45",balance:"0.00",
    due:"2032-02-28",posted:"2032-02-10",invoice_links:null
});
const pay=(id:string,posted="2032-03-02",customer="A",label="Example"):Payment=>{
    const links=[{TxnId:id,TxnType:"Invoice"}];
    return {txn_type:"Payment",qbo_id:"p"+id,posted,customer_qbo_id:customer,label,total:"123.45",unapplied:"0",
        credit:null,links,payment_lines:[{Amount:123.45,LinkedTxn:links}]};
};
const history=(payments:Payment[],invoices:Invoice[])=>collectionHistory(payments,invoices,from,through);

test("timing uses civil dates, median lateness including on-time zeroes, and no forecasts",()=>{
    const dates=["2032-02-27","2032-02-28","2032-03-02","2032-03-31"];
    const payments=dates.map((date,i)=>pay(String(i),date));
    const invoices=dates.map((_,i)=>invoice(String(i)));
    const original=JSON.stringify([payments,invoices]);
    assert.deepEqual(history(payments,invoices),{from,through,used:4,excluded:0,customers:[
        {customer:"Example",medianDaysLate:1.5,count:4,late:2,lastPayment:"2032-03-31",excluded:0}
    ]});
    assert.equal(history(payments.slice(1),invoices).customers[0].medianDaysLate,3);
    assert.equal(JSON.stringify([payments,invoices]),original);
});
test("an open invoice with no history is unknown, and identical display names do not merge customer accounts",()=>{
    const x=history([pay("1")],[invoice("1"),{...invoice("2","B"),balance:"123.45"}]);
    assert.deepEqual(x.customers,[
        {customer:"Example (#A)",count:1,late:1,medianDaysLate:3,lastPayment:"2032-03-02",excluded:0},
        {customer:"Example (#B)",count:0,late:0,medianDaysLate:null,lastPayment:null,excluded:0}
    ]);
    assert.deepEqual(history([],[]),{from,through,used:0,excluded:0,customers:[]});
});
test("only a single full payment with supported invoice, customer and allocations contributes",()=>{
    const p=pay("1"),i=invoice("1");
    const extra={TxnId:"9",TxnType:"CreditMemo"};
    for(const bad of [
        {customer_qbo_id:null},{customer_qbo_id:"B"},{total:"123.44"},{unapplied:"10"},{unapplied:null},{credit:true},
        {posted:"2032-02-30"},{posted:"2032-02-01"},{links:null},{links:[extra]},{links:[...p.links!,extra]},
        {links:[...p.links!,{TxnType:"Invoice",TxnId:"2"}]}, {payment_lines:null},{payment_links:[extra]},
        {payment_lines:[{Amount:123.45,LinkedTxn:[]}]},{payment_lines:[{Amount:100,LinkedTxn:p.links}]},
        {payment_lines:[{Amount:123.45,LinkedTxn:[...p.links!,extra]}]},
        {payment_lines:[{Amount:123.45,LinkedTxn:p.links},{Amount:0,LinkedTxn:null}]},
    ]){
        const result=history([{...p,...bad}],[i]);
        assert.equal(result.used,0);
        assert.equal(result.excluded,1);
    }
    for(const bad of [
        {customer:null},{header_customer:"B"},{split:true},{balance:"10"},{balance:null},{total:"123.46"},
        {total:"123.451"},{due:null},{due:"2032-02-01"},{posted:null},{invoice_links:[extra]},
        {invoice_links:[{TxnType:"Payment",TxnId:"other"}]}
    ]){
        const result=history([p],[{...i,...bad}]);
        assert.equal(result.used,0);
        assert.equal(result.excluded,1);
    }
    assert.equal(history([p],[]).excluded,1);
    assert.equal(history([p],[i,i]).excluded,1);
});
test("a repeated join counts once, a reused invoice or contradictory payment is excluded",()=>{
    const p=pay("1"),i=invoice("1");
    assert.equal(history([p,p],[i]).used,1);
    const conflict=history([p,{...p,posted:"2032-03-03"}],[i]);
    assert.equal(conflict.used,0);
    assert.equal(conflict.excluded,1);
    const shared=history([p,{...p,qbo_id:"p2",total:"23.45"}],[i]);
    assert.equal(shared.excluded,2);
    assert.equal(shared.used,0);
    const same={...p,links:[...p.links!,...p.links!],payment_lines:[
        {Amount:100,LinkedTxn:p.links},{Amount:23.45,LinkedTxn:p.links}]};
    const docs=[{...i,invoice_links:[{TxnType:"Estimate",TxnId:"e"},{TxnType:"Payment",TxnId:p.qbo_id}]}];
    assert.equal(history([{...same,payment_links:[{TxnId:"2",TxnType:"Deposit"}]}],docs).used,1);
    assert.equal(history([p],[{...i,balance:"123.45"}]).used,0);
    assert.equal(history([],[i]).used,0);
});
test("other cash activity and outside dates never contribute, even with matching amounts",()=>{
    const p=pay("1");
    const result=history([p,{...p,posted:"2031-12-31"},{...p,posted:"2033-01-01"},
        ...["Transfer","CreditMemo","BillPayment","Deposit","RefundReceipt"].map(txn_type=>({...p,txn_type}))],[invoice("1")]);
    assert.equal(result.used,1);
    assert.equal(result.excluded,0);
    assert.ok(!JSON.stringify(result).includes("LinkedTxn"));
});
