import {test} from "node:test";
import assert from "node:assert/strict";
import {PGlite} from "@electric-sql/pglite";
import {readFileSync} from "node:fs";
import {randomBytes} from "node:crypto";
import {pollBooks,type CheckClock} from "../app/admin/finance/projects/book-poll.ts";
import {budgetItem,projectLink,storedBudget,downloadBudget} from "../app/lib/finance/qbo/project-budget.ts";
import {projectTick,setProjectAccess} from "../app/lib/finance/qbo/project-directory.ts";
import {projectBooks} from "../app/lib/finance/project-books.ts";
import {loadFinanceSettings} from "../app/lib/finance/settings.ts";
import {loadProject} from "../app/lib/finance/dashboard.ts";
import {financeSyncEvidence,catchUpFinance} from "../app/lib/finance/qbo/recovery.ts";
import {storeWebhookEvents,processPendingWebhookEvents} from "../app/lib/finance/qbo/webhook.ts";
import {pnlWindow} from "../app/lib/finance/qbo/reports.ts";
import {encryptSecret} from "../app/lib/finance/crypto.ts";

test("one guarded poll refreshes a changed snapshot and stops if an editor opens or a tab disappears",async()=>{
 let ready=true,revision="A";
 const clock:CheckClock={},events:string[]=[];
 const run=(now:number,overrides:Partial<Parameters<typeof pollBooks>[0]>={})=>pollBooks({
   now,clock,ready:()=>ready,revision:"A",
   catchUp:async()=>{events.push("mirror");return null},
   linked:async()=>{events.push("budgets");return true},
   latest:async()=>{events.push("revision");return revision},
   rollDay:()=>false,refresh:()=>events.push("refresh"),status:m=>{if(m)events.push("warning")},
   ...overrides,
 });
 await run(0);assert.deepEqual(events.splice(0),["mirror","budgets","revision"]);
 revision="B";
 await run(30000);assert.deepEqual(events.splice(0),["revision","refresh"]);
 await run(60000,{linked:async()=>{ready=false;return true}});
 await run(90000);assert.deepEqual(events.splice(0),[]);
 ready=true;
 await run(120000,{latest:async()=>{ready=false;return "B"}});
 assert.deepEqual(events.splice(0),["budgets"]);
 ready=true;
 await run(180000,{linked:async()=>false});assert.deepEqual(events.splice(0),["revision","warning","refresh"]);
 await run(300000,{catchUp:async()=>({ok:true})});assert.deepEqual(events.splice(0),["revision","refresh"]);
 await run(360000,{linked:async()=>{throw Error("unavailable")}});assert.deepEqual(events.splice(0),["warning"]);
 await run(390000,{revision:"B",rollDay:()=>true});assert.deepEqual(events.splice(0),["budgets","revision","refresh"]);
});

test("both sources extend fractional unit costs before rounding to cents",()=>{
 const item={sequenceId:"11",type:"ITEM",quantity:"3",unitCost:"1.005"};
 assert.equal(budgetItem(item)?.cost,302);
 assert.equal(budgetItem({...item,unitCost:"0x80"})?.cost,null);
 const doc=projectBooks([{txn_type:"Estimate",qbo_id:"1",doc_number:"1",total:"10",balance:null,
   raw:{TxnStatus:"Accepted",TotalCostAmount:"3.02",Line:[{Amount:10,SalesItemLineDetail:{Qty:item.quantity,UnitCostPrice:item.unitCost}}]}}],[],[]);
 assert.equal(doc.complete,true);
 assert.equal(doc.budget,302);
});

