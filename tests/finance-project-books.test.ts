import {test} from "node:test";
import assert from "node:assert/strict";
import {PGlite} from "@electric-sql/pglite";
import {readFileSync} from "node:fs";
import {randomBytes} from "node:crypto";
import {projectBooks,allocate,type SalesDoc} from "../app/lib/finance/project-books.ts";
import {budgetItem,projectLink,storedBudget,downloadBudget} from "../app/lib/finance/qbo/project-budget.ts";
import {directoryPairs,projectTick,setProjectAccess,projectStatus} from "../app/lib/finance/qbo/project-directory.ts";
import {refreshProject} from "../app/lib/finance/qbo/project-refresh.ts";
import {encryptSecret} from "../app/lib/finance/crypto.ts";
import {loadFinanceSettings} from "../app/lib/finance/settings.ts";
import {loadProject,type CostRow} from "../app/lib/finance/dashboard.ts";
const rawLine=(id:string,Amount:number,CostAmount?:number)=>({Id:id,Description:"Work "+id,DetailType:"SalesItemLineDetail",Amount,CostAmount,SalesItemLineDetail:{ItemRef:{value:id},Qty:2,UnitPrice:Amount/2}});
const sold:SalesDoc={txn_type:"Estimate",qbo_id:"13",doc_number:"A",total:"100",balance:null,raw:{TxnStatus:"Accepted",ProjectRef:{value:"802"},Line:[rawLine("1",60,30),rawLine("2",40,20),{DetailType:"SubTotalLineDetail",Amount:100}]}};
const invoice:SalesDoc={txn_type:"Invoice",qbo_id:"27",doc_number:"B",total:"100",balance:"30",raw:{Deposit:70,Line:[rawLine("1",60),rawLine("2",40)]}};
test("distinct prices, proportional receipts, explicit costs, open orders and projected margin",()=>{
 const cost={itemId:"1",actual:36,paid:35,unpaid:1,committed:4,match:{lineId:null}} as unknown as CostRow;
 const r=projectBooks([sold,invoice],[cost],[]);
 assert.equal(r.price,10000);assert.equal(r.budget,5000);assert.equal(r.received,7000);assert.equal(r.outstanding,3000);
 assert.equal(r.lines.length,2);assert.equal(r.lines[0].collected,4200);assert.equal(r.lines[0].open,1800);assert.equal(r.lines[0].actual,3600);
 assert.ok(r.lines[0].allocated);assert.equal(r.projected,6000);assert.equal(r.lines[1].projection,2000);
 assert.equal(projectBooks([sold],[cost],[],null,true).lines[1].projection,0);
 assert.equal(allocate([1,1,1,-1],2,1).reduce((a,b)=>a+b),1);
});
test("no margin on blank or all-zero costs, pending changes, or duplicate billing on draws",()=>{
 const missing={...sold,raw:{...sold.raw,Line:[rawLine("1",60,0),rawLine("2",40)]}};
 const pending={...sold,raw:{...sold.raw,TxnStatus:"Pending"}};
 const draw={...invoice,raw:{Line:[rawLine("89",100)]}};
 const r=projectBooks([missing,pending,draw],[],[]);
 assert.equal(r.lines[0].cost,null);assert.equal(r.projected,null);assert.equal(r.price,10000);
 assert.equal(r.unmatched,1);assert.equal(r.lines[2].price,null);assert.equal(r.quotes.length,1);
 assert.equal(r.lines.reduce((s,x)=>s+x.billed,0),10000);
 const credit={...invoice,qbo_id:"c",txn_type:"CreditMemo",total:"30",balance:"0",raw:{Line:[rawLine("1",30)]}};
 const adjusted=projectBooks([sold,credit,{...invoice,raw:{Line:invoice.raw.Line},balance:"0"}],[],[]);
 assert.equal(adjusted.credits,3000);assert.equal(adjusted.received,0);
});
test("budget detail never adds subtotal or classifies unknown account amounts as costs",()=>{
 assert.equal(budgetItem({sequenceId:"s",type:"TOTAL",amount:400}),null);
 assert.equal(budgetItem({sequenceId:"1",type:"ITEM",amount:90,unitCost:14,quantity:3},"Income")?.cost,4200);
 assert.equal(budgetItem({sequenceId:"2",type:"ACCOUNT",amount:90})?.cost,null);
 assert.equal(budgetItem({sequenceId:"3",type:"ACCOUNT",amount:12},"Expense")?.cost,1200);
});
test("read-only project refresh, identity checks, pagination, lock state and read-through into P5",async()=>{
 const db=new PGlite(),old=globalThis.__p5Pool,url=process.env.DATABASE_URL,oldKey=process.env.QBO_TOKEN_KEY,send=globalThis.fetch;
 try{
  process.env.DATABASE_URL="postgres://isolated";process.env.QBO_TOKEN_KEY=randomBytes(32).toString("base64");
  const pool={query:(sql:string,args?:unknown[])=>db.query(sql,args),connect:async()=>({...pool,release(){}})};
  globalThis.__p5Pool=pool as unknown as typeof old;
  for(const m of ["001_init","003_finance","005_webhooks","006_lender_draws","009_assets_subcontracts","034_finance_dashboard"])
   await db.exec(readFileSync(new URL("../migrations/"+m+".sql",import.meta.url),"utf8"));
  await db.exec(`INSERT INTO qbo_customer(qbo_id,display_name,raw,is_project) VALUES ('40','Fixture','{}',true);
   INSERT INTO p5_project (p5_id,name,division,project_type,contract_type,status,qbo_customer_id,contract_amount)
   VALUES ('A','Fixture','Boise Cabinet Co','Remodel','Fixed Price','Active','40',100)`);
  await db.query("INSERT INTO qbo_connection(realm_id,access_cipher,refresh_cipher,access_expires_at,refresh_expires_at) VALUES ('test',$1,'unused',now()+interval '1 hour',now()+interval '3 days')",[encryptSecret("sample")]);
  let pages=0,linked="802",locked=false,unitCost=40;
  globalThis.fetch=async(input,opts)=>{
   const u=new URL(String(input));
   if(u.pathname.endsWith("/query")){
    assert.equal(opts?.method??"GET","GET");
    const type=u.searchParams.get("query")?.split(" ")[3]??"";
    const source=type==="Estimate"?sold:type==="Invoice"?invoice:null;
    const rows=source?[{...source.raw,Id:source.qbo_id,TotalAmt:100,Balance:30,CustomerRef:{value:"40"},TxnDate:"2026-01-01"}]:[];
    return Response.json({QueryResponse:{[type]:rows}});
   }
   assert.equal(u.pathname,"/graphql");
   const request=JSON.parse(String(opts?.body));assert.ok(request.query.startsWith("query "));
   if(request.query.includes("P5Projects"))return Response.json({data:{projectManagementProjects:{edges:[{node:{id:"802",name:"Fixture",customer:{id:"7"}}}],pageInfo:{hasNextPage:false}}}});
   pages++;
   const more=!request.variables.page.after;
   return Response.json({data:{businessPlanningBudget:{budgetId:"777",linkedEntityId:linked,deleted:false,state:locked?"LOCKED":"DRAFT",budgetType:"PROJECT",syncToken:"1",
     budgetDetailsPaginated:{edges:[{node:{type:"ITEM",sequenceId:more?"1":"2",itemId:more?"1":"2",quantity:1,unitCost:more?unitCost:25}}],totalCount:2,pageInfo:{hasNextPage:more,endCursor:"next"}}}}});
  };
  assert.equal((await refreshProject(1)).count,2);
  assert.equal((await db.query("SELECT * FROM qbo_txn_line")).rows.length,4);
  const l=await projectLink("40");assert.equal(l.project,"802");
  const settings=await loadFinanceSettings();
  const first=await loadProject(1,settings);assert.equal(first?.result.revisedBudget,50);
  assert.equal(first?.books?.lines[0].collected,4200);
  await downloadBudget(l,"777");assert.equal(pages,2);
  assert.equal((await loadProject(1,settings))?.result.revisedBudget,50);
  locked=true;await downloadBudget(l,"777");
  assert.equal((await loadProject(1,settings))?.result.revisedBudget,65);
  await projectTick();
  assert.equal(pages,4);
  await setProjectAccess("test",true);
  await projectTick();
  assert.equal(pages,6);assert.ok((await projectStatus())?.directory);
  await projectTick();assert.equal(pages,6);
  linked="other";await assert.rejects(downloadBudget(l,"777"),/link/);
  assert.equal((await storedBudget(l))?.project,"802");
  assert.equal((await db.query("SELECT * FROM project_budget_line")).rows.length,0);
  // Existing registry, worksheet and initial contract must not shadow subsequent imports.
  await db.exec(`UPDATE p5_project SET contract_amount=90,current_budget=71,original_budget=68;
    INSERT INTO project_budget_line (project_id,title,price,original_cost,revised_cost) VALUES (1,'Work 1',90,68,71)`);
  const revised=await loadProject(1,settings);
  assert.equal(revised?.result.revisedContract,100);
  assert.equal(revised?.result.revisedBudget,65);
  assert.equal(revised?.result.originalBudget,68);
  linked="802";unitCost=55;await downloadBudget(l,"777");
  const again=await loadProject(1,settings);
  assert.equal(again?.result.revisedBudget,80);
  assert.equal(again?.result.estimateAtCompletion,80);
  assert.equal(again?.result.revisedContract,100);
  assert.equal(again?.head.contract,90);
  assert.equal(again?.lines[0].budget,71);
 }finally{
   globalThis.fetch=send;globalThis.__p5Pool=old;
   if(url===undefined)delete process.env.DATABASE_URL;else process.env.DATABASE_URL=url;
   if(oldKey===undefined)delete process.env.QBO_TOKEN_KEY;else process.env.QBO_TOKEN_KEY=oldKey;
   await db.close();
 }
});

