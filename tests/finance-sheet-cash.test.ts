import test from "node:test";
import assert from "node:assert/strict";
import {advanceEvidence} from "../app/admin/finance/cash-forecast/advance-evidence.ts";
import {withSheetCash} from "../app/admin/finance/cash-forecast/sheet-cash.ts";
import {defaults,plan,sum,type Job,type Move,type Snapshot} from "../app/admin/finance/cash-forecast/model.ts";
import {committedView} from "../app/admin/finance/cash-forecast/cfo.ts";
import {projectView} from "../app/admin/finance/cash-forecast/project-selection.ts";
import {registerOf} from "../app/admin/finance/cash-forecast/job-register.ts";
import type {ProjectSheet,SheetJob,SheetDraw,SheetLine} from "../app/admin/finance/cash-forecast/project-sheet.ts";

const date="2036-05-18",today="2036-05-01";
function draw(row:number,milestone:string,amount:number,received=0,when:string|null=date):SheetDraw {
  return {row,milestone,amount,received,balance:amount-received,date:when,status:""};
}
const tab:SheetJob={number:"example",tabId:12,project:"Project",planKind:"approved",estimateNumbers:["example","second"],
  totals:{budget:78003,price:92113,profit:14110,labor:0,toP5:14110},lines:[],
  draws:[draw(1,"Deposit",12991,12991),draw(2,"Work",79122,0,null)]};
const sheet=(t:SheetJob=tab):ProjectSheet=>({jobs:[t],readAt:today,url:""});
const j:Job={id:13,name:"Example",status:"Active",stage:"Potential",brand:"ABC",signed:false,uniqueCustomer:true,
  contract:0,approved:0,pending:0,collected:0,open:0,unbilled:0,budget:0,actual:3103,paid:3103,committed:0,
  remaining:0,net:null,gross:null,earned:0,held:0,finish:"",start:"",notes:[]};
const snap:Snapshot={today,sync:"",connected:true,fresh:true,warnings:[],bank:58391,operating:58391,savings:0,undeposited:0,
  held:0,tax:0,reserve:0,cards:0,taxDue:0,burn:0,ar:0,ap:0,overdue:0,ytd:null,jobs:[j],moves:[],pipeline:[],accounts:[],actuals:[],
  register:{issues:[],active:1,linked:1,documents:["example","second"].map(number=>({kind:"Estimate",number,id:"doc-"+number,job:j.id,
    name:"Example",status:"Pending",problem:"",amount:500,balance:0}))}};
const move:Move={id:"old",date,amount:-2200,label:"Trade",source:"Progress plan",kind:"Project cost",estimated:true,job:j.id,planPhase:"base"};
const fixed:Job={...j,contract:92113,budget:78003,collected:12991,stage:"Active",progressBasis:"fixed",finish:date,start:today};

test("deposit and paid costs are historical, undated balances stay separate and the bank stays untouched",()=>{
  const original=structuredClone(snap);
  const result=withSheetCash(snap,sheet());
  assert.deepEqual(snap,original);
  assert.equal(result.bank,snap.bank);
  const f=plan(result,defaults(),"Expected");
  assert.ok(f.selected.has(j.id));
  assert.equal(f.jobs[0].collected,12991);
  assert.equal(f.jobs[0].unbilled,79122);
  assert.equal(f.cash,snap.bank);
  assert.deepEqual(f.pending.map(m=>m.amount).sort((a,b)=>a-b),[-74900,79122]);
  assert.ok(result.integrityChecks?.some(s=>s.includes("QuickBooks")));
  const posted=withSheetCash({...snap,jobs:[{...j,collected:12991,held:12991}]},sheet());
  assert.equal(posted.jobs[0].held,12991);
  assert.equal(posted.jobs[0].unbilled,79122);
  assert.equal(posted.bank,snap.bank);
});