test("isolated full pull, linked budget poll and replay update costs and price without losing a draft on an identical check",async()=>{
 const db=new PGlite(),old=globalThis.__p5Pool,url=process.env.DATABASE_URL,oldKey=process.env.QBO_TOKEN_KEY,send=globalThis.fetch;
 try{
  process.env.DATABASE_URL="postgres://isolated";process.env.QBO_TOKEN_KEY=randomBytes(32).toString("base64");
  const pool={query:(sql:string,args?:unknown[])=>db.query(sql,args),connect:async()=>({...pool,release(){}})};
  globalThis.__p5Pool=pool as unknown as typeof old;
  for(const migration of ["001_init","003_finance","040_qbo_receipts","005_webhooks","006_lender_draws","008_qbo_writes","009_assets_subcontracts","024_scope_platform","034_finance_dashboard"])
    await db.exec(readFileSync(new URL("../migrations/"+migration+".sql",import.meta.url),"utf8"));
  await db.query("INSERT INTO qbo_connection(realm_id,access_cipher,refresh_cipher,access_expires_at,refresh_expires_at) VALUES('test',$1,'unused',now()+interval '1 hour',now()+interval '3 days')",[encryptSecret("sample")]);
  await db.exec(`INSERT INTO qbo_customer(qbo_id,display_name,raw,is_project) VALUES ('40','Fixture','{}',true);
    INSERT INTO p5_project(p5_id,name,division,project_type,contract_type,status,qbo_customer_id,contract_amount,current_budget,funding_buffer)
    VALUES ('A','Fixture','Boise Cabinet Co','Remodel','Fixed Price','Active','40',100,60,42)`);
  const date=pnlWindow(new Date()).end;
  let price=130,cost=80,fail=false,delay=false;
  const arrived=Promise.withResolvers<void>(),resume=Promise.withResolvers<void>();
  globalThis.fetch=async(input,opts)=>{
   const u=new URL(String(input));
   if(u.pathname.endsWith("/graphql")){
    const {query}=JSON.parse(String(opts?.body));
    assert.match(query,/^query /);
    if(query.includes("P5Projects"))return Response.json({data:{projectManagementProjects:{edges:[],pageInfo:{hasNextPage:false}}}});
    if(fail&&query.includes("JobBudget"))return Response.json({errors:[{}]});
    const amount=cost;
    if(delay){delay=false;arrived.resolve();await resume.promise}
    return Response.json({data:{businessPlanningBudget:{budgetId:"77",budgetType:"PROJECT",linkedEntityId:"81",syncToken:String(amount),state:"LOCKED",
      budgetDetailsPaginated:{edges:[{node:{sequenceId:"10",type:"ACCOUNT",accountId:"2",amount}}],totalCount:1,pageInfo:{hasNextPage:false}}}}});
   }
   assert.equal(opts?.method??"GET","GET");
   if(u.pathname.endsWith("/query")){
    const docs:Record<string,unknown[]>={
     Account:[{Id:"1",Name:"Checking",AccountType:"Bank",CurrentBalance:700},{Id:"2",Name:"Supplies",AccountType:"Expense"}],
     Customer:[{Id:"40",DisplayName:"Fixture",Active:true,IsProject:true,ProjectId:"81",ProjectBudgetRef:{value:"77"}}],
     Estimate:[{Id:"10",DocNumber:"10",TotalAmt:price,TxnDate:date,TxnStatus:"Accepted",ProjectRef:{value:"81"},CustomerRef:{value:"40"},
        Line:[{Id:"1",Amount:price,Description:"Materials",CostAmount:85}]}],
    };
    const type=u.searchParams.get("query")?.split(" ")[3]??"";
    return Response.json({QueryResponse:{[type]:docs[type]??[]}});
   }
   if(u.pathname.endsWith("/BalanceSheet"))return Response.json({Header:{EndPeriod:date,ReportBasis:"Accrual"},Rows:{Row:[{ColData:[{id:"1"},{value:"700"}]}]}});
   if(u.pathname.endsWith("/ProfitAndLoss"))return Response.json({Header:{ReportBasis:"Accrual"},Columns:{Column:[{}, {ColType:"Money",MetaData:[{Name:"StartDate",Value:date}]}]},
    Rows:{Row:["Income","GrossProfit","NetIncome"].map(group=>({group,Summary:{ColData:[{},{value:"20"}]}}))}});
   throw Error("Unexpected request");
  };
  const pull=await catchUpFinance();
  assert.equal(pull?.status,"succeeded",pull?.error);
  const settings=await loadFinanceSettings(),job=()=>loadProject(1,settings);
  const before=await job();
  assert.equal(before?.liveCost,true);assert.equal(before?.head.fundingBuffer,42);
  assert.equal(before?.result.revisedBudget,80);assert.equal(before?.result.revisedContract,130);
  assert.equal(before?.result.projectedGrossProfit,50);
  await setProjectAccess("test",true);
  await projectTick(true);const initial=await financeSyncEvidence();
  await projectTick(true);assert.equal((await financeSyncEvidence()).revision,initial.revision);
  cost=72.48;
  await projectTick(true);const changed=await financeSyncEvidence();
  assert.notEqual(changed.revision,initial.revision);
  assert.equal((await job())?.result.projectedGrossProfit,57.52);
  price=145;
  await db.exec("UPDATE qbo_sync_run SET finished_at=now()-interval '16 minutes'");
  assert.equal((await catchUpFinance())?.status,"succeeded");
  const sales=await job();
  assert.equal(sales?.result.revisedContract,145);assert.equal(sales?.result.estimateAtCompletion,72.48);
  assert.equal(sales?.result.projectedGrossProfit,72.52);
  assert.equal(sales?.head.contract,100);assert.equal(sales?.head.currentBudget,60);
  const link=await projectLink("40");
  delay=true;const slow=downloadBudget(link,"77");
  await arrived.promise;
  cost=65;await downloadBudget(link,"77");
  resume.resolve();await assert.rejects(slow,/changed/);
  assert.equal((await storedBudget(link))?.items[0].cost,6500);
  fail=true;
  await storeWebhookEvents([{realmId:"test",entityName:"Budget",entityId:"77",operation:"Update",lastUpdated:new Date().toISOString()}]);
  assert.equal((await processPendingWebhookEvents()).failed,1);
  assert.equal((await financeSyncEvidence()).pending,1);
  assert.equal((await job())?.liveCost,false);
  assert.equal((await storedBudget(link))?.items[0].cost,6500);
  fail=false;cost=63.82;
  assert.equal((await processPendingWebhookEvents()).processed,1);
  assert.equal((await financeSyncEvidence()).pending,0);
  assert.equal((await job())?.result.projectedGrossProfit,81.18);
  await db.exec("UPDATE p5_project SET etc_updated_at=now(),etc_amount=23");
  const manual=await job();
  assert.equal(manual?.liveCost,false);assert.equal(manual?.result.estimateAtCompletion,23);
  assert.equal(manual?.result.revisedBudget,63.82);assert.ok(manual?.head.etcUpdatedAt);
 }finally{
  globalThis.fetch=send;globalThis.__p5Pool=old;
  if(url===undefined)delete process.env.DATABASE_URL;else process.env.DATABASE_URL=url;
  if(oldKey===undefined)delete process.env.QBO_TOKEN_KEY;else process.env.QBO_TOKEN_KEY=oldKey;
  await db.close();
 }
});
