import {test} from "node:test";
import assert from "node:assert/strict";
import {PGlite} from "@electric-sql/pglite";
import {readFileSync} from "node:fs";
import {randomBytes} from "node:crypto";
import {projectBooks,allocate,type SalesDoc} from "../app/lib/finance/project-books.ts";
import {budgetItem,projectLink,storedBudget,downloadBudget} from "../app/lib/finance/qbo/project-budget.ts";
import {refreshProject} from "../app/lib/finance/qbo/project-refresh.ts";
import {encryptSecret} from "../app/lib/finance/crypto.ts";
import {loadFinanceSettings} from "../app/lib/finance/settings.ts";
import {loadProject,type CostRow} from "../app/lib/finance/dashboard.ts";
const rawLine=(id:string,Amount:number,CostAmount?:number)=>({Id:id,Description:"Work "+id,DetailType:"SalesItemLineDetail",Amount,CostAmount,SalesItemLineDetail:{ItemRef:{value:id},Qty:2,UnitPrice:Amount/2}});
const sold:SalesDoc={txn_type:"Estimate",qbo_id:"13",doc_number:"A",total:"100",balance:null,raw:{TxnStatus:"Accepted",ProjectRef:{value:"802"},Line:[rawLine("1",60,30),rawLine("2",40,20),{DetailType:"SubTotalLineDetail",Amount:100}]}};
const invoice:SalesDoc={txn_type:"Invoice",qbo_id:"27",doc_number:"B",total:"100",balance:"30",raw:{Line:[rawLine("1",60),rawLine("2",40)]}};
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
 const adjusted=projectBooks([sold,credit,{...invoice,balance:"0"}],[],[]);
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
  for(const m of ["001_init","003_finance","006_lender_draws","009_assets_subcontracts","034_finance_dashboard"])
   await db.exec(readFileSync(new URL("../migrations/"+m+".sql",import.meta.url),"utf8"));
  await db.exec(`INSERT INTO qbo_customer(qbo_id,display_name,raw,is_project) VALUES ('40','Fixture','{}',true);
   INSERT INTO p5_project (p5_id,name,division,project_type,contract_type,status,qbo_customer_id,contract_amount)
   VALUES ('A','Fixture','Boise Cabinet Co','Remodel','Fixed Price','Active','40',100)`);
  await db.query("INSERT INTO qbo_connection(realm_id,access_cipher,refresh_cipher,access_expires_at,refresh_expires_at) VALUES ('test',$1,'unused',now()+interval '1 hour',now()+interval '3 days')",[encryptSecret("sample")]);
  let pages=0,linked="802",locked=false;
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
   const request=JSON.parse(String(opts?.body));assert.ok(request.query.startsWith("query "));pages++;
   const more=!request.variables.page.after;
   return Response.json({data:{businessPlanningBudget:{budgetId:"777",linkedEntityId:linked,deleted:false,state:locked?"LOCKED":"DRAFT",budgetType:"PROJECT",syncToken:"1",
     budgetDetailsPaginated:{edges:[{node:{type:"ITEM",sequenceId:more?"1":"2",itemId:more?"1":"2",quantity:1,unitCost:more?40:25}}],totalCount:2,pageInfo:{hasNextPage:more,endCursor:"next"}}}}});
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
  linked="other";await assert.rejects(downloadBudget(l,"777"),/link/);
  assert.equal((await storedBudget(l))?.project,"802");
  assert.equal((await db.query("SELECT * FROM project_budget_line")).rows.length,0);
 }finally{
   globalThis.fetch=send;globalThis.__p5Pool=old;
   if(url===undefined)delete process.env.DATABASE_URL;else process.env.DATABASE_URL=url;
   if(oldKey===undefined)delete process.env.QBO_TOKEN_KEY;else process.env.QBO_TOKEN_KEY=oldKey;
   await db.close();
 }
});