test("a partial receipt and a revised budget replace earlier estimates without rounding drift or duplicate costs",()=>{
  const prior={...snap,jobs:[fixed],moves:[move,{...move,id:"weight",amount:-5703},
    {...move,id:"old-draw",amount:79122,kind:"Client payment"},
    {...move,id:"open-bill",estimated:false,kind:"Bill",source:"QuickBooks",amount:-77},
    {...move,id:"po",committed:true,kind:"Purchase order",amount:-1213,source:"QuickBooks"},
    {...move,id:"other",job:0,source:"QuickBooks",amount:-329}]};
  const patched=withSheetCash(prior,sheet({...tab,planKind:"fixed",
    draws:[draw(1,"Deposit",12991,12991),draw(2,"Work",79122,213,"2036-06-01")]}));
  const f=plan(patched,defaults(),"Expected");
  assert.deepEqual(f.events.filter(m=>m.amount>0).map(m=>[m.date,m.amount]),[["2036-06-01",78909]]);
  assert.equal(sum(f.events.filter(m=>m.amount<0&&m.job===j.id)),-74900-77);
  assert.equal(f.cash,snap.bank+78909-74900-77-329);
  assert.equal(f.events.filter(m=>m.id==="po").length,1);
  assert.equal(f.events.find(m=>m.id==="other")?.amount,-329);
  assert.equal(f.jobs[0].net,14110);
  assert.equal(f.errors.length,0);
});

test("unbalanced draws, new invoices, ambiguous links or a missing source retain the existing forecast",()=>{
  assert.equal(withSheetCash(snap,null),snap);
  for(const [source,book] of [
    [snap,sheet({...tab,drawIssue:"Unbalanced"})],
    [snap,sheet({...tab,draws:[draw(1,"Deposit",12991,12991)]})],
    [{...snap,jobs:[{...j,open:1344}]},sheet()],
    [{...snap,jobs:[{...j,collected:15555}]},sheet()],
    [{...snap,register:undefined},sheet()],
    [{...snap,register:{...snap.register!,documents:snap.register!.documents.slice(0,1)}},sheet()]
  ] satisfies [Snapshot,ProjectSheet][]){
    const updated=withSheetCash(source,book);
    assert.deepEqual(updated.jobs,source.jobs);
    assert.deepEqual(updated.moves,source.moves);
    assert.ok(updated.integrityChecks?.length);
  }
});

const stage=(phase:string,gross:number,cash:number)=>({phase,gross,cash,ref:phase,label:phase,date,condition:"",holdback:false,invoices:[]});
test("a lender's direct supplier share reduces bank receipts and bank costs by the same amount",()=>{
  const job:Job={...fixed,collected:0,progressBasis:"bank",drawLedger:{asOf:today,original:92113,unlinked:0,stages:[stage("lender",92113,85222)]}};
  const updated=withSheetCash({...snap,jobs:[job],moves:[{...move,planPhase:"lender"}]},
    sheet({...tab,planKind:"lender",draws:[draw(1,"Construction",92113)]}));
  const f=plan(updated,defaults(),"Expected");
  assert.equal(sum(f.events.filter(m=>m.amount>0)),85222);
  assert.equal(sum(f.events.filter(m=>m.amount<0)),-74900+6891);
  assert.equal(f.cash,snap.bank+92113-74900);
});
test("preconstruction and the construction credit are counted once while build dates follow the sheet",()=>{
  const job:Job={...fixed,contract:12991,unbilled:0,progressBasis:"advance",
    drawLedger:{asOf:today,original:12991,unlinked:0,stages:[stage("garage",43522,41122),stage("house",38000,38000)]},
    constructionPlan:{number:"example",price:81522,cost:52000,labor:2000,scheduled:81522,credit:2400,source:"guide"}};
  const original={...move,amount:41122,kind:"Client payment",optionalScope:true,
    progress:{gross:43522,direct:0,credit:2400,phase:"garage",ref:"garage",condition:""}};
  const result=withSheetCash({...snap,jobs:[job],moves:[original,{...move,id:"planning",planPhase:"planning",amount:-321}]},
    sheet({...tab,planKind:"advance",price:92113,totals:null,pricingIssue:"Preliminary",
      draws:[draw(1,"Advance",12991,12991),draw(2,"Garage start",41122,0,"2036-05-20"),draw(3,"House",38000)]}));
  const f=plan(committedView(result),defaults(),"Expected");
  assert.equal(f.cash,snap.bank+79122-321);
  assert.equal(f.events.find(m=>m.id==="old")?.date,"2036-05-20");
  assert.equal(f.events.find(m=>m.id==="old")?.progress?.credit,2400);
  assert.equal(plan(committedView(result,false),defaults(),"Expected").cash,snap.bank-321);
});
test("an expected change remains separate from contracted work when scope is switched off",()=>{
  const extra:SheetLine={row:34,division:"Change",price:1122,budget:999,labor:0,profit:123,basis:"Estimated",paid:null,
    quote:null,committed:null,source:"",review:"",flag:"Review"};
  const result=withSheetCash({...snap,jobs:[fixed],moves:[move,{...move,id:"extra",planPhase:"change",amount:-999}]},
    sheet({...tab,planKind:"fixed",lines:[extra],draws:[draw(1,"Deposit",12991,12991),draw(2,"Change order",1122),draw(3,"Work",78000)]}));
  const full=plan(committedView(result),defaults(),"Expected"),base=plan(committedView(result,false,false),defaults(),"Expected");
  assert.equal(full.cash,snap.bank+79122-74900);
  assert.equal(full.cash-base.cash,123);
  assert.equal(base.jobs[0].contract,90991);
});

