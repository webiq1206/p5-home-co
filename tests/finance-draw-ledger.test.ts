import test from "node:test";
import assert from "node:assert/strict";
import {closedStageInvoices,registryLedger} from "../app/admin/finance/cash-forecast/draw-ledger.ts";
import {progressSnapshot,type ProgressPlan} from "../app/admin/finance/cash-forecast/progress-plan.ts";
import {jobCoverage} from "../app/admin/finance/cash-forecast/projects.ts";
import {receiptDelay,receiptPayer} from "../app/admin/finance/cash-forecast/receipt-delay.ts";
import {defaults,plan,type Job,type Move,type Snapshot} from "../app/admin/finance/cash-forecast/model.ts";
import {projectBooks,allocate,type SalesDoc} from "../app/lib/finance/project-books.ts";

const today="2031-01-02",asOf="2030-12-31",due="2031-02-03";
const j:Job={id:1,name:"Example",brand:"Test",registryKey:"example",status:"Active",stage:"Potential",signed:false,
 contract:100000,approved:0,pending:0,collected:20000,open:0,unbilled:80000,budget:45000,remaining:45000,
 actual:0,paid:0,committed:0,net:null,gross:55000,earned:0,held:0,start:"",finish:"",notes:[]};
const snapshot:Snapshot={today,sync:today,bank:10000,operating:10000,tax:0,held:0,savings:0,reserve:0,cards:0,taxDue:0,
 burn:0,overdue:0,ytd:0,connected:true,fresh:true,warnings:[],accounts:[],jobs:[j],moves:[],actuals:[],pipeline:[],ar:0,ap:0,undeposited:0};
const r:ProgressPlan["jobs"][number]={key:"example",invoice:"",mode:"fixed",contract:100000,received:20000,held:0,
 budget:45000,spent:0,holds:[],draws:[[due,"Work",50000,50000,"base","R!1","Inspection"],["2031-03-03","Final",30000,30000,"base","R!2",""]],
 costs:[[due,"Trade",45000,"base","S!1"]]};
const inv:Move={id:"Invoice:8",job:1,document:"8",kind:"Invoice",date:due,amount:10000,faceAmount:30000,source:"QuickBooks",
 milestoneName:"Final",estimated:false,label:"Invoice #8"};
const doc={txn_type:"Invoice",qbo_id:"8",customer:"7",split:false,posted:today,doc_number:"A",total:"300",balance:"0"};
const project={head:{id:1,qboCustomerId:"7"},milestones:[{qboInvoiceId:"8",name:"Final"}]};
const link=(id:string)=>"invoice/"+id;
const run=(job=j,rows=r,moves:Move[]=[],closed:ReturnType<typeof closedStageInvoices>=[])=>{
 const d=progressSnapshot({...snapshot,jobs:[job],moves},{asOf,jobs:[rows]},closed);
 const f=plan(d,defaults(),"Expected");
 const c=jobCoverage(f.jobs[0],f.events);
 return {d,f,c,incoming:f.events.filter(m=>m.amount>0).reduce((n,m)=>n+m.amount,0)};
};

test("a one dollar price revision retains the job, its draws and all costs",()=>{
 for(const delta of [100,-100]){
  const {d,f,c,incoming}=run({...j,contract:j.contract+delta,unbilled:j.unbilled+delta});
  assert.equal(f.selected.has(1),true);
  assert.equal(f.days.reduce((n,x)=>n+x.outgoing,0),45000);
  assert.equal(incoming,Math.min(j.unbilled,j.unbilled+delta));
  assert.equal(c.missingDraws,Math.max(0,delta));
  assert.equal(c.discrepancy,0);
  assert.equal(d.jobs[0].drawLedger?.original,100000);
  assert.equal(f.safe,0);
  assert.ok(d.warnings.some(s=>s.includes("$1.00")));
 }
});

test("a later draw closed early preserves the full earlier invoice schedule and reopens on reversal",()=>{
 const closed=closedStageInvoices([doc],[project],asOf,today,link);
 const {d,f,incoming}=run({...j,collected:50000,unbilled:50000},r,[],closed);
 assert.equal(incoming,50000);
 assert.equal(f.events.find(m=>m.label==="Work")?.amount,50000);
 assert.equal(d.jobs[0].drawLedger?.stages[1].invoices[0].open,0);
 assert.equal(d.jobs[0].drawLedger?.unlinked,0);
 const reopened=run({...j,collected:40000,open:10000,unbilled:50000},r,[inv]);
 assert.equal(reopened.incoming,60000);
 assert.equal(reopened.c.invoiceCash,10000);
 assert.equal(reopened.c.gross,50000);
 assert.equal(reopened.c.missingInvoices,0);
 assert.equal(run().incoming,80000);
});

test("ambiguous links and old advances never identify a paid stage",()=>{
 for(const bad of [{...doc,split:true},{...doc,customer:"other"},{...doc,balance:null},{...doc,posted:asOf},{...doc,balance:"2"}]){
   assert.equal(closedStageInvoices([bad],[project],asOf,today,link).length,0);
 }
 assert.equal(closedStageInvoices([doc],[project,project],asOf,today,link).length,0);
 const {d,f,incoming}=run({...j,collected:50000,unbilled:50000});
 assert.equal(incoming,50000);
 assert.equal(d.jobs[0].drawLedger?.unlinked,30000);
 assert.equal(f.events.find(m=>m.id==="unallocated:1")?.amount,30000);
 assert.equal(f.events.find(m=>m.id==="unallocated:1")?.needsDate,true);
 assert.ok(f.incompleteReceipts);
});