test("deposits, partial cash with credits, and settlements without traceable receipts stay distinct",()=>{
 const receipt:SalesDoc={...invoice,txn_type:"Payment",qbo_id:"88",total:"60",raw:{UnappliedAmt:10,Line:[{Amount:70,LinkedTxn:[{TxnType:"Invoice",TxnId:"27"}]}]}};
 const settled={...invoice,raw:{Line:invoice.raw.Line}};
 const result=projectBooks([sold,settled,receipt],[],[]);
 assert.equal(result.received,5000);assert.equal(result.unapplied,1000);assert.equal(result.outstanding,3000);
 assert.equal(projectBooks([sold,settled],[],[]).received,0);
 assert.equal(projectBooks([sold,invoice],[],[]).deposits,7000);
 assert.equal(projectBooks([sold,invoice,receipt],[],[]).received,7000);
});
test("a separate locked expense account informs the job total without inventing line allocations",()=>{
 const result=projectBooks([sold],[],[],{id:"9",project:"802",updated:new Date().toISOString(),state:"LOCKED",
   items:[{label:"General expense",key:"budget:0",account:"2",item:"",cost:8000,price:null}]});
 assert.equal(result.budget,8000);assert.equal(result.projected,8000);assert.equal(result.price,10000);
});

test("only unique jobs under the same QuickBooks customer can acquire a directory link",()=>{
 const customer={qbo_id:"40",parent_qbo_id:"19",display_name:"Fixtures"};
 const project={id:"8400",name:"Fixtures",customer:{id:"19"}};
 assert.deepEqual(directoryPairs([customer],[project]),{"40":"8400"});
 assert.deepEqual(directoryPairs([customer],[project,{...project,id:"8401"}]),{});
 assert.deepEqual(directoryPairs([customer],[{...project,customer:{id:"5"}}]),{});
 assert.deepEqual(directoryPairs([customer],[{...project,deleted:true}]),{});
});