test("an included payroll allowance reduces trade payments once, including labor outside vendor budgets",()=>{
  const source={...snap,jobs:[fixed],moves:[move,{...move,job:0,id:"owner",kind:"Owner pay",
    amount:-2022,included:true,source:"Operating plan"}]};
  const result=withSheetCash(source,sheet({...tab,planKind:"fixed",
    totals:{price:92113,budget:78003,profit:12088,labor:2022,toP5:14110},
    draws:[draw(1,"Deposit",12991,12991),draw(2,"Work",79122)]}));
  const f=plan(result,defaults(),"Expected");
  assert.equal(f.jobs[0].net,12088);
  assert.equal(sum(f.events.filter(m=>m.job===j.id&&m.amount<0)),-74900);
  assert.equal(f.cash,snap.bank+79122-74900-2022);
});

test("the two phase budgets keep their exact prices and costs independent of prior ratios and cash dates",()=>{
  const job:Job={...fixed,contract:12991,unbilled:0,progressBasis:"advance",
    drawLedger:{asOf:today,original:12991,unlinked:0,stages:[stage("garage",43522,41122),stage("house",38000,38000)]},
    phasePlans:[{phase:"planning",revenue:10591,direct:5100,office:1100,start:today,finish:today},
      {phase:"garage",revenue:43522,direct:18000,office:500,start:today,finish:date},
      {phase:"house",revenue:38000,direct:18000,office:1500,start:today,finish:date}],
    constructionPlan:{number:"example",price:81522,cost:38000,labor:2000,scheduled:81522,credit:2400,source:"guide"}};
  const input={...snap,jobs:[job],moves:[{...move,id:"planning",planPhase:"planning",amount:-5100},
    {...move,id:"garage",planPhase:"garage",amount:-18000},{...move,id:"house",planPhase:"house",amount:-18000}]};
  const combined:SheetJob={...tab,planKind:"advance",price:92113,
    totals:{price:92113,budget:60000,labor:6000,profit:32113,toP5:38113},
    phaseTotals:{garage:{price:52113,budget:41000,labor:5100,profit:11113,toP5:16213},
      house:{price:40000,budget:19000,labor:900,profit:21000,toP5:21900}},
    draws:[draw(1,"Advance",12991,12991),draw(2,"Garage start",41122),draw(3,"House",38000)]};
  const result=withSheetCash(input,sheet(combined));
  const phases=result.jobs[0].phasePlans!;
  assert.deepEqual(phases.map(p=>[p.revenue,p.direct,p.office]),[[10591,5100,1100],[41522,35900,5100],[40000,18100,900]]);
  assert.equal(phases.reduce((n,p)=>n+p.revenue,0),92113);
  assert.equal(result.jobs[0].constructionPlan?.sheetCosts,true);
  assert.ok(result.integrityChecks?.some(s=>s.includes("draw allocation")));
  const f=plan(committedView(result),defaults(),"Expected");
  assert.equal(f.cash,input.bank+79122-5100-35900-18100);
  const partial=withSheetCash(input,sheet({...combined,phaseTotals:undefined}));
  assert.deepEqual(partial.jobs,input.jobs);
  assert.deepEqual(partial.moves,input.moves);
  assert.ok(partial.integrityChecks?.some(s=>s.includes("both phase prices")));
});

