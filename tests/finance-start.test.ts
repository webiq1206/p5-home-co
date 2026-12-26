import {test} from "node:test";
import assert from "node:assert/strict";
import {PGlite} from "@electric-sql/pglite";
import {startingPlan,drawPosition} from "../app/admin/finance/cash-forecast/starting-plan.ts";
import {schema} from "../app/admin/finance/cash-forecast/store.ts";
import {monthlyBudget} from "../app/admin/finance/cash-forecast/cost-rules.ts";
const s={issued:"2030-12-18",asOf:"2030-12-22",each:35000,paid:2 as const,cleared:1,salt:"fixture",
  start:"2031-01-01",annual:9000001,employer:200,ads:100,social:400,fuel:1900007,insurance:12345,subscriptions:12849,
  accounting:700,vehicleStart:"2031-03-23",trucks:123,commercial:45,renewalStart:"2031-11-15",renewal:864,goal:1234,contribution:22};
test("private plan validates, spreads cents over twelve months, keeps later expenses separate",()=>{
  const b=schema.parse(startingPlan(s));
  assert.equal(b.budget?.payday,"2031-01-31");
  assert.equal(b.base.entries.find(v=>v.id==="truck-payments")?.date,s.vehicleStart);
  for(const [kind,total] of [["Owner pay",s.annual],["Vehicle",s.fuel]] as const){
   const year=Array.from({length:12},(_,i)=>monthlyBudget(b.budget!,"2031-"+String(i+1).padStart(2,"0")).find(v=>v.kind===kind)!.amount);
   assert.equal(year.reduce((n,x)=>n+x,0),total);
  }
});
test("only matching posted checking draws release the hold, independent of reported clearance",async()=>{
 const db=new PGlite(),previous=globalThis.__p5Pool,env=process.env.DATABASE_URL;
 try{
   process.env.DATABASE_URL="postgres://isolated";
   globalThis.__p5Pool={query:(sql:string,args?:unknown[])=>db.query(sql,args)} as unknown as typeof previous;
   await db.exec(`CREATE TABLE finance_audit(id int,action text,object_kind text,object_id text,next jsonb);
     CREATE TABLE qbo_txn(qbo_id text,raw jsonb,txn_type text,txn_date date,total numeric,synced_at timestamptz DEFAULT now());
     CREATE TABLE qbo_account(qbo_id text,name text,account_type text,sub_type text,synced_at timestamptz DEFAULT now());
     INSERT INTO qbo_account VALUES ('1','Test bank','Bank','Checking'),('2','Owner draws','Equity','Equity'),('3','Fuel','Expense','Expense');`);
   const warn:string[]=[];
   const read=()=>drawPosition(s,s.asOf,warn);
   const add=async(id:string,acct:string,who="")=>{
     const raw={EntityRef:{name:who},AccountRef:{value:"1"},Line:[{AccountBasedExpenseLineDetail:{AccountRef:{value:acct}}}]};
     await db.query("INSERT INTO qbo_txn VALUES ($1,$2::jsonb,'Purchase',$3,$4)",[id,JSON.stringify(raw),s.issued,s.each/100]);
   };
   await add("5","3");
   assert.deepEqual(await read(),{date:s.issued,total:70000,remaining:70000,cleared:35000});
   await add("6","2");
   assert.equal((await read())?.remaining,70000,"an unidentified owner does not release either hold");
   await db.exec("DELETE FROM qbo_txn WHERE qbo_id='6'");
   await add("6","2","Nick");
   assert.equal((await read())?.remaining,35000);
   await add("7","2","Nick");
   assert.equal((await read())?.remaining,70000,"two charges to one owner require investigation");
   await db.exec("DELETE FROM qbo_txn WHERE qbo_id='7'");
   await add("7","2","Brost");
   assert.equal((await read())?.remaining,0);
   await add("8","2");
   assert.equal((await read())?.remaining,70000);
   assert.ok(warn.some(w=>w.includes("Too many")));
 }finally{
    globalThis.__p5Pool=previous;
    if(env===undefined)delete process.env.DATABASE_URL;else process.env.DATABASE_URL=env;
    await db.close();
 }
});