test("manual line matches move a draw and a cost once and stop applying after source changes",()=>{
 const draw={...invoice,raw:{Line:[rawLine("300",100)],Deposit:70}};
 const cost={key:"bill:88:1",amount:21,paid:21,unpaid:0,committed:0,match:{lineId:null}} as unknown as CostRow;
 const base=projectBooks([sold,draw],[cost],[]);
 assert.equal(base.review.length,2);
 const choices=Object.fromEntries(base.review.map(v=>[v.key,base.targets[0].key]));
 const picked=projectBooks([sold,draw],[cost],[],null,false,choices);
 assert.equal(picked.unmatched,0);assert.equal(picked.loose.length,0);assert.equal(picked.lines[0].collected,7000);
 assert.equal(picked.lines[0].actual,2100);assert.equal(picked.billed,base.billed);
 const edited=projectBooks([sold,draw],[{...cost,amount:22,paid:22}],[],null,false,choices);
 assert.equal(edited.loose.length,1);assert.equal(edited.unmatched,0);
});

test("project costing preserves unit precision, estimate markup and division subtotals when a locked budget replaces the cost",()=>{
 const doc:SalesDoc={...sold,raw:{...sold.raw,TotalCostAmount:60,Line:[{DetailType:"GroupLineDetail",GroupLineDetail:{Line:[
   {...rawLine("1",55),SalesItemLineDetail:{Qty:3,UnitCostPrice:"10.001",ItemRef:{value:"a",name:"Div 03 Site Work"},MarkupInfo:{Percent:"83.33"}}},
   {...rawLine("2",45,30),SalesItemLineDetail:{Qty:1,UnitCostPrice:30,ItemRef:{value:"b",name:"Div 03 Site Work"}}}
 ]}}]}};
 const result=projectBooks([doc],[],[]);
 assert.equal(result.complete,true);assert.equal(result.budget,6000);
 assert.equal(result.lines[0].reportedMarkup,83.33);assert.equal(result.lines[0].estimateUnit,10.001);
 assert.equal(result.divisions.length,1);assert.equal(result.divisions[0].cost,6000);
 assert.equal(result.divisions[0].price,10000);assert.equal(result.divisions[0].division,"03");
 const items=["a","b"].map((itemId,i)=>budgetItem({sequenceId:String(i),type:"ITEM",itemId,quantity:2,unitCost:20})!);
 const revised=projectBooks([doc],[],[],{id:"7",project:"802",state:"LOCKED",items,updated:new Date().toISOString()});
 assert.equal(revised.budget,8000);assert.equal(revised.lines[0].estimateCost,3000);
 assert.equal(revised.lines[0].budgetUnit,20);assert.equal(revised.divisions[0].cost,8000);
 assert.equal(revised.projected,8000);
});
test("a markup, a client price, missing cost fields and mismatched totals cannot create a job margin",()=>{
 const line={...rawLine("1",100),SalesItemLineDetail:{Qty:1,UnitPrice:100,MarkupInfo:{Percent:25}}};
 for(const [Line,TotalCostAmount] of [
   [[line],undefined],[[line],80],[[{...line,CostAmount:55}],85],
   [[{...line,CostAmount:55,SalesItemLineDetail:{...line.SalesItemLineDetail,UnitCostPrice:65}}],55]
 ] as const){
  const detail=projectBooks([{...sold,raw:{...sold.raw,Line:[...Line],TotalCostAmount}}],[],[]);
  assert.equal(detail.complete,false);assert.equal(detail.projected,null);
 }
});
test("the by-ID fallback fills only missing cost fields on the identical estimate revision",async()=>{
 const {estimateDetail}=await import("../app/lib/finance/qbo/estimate-detail.ts");
 const db=new PGlite(),old=globalThis.__p5Pool,url=process.env.DATABASE_URL,oldKey=process.env.QBO_TOKEN_KEY,send=globalThis.fetch;
 try{
  process.env.DATABASE_URL="postgres://isolated";process.env.QBO_TOKEN_KEY=randomBytes(32).toString("base64");
  globalThis.__p5Pool={query:(sql:string,args?:unknown[])=>db.query(sql,args)} as unknown as typeof old;
  for(const m of ["001_init","003_finance"])await db.exec(readFileSync(new URL("../migrations/"+m+".sql",import.meta.url),"utf8"));
  await db.query("INSERT INTO qbo_connection(realm_id,access_cipher,refresh_cipher,access_expires_at,refresh_expires_at) VALUES ('test',$1,'unused',now()+interval '1 hour',now()+interval '3 days')",[encryptSecret("sample")]);
  const line=rawLine("1",100);
  const list={Id:"12",SyncToken:"5",CustomerRef:{value:"40"},ProjectRef:{value:"802"},TxnStatus:"Accepted",TotalAmt:100,Line:[line]};
  const detail={...list,TotalCostAmount:80,Line:[{...line,Description:"different",CostAmount:80,SalesItemLineDetail:{...line.SalesItemLineDetail,MarkupInfo:{Percent:25},UnitCostPrice:40}}]};
  let served:unknown=detail,method="",path="";
  globalThis.fetch=async(input,opts)=>{method=opts?.method??"";path=new URL(String(input)).pathname;return Response.json({Estimate:served})};
  const enriched=await estimateDetail(list);
  assert.equal(method,"GET");assert.ok(path.endsWith("/estimate/12"));
  assert.equal(enriched.Line[0].Description,line.Description);assert.equal(enriched.Line[0].CostAmount,80);
  assert.equal(line.CostAmount,undefined);
  assert.equal(projectBooks([{...sold,raw:enriched}],[],[]).lines[0].reportedMarkup,25);
  for(const changed of [{SyncToken:"6"},{ProjectRef:{value:"999"}},{CustomerRef:{value:"2"}},{TotalAmt:200},{Line:[rawLine("2",100,10)]}]){
    served={...detail,...changed};assert.equal(await estimateDetail(list),list);
  }
  globalThis.fetch=async()=>Response.json({}, {status:403});
  assert.equal(await estimateDetail(list),list);
 }finally{
   globalThis.fetch=send;globalThis.__p5Pool=old;
   if(url===undefined)delete process.env.DATABASE_URL;else process.env.DATABASE_URL=url;
   if(oldKey===undefined)delete process.env.QBO_TOKEN_KEY;else process.env.QBO_TOKEN_KEY=oldKey;
   await db.close();
 }
});
test("a partial locked budget cannot silently combine unrelated estimate and budget costs",()=>{
 const budget={id:"6",project:"802",updated:new Date().toISOString(),state:"LOCKED",
  items:[budgetItem({sequenceId:"1",type:"ITEM",itemId:"1",quantity:1,unitCost:20})!,
    budgetItem({sequenceId:"2",type:"ACCOUNT",amount:100})!]};
 const result=projectBooks([sold],[],[],budget);
 assert.equal(result.complete,false);assert.equal(result.projected,null);assert.equal(result.lines[0].cost,3000);
});