test("approved project with two pending estimates is selected once even before the registry has a signed amount",()=>{
  const docs=["example","second"].map(doc=>({doc,id:"document-"+doc,kind:"Estimate" as const,status:"Pending",
    customer:"example-customer",project:"example-project",currency:"USD",name:"Client",job:true,active:true,amount:"15",balance:"0"}));
  const register=registerOf(docs,[{id:j.id,customer:"example-customer",project:"example-project"}]);
  const other={label:"Client · Estimate · third",amount:1500,job:j.id,stage:"Pending estimate"};
  const pipeline=[...docs.map(d=>({...other,label:"Client · Estimate · "+d.doc})),other];
  const book=defaults();
  book.decisions=[{id:j.id,basis:"before-approval",stage:"Potential"}];
  const original={...snap,jobs:[{...j,basis:"before-approval",accepted:false}],register,pipeline};
  const result=withSheetCash(original,sheet());
  const selection=projectView(result,book);
  assert.equal(selection.count,1);
  assert.equal(selection.proposals,0);
  const f=plan(selection.d,book,"Expected");
  assert.deepEqual([...f.selected],[j.id]);
  assert.equal(f.jobs[0].accepted,false);
  assert.equal(f.jobs[0].collected,12991);
  assert.equal(f.cash,snap.bank);
  assert.deepEqual(result.pipeline,[other]);
  assert.deepEqual(register.documents.map(d=>d.status),["Pending","Pending"]);
  const invalid=withSheetCash(original,sheet({...tab,draws:[draw(1,"Opening",12991,12991)]}));
  assert.ok(invalid.integrityChecks?.some(s=>s.includes("Assign $791.22")&&s.includes("prior plan")));
  assert.deepEqual(invalid.pipeline,original.pipeline);
});

const chart=[
  {qbo_id:"80",acct_num:"1010",account_type:"Bank",sub_type:"Checking",liability:false},
  {qbo_id:"70",acct_num:"2100",account_type:"Other Current Liability",sub_type:"OtherCurrentLiabilities",liability:true},
];
const projects=[{job:j.id,customer:"601",project:"3127"}];
const firstDraw=draw(1,"Initial deposit",12991,12991,today);
const opening=sheet({...tab,draws:[firstDraw,tab.draws![1]]});
const posting={Id:"1",Amount:129.91,DetailType:"SalesItemLineDetail",SalesItemLineDetail:{ItemRef:{value:"502"},ItemAccountRef:{value:"70"}}};
const subtotal={Amount:129.91,DetailType:"SubTotalLineDetail"};
const raw={Id:"840",TxnDate:today,TotalAmt:129.91,CustomerRef:{value:"601"},ProjectRef:{value:"3127"},
    DepositToAccountRef:{value:"80"},Line:[posting,subtotal]};
const sale={txn_type:"SalesReceipt",qbo_id:raw.Id,posted:today,total:"129.91",customer_qbo_id:"601",advance_raw:raw};
function deposit(Entity:unknown){
  return {...sale,qbo_id:"841",txn_type:"Deposit",customer_qbo_id:null,advance_raw:{...raw,Id:"841",
    CustomerRef:undefined,ProjectRef:undefined,Line:[{Id:"1",Amount:129.91,DetailType:"DepositLineDetail",
        DepositLineDetail:{Entity,AccountRef:{value:"70"}}}]}};
}
const bankDeposit=deposit({Type:"Customer",EntityRef:{value:"601"}});
const proof={job:j.id,date:today,amount:12991};
const mismatch=(out:Snapshot)=>out.integrityChecks?.some(m=>m.includes("received per sheet"));