test("a partially settled direct-to-supplier invoice never brings the supplier share to P5",()=>{
 const bank:typeof r={...r,mode:"bank",draws:[r.draws[0],["2031-03-03","Final",24000,30000,"lender","R!2","ICCU"]]};
 const {f,c,incoming}=run({...j,collected:40000,open:10000,unbilled:50000},bank,[inv]);
 assert.equal(incoming,54000);
 assert.equal(c.invoiceCash,4000);
 assert.equal(c.invoiceBalance,10000);
 assert.equal(c.missingInvoices,0);
 assert.equal(f.safe,0);
});

test("retainage counts once, remains visible and needs release timing",()=>{
 const row:typeof r={...r,draws:[r.draws[0],["2031-03-03","Final holdback",30000,30000,"base","R!2","Check release"]]};
 const {c,f,incoming}=run(j,row);
 assert.equal(incoming,50000);
 assert.equal(f.pending.find(m=>m.id==="stage:1:2")?.amount,30000);
 assert.equal(c.missingDraws,30000);
 assert.ok(f.jobs[0].drawLedger?.stages[1].holdback);
 const reg=registryLedger(today,100000,[{id:1,name:"Retainage",requirements:null,amount:300,open:300,
    invoiceStatus:"not invoiced",expectedOn:null,qboInvoiceId:null,docNumber:null}],()=>undefined);
 assert.equal(reg.stages[0].holdback,true);
 assert.equal(reg.stages[0].gross,30000);
});

test("a confirmed client remains direct after a split and after a linked progress invoice",()=>{
 const {f}=run({...j,collected:40000,open:10000,unbilled:50000},{...r,mode:"bank"},[inv]);
 const payer={id:"stage:1:2",job:1,label:"Final",amount:30000,payer:"Client" as const};
 const invoice=f.events.find(m=>m.id===inv.id)!;
 assert.equal(receiptPayer(invoice,f,[payer])?.payer,"Client");
 const root={...invoice,source:"Progress plan",id:payer.id,amount:22000,baseAmount:30000,label:"Final",kind:"Client payment"};
 const child={...root,id:"child",label:"Other half",amount:8000,splitOf:root.id};
 const split={...f,events:[root,child]};
 assert.equal(receiptDelay(split,"iccu",30,"",[payer]).changed.length,0);
 assert.equal(receiptDelay(split,"iccu",30,"",[{...payer,payer:"ICCU"}]).changed.length,2);
 assert.equal(receiptPayer(child,split,[{...payer,amount:40000}]),undefined);
});

test("combined estimate links stay unassigned and duplicate document IDs never double billing",()=>{
 const base:SalesDoc={txn_type:"Estimate",qbo_id:"1",doc_number:null,total:"100",balance:"0",
   raw:{TxnStatus:"Accepted",Line:[{Id:"1",Amount:100,Description:"Trade",CostAmount:80}]}};
 const invoice:SalesDoc={...base,txn_type:"Invoice",qbo_id:"2",balance:"100",raw:{Line:[{Id:"1",Amount:100,Description:"Trade",
   LinkedTxn:["1","2"].map(TxnId=>({TxnId,TxnLineId:"1",TxnType:"Estimate"}))}]}};
 const books=projectBooks([base,invoice,invoice],[],[]);
 assert.equal(books.billed,10000);
 assert.equal(books.lines[0].billed,0);
 assert.equal(books.unmatched,1);
 assert.equal(books.outstanding,10000);
 assert.equal(projectBooks([base,invoice,{...invoice,total:"99"}],[],[]).complete,false);
 assert.deepEqual(allocate([100000001,100000001],200000002,100000001),[50000001,50000000]);
});

test("an unlinked invoice on a mixed draw cannot inflate the company bank projection",()=>{
 const bank:typeof r={...r,mode:"bank",draws:[r.draws[0],["2031-03-03","Final",10000,30000,"lender","R!2","ICCU"]]};
 const {f,d,incoming}=run({...j,open:30000,unbilled:50000},bank,[{...inv,milestoneName:undefined,amount:30000}]);
 assert.equal(d.jobs[0].drawLedger?.unlinked,30000);
 assert.equal(f.pending.find(m=>m.id===inv.id)?.amount,30000);
 assert.ok(incoming<=50000);
 assert.equal(f.safe,0);
});

test("coverage separates approved pricing, obligations and cash without adding the order twice",()=>{
 const cost={...inv,kind:"Purchase order",id:"PO:1",amount:-10000,committed:true,needsDate:true};
 const bill={...inv,id:"Bill:1",kind:"Bill",amount:-7000};
 const coverage=jobCoverage({...j,approved:2000,committed:10000,unbilled:82000},[cost,bill]);
 assert.equal(coverage.discrepancy,0);
 assert.equal(coverage.reservedToday,10000);
 assert.equal(coverage.openBills,7000);
 assert.equal(coverage.uncoveredCosts,35000);
 assert.equal(coverage.missingDraws,82000);
});

test("approved change orders and their costs stop looking like proposals",()=>{
 const row:typeof r={...r,draws:[...r.draws,[due,"Extra",10000,10000,"change","R!3",""]],
   costs:[...r.costs,[due,"Extra work",8000,"change","S!3"]]};
 const proposed=run(j,row);
 assert.equal(proposed.f.conditionalReceipts,10000);
 assert.equal(proposed.c.gross,80000);
 const approved=run({...j,approved:10000,unbilled:90000,budget:53000,remaining:53000},row);
 assert.equal(approved.c.discrepancy,0);
 assert.equal(approved.c.gross,90000);
 assert.equal(approved.f.conditionalReceipts,0);
 assert.equal(approved.c.uncoveredCosts,0);
 assert.equal(approved.d.jobs[0].drawLedger?.stages[2].phase,"approved");
});