test("recover an overwritten Projects flag by reading the directory, isolate restrictions, keep later grants and reject stale callbacks",async()=>{
 const {completeConnection,existingProjectsAccess,buildAuthorizeUrl}=await import("../app/lib/finance/qbo/oauth.ts");
 const db=new PGlite(),prev=globalThis.__p5Pool,send=globalThis.fetch;
 const settings={DATABASE_URL:"postgres://isolated",QBO_TOKEN_KEY:randomBytes(32).toString("base64"),
   QBO_CLIENT_ID:"sample",QBO_CLIENT_SECRET:"fixture",QBO_ENV:"production"};
 const prior=Object.fromEntries(Object.keys(settings).map(k=>[k,process.env[k]]));
 try{
   Object.assign(process.env,settings);
   const pool={query:(sql:string,args?:unknown[])=>db.query(sql,args),connect:async()=>({...pool,release(){}})};
   globalThis.__p5Pool=pool as unknown as typeof prev;
   for(const name of ["001_init","003_finance","005_webhooks","006_lender_draws","009_assets_subcontracts","034_finance_dashboard"])
     await db.exec(readFileSync(new URL("../migrations/"+name+".sql",import.meta.url),"utf8"));
   await db.query("INSERT INTO qbo_connection(realm_id,access_cipher,refresh_cipher,access_expires_at,refresh_expires_at) VALUES ('test',$1,'unused',now()+interval '1 hour',now()+interval '3 days')",[encryptSecret("sample")]);
   await setProjectAccess("test",false);
   let outcome="scope",reads=0,exchanges=0;
   globalThis.fetch=async(input,opts)=>{
     const url=new URL(String(input));
     if(url.pathname.includes("openid_configuration"))return Response.json({authorization_endpoint:"https://test.invalid/auth",token_endpoint:"https://test.invalid/token"});
     if(url.hostname==="test.invalid"){
       exchanges++;
       if(outcome==="exchange")return Response.json({error:"invalid_grant"},{status:400});
       return Response.json({access_token:"new",refresh_token:"rotated",expires_in:3600,x_refresh_token_expires_in:8640000});
     }
     assert.equal(url.pathname,"/graphql");assert.equal(opts?.method,"POST");
     const body=JSON.parse(String(opts?.body));
     assert.match(body.query,/^query P5Projects/);assert.match(body.query,/edges\{node\{/);
     reads++;
     if(outcome==="session")return Response.json({errors:[{message:"Unauthorized"}]},{status:401});
     if(outcome==="scope")return Response.json({errors:[{message:"insufficient_scope sensitive sample"}]},{status:403});
     if(outcome==="query")return Response.json({errors:[{message:"Cannot query field, sensitive sample"}]});
     if(outcome==="outage")return Response.json({errors:[{message:"forbidden"}]},{status:503});
     const more=body.variables.after==null;
     if(!more)assert.equal(body.variables.after,"second");
     return Response.json({data:{projectManagementProjects:{edges:more?[{node:{id:"42",name:"Test",customer:{id:"7"}}}]:[],
       pageInfo:{hasNextPage:more,endCursor:more?"second":null}}}});
   };
   await projectTick();assert.equal(reads,0);
   await projectTick(false,"legacy");assert.equal(reads,1);
   assert.equal((await projectStatus())?.reason,"scope");assert.equal(await existingProjectsAccess(),false);
   await projectTick(false,"legacy");assert.equal(reads,1);
   const info=await db.query("SELECT raw FROM qbo_report WHERE report_key='project-poll:test'");
   assert.ok(!JSON.stringify(info.rows).includes("sensitive"));
   outcome="ok";
   await projectTick(true,"admin");
   assert.equal(reads,3);assert.equal(exchanges,0);
   assert.equal((await projectStatus())?.authorized,true);assert.equal(await existingProjectsAccess(),true);
   const cb="https://test.invalid/callback";
   const auth=await buildAuthorizeUrl(cb,await existingProjectsAccess());
   assert.equal(new URL(auth.url).searchParams.get("scope"),"com.intuit.quickbooks.accounting project-management.project");
   await assert.rejects(completeConnection("old","test",cb,null,false),/superseded/);
   await assert.rejects(completeConnection("bad","another",cb,null,true),/company/);
   await assert.rejects(completeConnection("old","another",cb,null,false),/company/);
   assert.equal(exchanges,0);
   outcome="exchange";await assert.rejects(completeConnection("code","test",cb,null,true),/declined/);
   assert.equal((await projectStatus())?.authorized,true);
   outcome="ok";await completeConnection("code","test",cb,null,true);
   assert.equal((await projectStatus())?.authorized,false);
   assert.equal((await projectStatus())?.requested,true);
   assert.equal(await existingProjectsAccess(),true);
   await projectTick(true);assert.equal((await projectStatus())?.authorized,true);
   outcome="query";await projectTick(true);
   assert.equal((await projectStatus())?.reason,"query");
   assert.equal((await projectStatus())?.authorized,true);
   outcome="outage";await projectTick(true);
   assert.equal((await projectStatus())?.reason,"provider");
   assert.equal(await existingProjectsAccess(),true);
   assert.equal(exchanges,2);
   outcome="session";const before=reads;await projectTick(true,"admin");
   assert.equal((await projectStatus())?.reason,"session");
   assert.equal(reads,before+2);assert.equal(exchanges,3);
   assert.equal(await existingProjectsAccess(),true);

 }finally{
   globalThis.fetch=send;globalThis.__p5Pool=prev;
   for(const [k,v] of Object.entries(prior)){if(v===undefined)delete process.env[k];else process.env[k]=v}
   await db.close();
 }
});
