import {test} from "node:test";
import assert from "node:assert/strict";
import type {CostRow, ProjectView} from "../app/lib/finance/dashboard.ts";
import {paidLedger,type Evidence} from "../app/admin/finance/margins/paid-ledger.ts";

const today="2026-02-15", date="2026-02-01", vendor="5";
const accounts=new Map([["7","Expense"]]);
const cost=(id:string,amount:number,line=1,txnType="Bill")=>({
  key:[txnType,id,line].join(":"),txnType,qboId:id,lineNo:line,date,amount,paid:amount,
  vendorId:vendor,itemId:"42"
} as CostRow);
const job=(costs:CostRow[],id=1)=>({
  head:{id,name:"Test job "+id,qboCustomerId:String(id)},costs,
  books:{project:"6",connected:true,stale:false}
} as ProjectView);
const line=(Amount:number,id="1")=>({Amount,ItemBasedExpenseLineDetail:{CustomerRef:{value:id},ItemRef:{value:"42"}}});
const bill=(id:string,n:number):Evidence=>({
  txn_type:"Bill",qbo_id:id,txn_date:date,vendor_qbo_id:vendor,total:String(n),balance:"0.00",
  raw:{VendorRef:{value:vendor},Line:[line(n)]}
});
const payment=(parts:[string,number][],id="101",day=today):Evidence=>({
  txn_type:"BillPayment",qbo_id:id,txn_date:day,vendor_qbo_id:vendor,
  total:String(parts.reduce((s,[,n])=>s+n,0)),balance:null,
  raw:{VendorRef:{value:vendor},PayType:"Check",CheckPayment:{BankAccountRef:{value:"2"}},
    Line:parts.map(([TxnId,Amount])=>({Amount,LinkedTxn:[{TxnId,TxnType:"Bill"}]}))}
});
const run=(projects:ProjectView[],docs:Evidence[])=>paidLedger(projects,docs,accounts,today,new Set([1,2]));

test("Multi-bill checks and instalments contribute each paid bill line once",()=>{
  const [j]=run([job([cost("1",41.11),cost("2",5)])],[
    bill("1",41.11),bill("2",5),payment([["1",20]],"100","2026-02-10"),
    payment([["1",21.11],["2",5]])]);
  assert.equal(j.sum,4611);
  assert.equal(j.paid[0].date,today);
  assert.equal(j.paid.length,2);
  assert.equal(j.review.length,0);
});

test("Zero balances, partial payments, credits and unrelated payments cannot establish payment",()=>{
  const check=payment([["1",43]]);
  const project=job([cost("1",43)]);
  const cases:Evidence[][]=[
    [],[payment([["1",0]])],[payment([["1",42.99]])],[payment([["2",43]])],
    [{...check,total:"42"}],[{...check,txn_date:"2026-03-20"}],
    [{...check,raw:{...check.raw,PaymentStatus:"Scheduled"}}],
    [{...check,raw:{...check.raw,CurrencyRef:{value:"CAD"}}}],
    [{...check,raw:{...check.raw,VendorRef:{value:"12"}},vendor_qbo_id:"12"}],
    [{...check,raw:{...check.raw,Line:[
      {Amount:43,LinkedTxn:[{TxnType:"Bill",TxnId:"1"}]},
      {Amount:5,LinkedTxn:[{TxnType:"VendorCredit",TxnId:"3"}]}
    ]}}]
  ];
  for(const parts of cases)assert.equal(run([project],[bill("1",43),...parts])[0].sum,0);
  for(const balance of [null,"1.50"])
    assert.equal(run([project],[{...bill("1",43),balance},check])[0].sum,0);
});

test("A mixed receipt uses exact project lines, including account-based items",()=>{
  const receipt:Evidence={...bill("3",23),txn_type:"Purchase",balance:null,
    raw:{PaymentType:"CreditCard",AccountRef:{value:"23"},Line:[
      line(19),{Amount:4,AccountBasedExpenseLineDetail:{AccountRef:{value:"7"},CustomerRef:{value:"2"}}}]}};
  const jobs=[job([cost("3",19,1,"Purchase")]),job([{...cost("3",4,2,"Purchase"),itemId:null,accountId:"7"}],2)];
  assert.deepEqual(run(jobs,[receipt]).map(j=>j.sum),[1900,400]);
  assert.equal(run(jobs,[receipt])[0].paid[0].method,"Card purchase");
  assert.equal(run([jobs[0],jobs[0]],[receipt])[0].sum,0);
  assert.equal(run([job(jobs[0].costs,2)],[receipt])[0].sum,0);
  for(const other of [{Credit:true},{PaymentType:"Unknown"},{AccountRef:undefined}])
    assert.equal(run(jobs,[{...receipt,raw:{...receipt.raw,...other}}])[0].sum,0);
});

test("Journal entries, labor estimates and disputed project links remain separate",()=>{
  const project=job([cost("1",30),cost("2",30,1,"JournalEntry"),cost("3",15,1,"TimeActivity"),
    cost("4",-5,1,"VendorCredit"),cost("5",30,1,"PurchaseOrder")]);
  const docs=[bill("1",30),payment([["1",30]])];
  const [j]=run([project],docs);
  assert.equal(j.sum,3000);
  assert.equal(j.review.length,3);
  assert.equal(paidLedger([project],docs,accounts,today,new Set())[0].sum,0);
  project.books!.stale=true;
  assert.equal(run([project],docs)[0].sum,0);
});