test("a posted advance supports one paid draw without altering any amount, hold, movement or job",()=>{
  const base=withSheetCash(snap,opening);
  assert.equal(mismatch(base),true);
  for(const row of [sale,bankDeposit,deposit({type:"CUSTOMER",value:"601"})]){
    const advanceChecks=advanceEvidence(chart,[row],projects);
    assert.deepEqual(advanceChecks,[proof]);
    const got=withSheetCash({...snap,advanceChecks},opening);
    assert.equal(mismatch(got),false);
    assert.deepEqual(got,{...base,advanceChecks,integrityChecks:base.integrityChecks!.filter(m=>!m.includes("received per sheet"))});
    assert.equal(plan(got,defaults(),"Expected").cash,snap.bank);
  }
});

test("unverified, duplicated, linked or ambiguous receipts cannot clear the project warning",()=>{
  for(const change of [
    {Id:"1"},{TxnDate:date},{TotalAmt:129.90},{TxnStatus:"Voided"},{CurrencyRef:{value:"CAD"}},{Balance:1},
    {CustomerRef:{value:"602"}},{ProjectRef:{value:"6123"}},{ProjectRef:undefined},{DepositToAccountRef:{value:"81"}},
    {LinkedTxn:[{TxnType:"Payment"}]},{Line:[{...posting,LinkedTxn:[{TxnType:"Payment"}]}]},
    {Line:[{...posting,SalesItemLineDetail:{ItemRef:{value:"502"}}}]},
    {Line:[{...posting,SalesItemLineDetail:{ItemRef:{value:"502"},ItemAccountRef:{value:"2100"}}}]},
    {Line:[{...posting,ProjectRef:{value:"3128"}}]},{Line:[{...posting,CustomerRef:{value:"602"}}]},
    {Line:[{...posting,Amount:129.9}]},{Line:[posting,posting]},{Line:[posting,{...subtotal,Amount:120}]}
  ]) assert.deepEqual(advanceEvidence(chart,[{...sale,advance_raw:{...raw,...change}}],projects),[]);
  for(const rows of [[sale,sale],[sale,bankDeposit],[deposit({type:"VENDOR",value:"601"})],
     [deposit({Type:"Customer",value:"602",EntityRef:{value:"601"}})],[deposit({value:"601"})]])
    assert.deepEqual(advanceEvidence(chart,rows,projects),[]);
  for(const contacts of [[],[...projects,...projects],[...projects,{job:17,customer:"500",project:"3127"}]])
    assert.deepEqual(advanceEvidence(chart,[sale],contacts),[]);
  for(const accounts of [[],chart.slice(1),[...chart,chart[0]],[...chart,chart[1]],[chart[0],{...chart[1],liability:false}]])
    assert.deepEqual(advanceEvidence(accounts,[sale],projects),[]);
});

test("a receipt cannot cover the wrong date, amount, project, multiple draws, or a stale mirror",()=>{
  const ledger={...snap,advanceChecks:[proof]};
  for(const changes of [{fresh:false},{connected:false},{advanceChecks:[proof,proof]},{jobs:[{...j,collected:500}]},
      ...[{date},{amount:12990},{job:15}].map(v=>({advanceChecks:[{...proof,...v}]}))]){
    assert.equal(mismatch(withSheetCash({...ledger,...changes},opening)),true);
  }
  for(const draws of [[{...firstDraw,milestone:"Work"},draw(2,"Work",79122)],
      [firstDraw,draw(2,"Work",79122,12991,today)],
      [draw(1,"Deposit",13000,12991,today),draw(2,"Work",79113)]]){
    assert.equal(mismatch(withSheetCash(ledger,sheet({...tab,draws}))),true);
  }
});

test("possible refunds leave the advance warning open without counting an unrelated refund",()=>{
  const refund={...sale,txn_type:"RefundReceipt",qbo_id:"842",advance_raw:null};
  for(const row of [refund,{...refund,total:"20.00"},{...refund,customer_qbo_id:null}]){
    assert.deepEqual(advanceEvidence(chart,[sale,row],projects),[]);
    assert.deepEqual(advanceEvidence(chart,[bankDeposit,row],projects),[]);
  }
  assert.deepEqual(advanceEvidence(chart,[sale,{...refund,customer_qbo_id:"602"}],projects),[proof]);
});
