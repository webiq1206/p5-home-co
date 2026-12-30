import {test} from "node:test";
import assert from "node:assert/strict";
import {PGlite} from "@electric-sql/pglite";
import {readFileSync} from "node:fs";
import {randomBytes} from "node:crypto";
import {encryptSecret} from "../app/lib/finance/crypto.ts";
import {catchUpFinance,financeSyncEvidence} from "../app/lib/finance/qbo/recovery.ts";
import {refreshForecastMirror} from "../app/lib/finance/qbo/sync.ts";
import {storeWebhookEvents,processPendingWebhookEvents} from "../app/lib/finance/qbo/webhook.ts";
import {qboWrite,unresolvedWrites} from "../app/lib/finance/qbo/write.ts";
import {pnlWindow} from "../app/lib/finance/qbo/reports.ts";
import {syncBalance} from "../app/lib/finance/qbo/balance.ts";
import {qboQueryAll} from "../app/lib/finance/qbo/client.ts";

test("Boise midnight determines both report windows",()=>{
  assert.deepEqual(pnlWindow(new Date("2027-01-01T05:00:00Z")),{start:"2025-12-01",end:"2026-12-31"});
});

test("scheduled recovery, alerts, webhook replay and ambiguous saves use an isolated database",async t=>{
  const db=new PGlite(),old=globalThis.__p5Pool,send=globalThis.fetch;
  const prior={DATABASE_URL:process.env.DATABASE_URL,QBO_TOKEN_KEY:process.env.QBO_TOKEN_KEY};
  try{
    process.env.DATABASE_URL="postgres://isolated";
    process.env.QBO_TOKEN_KEY=randomBytes(32).toString("base64");
    const pool={query:(sql:string,args?:unknown[])=>db.query(sql,args),connect:async()=>({...pool,release(){}})};
    globalThis.__p5Pool=pool as unknown as typeof old;
    for(const migration of ["001_init","003_finance","040_qbo_receipts","005_webhooks","006_lender_draws","008_qbo_writes","009_assets_subcontracts","024_scope_platform","034_finance_dashboard"])
      await db.exec(readFileSync(new URL("../migrations/"+migration+".sql",import.meta.url),"utf8"));
    await db.query("INSERT INTO qbo_connection(realm_id,access_cipher,refresh_cipher,access_expires_at,refresh_expires_at) VALUES('test',$1,'unused',now()+interval '1 hour',now()+interval '3 days')",[encryptSecret("sample")]);
    const date=pnlWindow(new Date()).end;
    const docs:Record<string,{Id:string;[s:string]:unknown}[]>={
      Account:[{Id:"1",Name:"Checking",AccountType:"Bank",CurrentBalance:700}],
      Vendor:[{Id:"1",DisplayName:"Example"}],
      Bill:[{Id:"99",TotalAmt:300,TxnDate:date,SyncToken:"4"}]
    };
    let fault="",removed=false,posts=0,reads=0;
    const requests:string[]=[],sheets:URL[]=[];
    const held={Id:"50",DisplayName:"Staff",SyncToken:"0"};
    const event=(entityName:string,entityId:string,operation="Update")=>({realmId:"test",entityName,entityId,operation,lastUpdated:"2026-11-02T11:00:00Z"});
    globalThis.fetch=async (url,opts)=>{
      const u=new URL(String(url));
      if(opts?.method==="POST"){
        posts++;
        requests.push(u.searchParams.get("requestid")??"");
        if(fault==="duplicate")return Response.json({Fault:{type:"ValidationFault",Error:[{code:"6240"}]}},{status:400});
        if(fault==="timeout")throw Error("Lost response");
        if(fault==="503")return new Response("retry",{status:503});
        return Response.json({Customer:fault==="corrected"?{...held,DisplayName:"Staff (2)"}:held});
      }
      reads++;
      if(u.pathname.endsWith("/customer/50"))return Response.json({Customer:fault==="mismatch"?{...held,DisplayName:"Wrong"}:fault==="corrected"?{...held,DisplayName:"Staff (2)"}:held});
      if(u.pathname.endsWith("/query")){
        const sql=u.searchParams.get("query")??"",type=sql.split(" ")[3],id=sql.match(/Id = '(\d+)'/)?.[1];
        if(type===fault)return Response.json({Fault:{}});
        if(type==="Item"){
          const first=sql.includes("STARTPOSITION 1 ");
          return Response.json({QueryResponse:{startPosition:first?1:1001,Item:Array.from({length:first?1000:1},(_,k)=>({Id:String(first?k:1000)}))}});
        }
        if(fault==="overlap"&&id==="99"){
          fault="";
          await storeWebhookEvents([{...event("Bill","99"),lastUpdated:"2026-11-03T11:00:00Z"}]);
        }
        return Response.json({QueryResponse:{[type]:(docs[type]??[]).filter(r=>!id||r.Id===id)}});
      }
      if(u.pathname.endsWith("/cdc"))return Response.json({CDCResponse:[{QueryResponse:[{
        Bill:removed?[{Id:"99",status:"Deleted"}]:[],Estimate:[{Id:"199",status:"Deleted"}]
      }]}]});
      if(u.pathname.endsWith("/BalanceSheet")){
        sheets.push(u);
        if(fault==="provider")return new Response("sensitive message",{status:400});
        return Response.json({Header:{EndPeriod:fault==="date"?"2000-01-01":u.searchParams.get("end_date"),
          ReportBasis:fault==="cash"?"Cash":"Accrual"},Rows:{Row:fault==="empty"?[]:[{ColData:[{id:"1"},{value:"700"}]}]}});
      }
      if(u.pathname.endsWith("/ProfitAndLoss"))
        return Response.json({Header:{ReportBasis:fault==="basis"?"Cash":"Accrual"},Columns:{Column:[{}, {ColType:"Money",MetaData:[{Name:"StartDate",Value:date}]}]},
          Rows:{Row:["Income","GrossProfit","NetIncome"].map(group=>({group,Summary:{ColData:[{},{value:"20"}]}}))}});
      throw Error("Unexpected provider call");
    };
    const age=()=>db.exec("UPDATE qbo_sync_run SET finished_at=now()-interval '2 minutes'");
    await t.test("balance and profit windows roll together at Boise midnight and reject incomplete reports",async()=>{
      const writes:string[]=[],problems:string[]=[];
      const check=(when:string)=>syncBalance(new Date(when),async(_,args)=>writes.push(String(args[0])),"test",r=>problems.push(r));
      for(const [stamp,expected] of [["2026-12-26T06:59:59Z","2026-12-25"],["2026-12-26T07:00:00Z","2026-12-26"],
          ["2027-01-01T07:00:00Z","2027-01-01"],["2027-06-01T06:00:00Z","2027-06-01"]]){
        assert.equal(await check(stamp),1);
        const q=sheets.at(-1)!.searchParams;
        assert.equal(q.get("start_date"),pnlWindow(new Date(stamp)).start);
        assert.equal(q.get("end_date"),expected);
        assert.equal(q.get("accounting_method"),"Accrual");
        assert.equal(writes.at(-1),expected);
      }
      for(fault of ["date","cash","empty","provider"])assert.equal(await check("2026-12-26T07:00:00Z"),0);
      assert.deepEqual(problems,["wrong date","wrong accounting basis","no account balances","report unavailable"]);
      assert.equal(writes.length,4);
      fault="";
    });
    const bill=async()=>(await db.query("SELECT total FROM qbo_txn WHERE txn_type='Bill' AND qbo_id='99'")).rows[0]?.total;
    await t.test("full pull, short throttle and a 1,001 row result",async()=>{
      assert.equal((await qboQueryAll("Item")).length,1001);
      assert.equal((await catchUpFinance())?.status,"succeeded");
      const count=reads;
      assert.equal(await catchUpFinance(),null);
      assert.equal(reads,count);
      const state=await financeSyncEvidence();
      assert.deepEqual(state.problems,[]);
      assert.equal(state.verifiedAt.budgets,null);
      assert.equal((await financeSyncEvidence()).revision,state.revision);
      assert.equal((await db.query("SELECT id FROM vendor_profile")).rows.length,0);
      assert.equal(Number(await bill()),300);
    });
    await t.test("a running lease blocks manual and scheduled overlap",async()=>{
      const lease=(await db.query("INSERT INTO qbo_sync_run(trigger) VALUES('manual') RETURNING id")).rows[0];
      const count=reads;
      assert.equal(await catchUpFinance(),null);
      assert.equal((await refreshForecastMirror()).status,"failed");
      assert.equal(count,reads);
      assert.ok((await financeSyncEvidence()).problems.length);
      await db.query("DELETE FROM qbo_sync_run WHERE id=$1",[lease.id]);
    });
    await t.test("mismatched reports and unavailable hours retain last verified rows",async()=>{
      await age();
      docs.Bill[0].TotalAmt=500;
      for(fault of ["basis","date","TimeActivity"]){
        assert.equal((await refreshForecastMirror()).status,"failed");
        assert.equal(Number(await bill()),300);
        assert.ok((await financeSyncEvidence()).problems.length);
      }
      fault="";
      assert.equal((await refreshForecastMirror()).status,"succeeded");
      assert.equal(Number(await bill()),500);
    });
    await t.test("scheduled catch-up bypasses throttle for new changes without running vendor workflow",async()=>{
      await age();
      await storeWebhookEvents([event("Vendor","1"),event("Account","1")]);
      assert.equal((await financeSyncEvidence()).pending,2);
      assert.equal((await catchUpFinance())?.counts.Recovered,1);
      assert.equal((await financeSyncEvidence()).pending,1);
      assert.equal((await db.query("SELECT id FROM vendor_profile")).rows.length,0);
      assert.equal(posts,0);
      // Only the ordinary worker may consume Vendor and run its hook.
      assert.deepEqual(await processPendingWebhookEvents(),{processed:1,failed:0});
      assert.equal((await db.query("SELECT id FROM vendor_profile")).rows.length,1);
      assert.equal((await financeSyncEvidence()).pending,0);
    });
    await t.test("manual updates confirm only proven changes and describe any unresolved items without exposing records",async()=>{
      await age();
      assert.equal(await storeWebhookEvents([{...event("Account","1"),lastUpdated:"2026-11-04T11:00:00Z"},
        event("Bill","99","Delete"),event("Vendor","1","Create")]),3);
      assert.equal((await refreshForecastMirror()).counts.Recovered,1);
      const state=await financeSyncEvidence();
      assert.equal(state.pending,2);
      assert.match(state.problems.join(" "),/bill deletion since/);
      assert.match(state.problems.join(" "),/vendor change since/);
      assert.equal(posts,0);
      await db.exec("DELETE FROM qbo_webhook_event WHERE processed_at IS NULL");
    });
    await t.test("drain 51 plus one missing bill, skip other companies, hold newer revisions",async()=>{
      docs.Class=Array.from({length:51},(_,n)=>({Id:String(n+1),Name:"Example"}));
      const events=docs.Class.map(row=>event("Class",row.Id));
      assert.equal(await storeWebhookEvents([...events,{...event("Bill","99"),realmId:"foreign"}]),51);
      await storeWebhookEvents([event("Bill","99")]);
      fault="overlap";
      assert.deepEqual(await processPendingWebhookEvents(),{processed:51,failed:0});
      assert.equal((await financeSyncEvidence()).pending,1);
      assert.equal(await storeWebhookEvents(events),0);
      docs.Bill[0].SyncToken="3";
      assert.equal((await processPendingWebhookEvents()).failed,1);
      docs.Bill=[];
      assert.equal((await processPendingWebhookEvents()).failed,1);
      assert.equal(Number(await bill()),500);
      removed=true;
      assert.equal((await processPendingWebhookEvents()).processed,1);
      assert.equal(await bill(),undefined);
      assert.equal((await financeSyncEvidence()).pending,0);
      // A delayed read containing an older version cannot recreate it.
      docs.Bill=[{Id:"99",TotalAmt:300,TxnDate:date,SyncToken:"4"}];
      await storeWebhookEvents([event("Bill","99","Create")]);
      assert.equal((await processPendingWebhookEvents()).failed,1);
      assert.equal(await bill(),undefined);
      docs.Bill=[];
      assert.equal((await processPendingWebhookEvents()).processed,1);
    });
    await t.test("recovery preserves operational hooks, including a confirmed estimate deletion",async()=>{
      await age();
      for(const type of ["Invoice","Estimate","Payment"])
        docs[type]=[{Id:"111",TotalAmt:300,TxnDate:date,SyncToken:"1"}];
      await db.exec(`INSERT INTO qbo_txn(txn_type,qbo_id,total,raw) VALUES('Estimate','199',20,'{"Id":"199"}')`);
      await storeWebhookEvents([event("Estimate","199","Delete"),event("Estimate","111"),
        event("Invoice","111"),event("Payment","111"),event("Customer","1"),event("Vendor","1","Create")]);
      docs.Customer=[{Id:"1",DisplayName:"Client"}];
      const result=await catchUpFinance();
      assert.equal(result?.status,"succeeded");
      assert.equal(result?.counts.Deleted,1);
      assert.equal(result?.counts.Recovered,1);
      assert.equal((await db.query("SELECT qbo_id FROM qbo_txn WHERE txn_type='Estimate' AND qbo_id='199'")).rows.length,0);
      const pending=await db.query("SELECT entity_name||':'||entity_id AS ref FROM qbo_webhook_event WHERE processed_at IS NULL ORDER BY ref");
      assert.deepEqual(pending.rows.map(r=>r.ref),["Estimate:111","Estimate:199","Invoice:111","Payment:111","Vendor:1"]);
      assert.equal(posts,0);
    });
    await t.test("only a confirmed duplicate name permits a single corrected customer suffix",async()=>{
      const input={entity:"Customer" as const,naturalKey:"duplicate",payload:{DisplayName:"Staff"}};
      fault="duplicate";
      await assert.rejects(qboWrite(input),/6240/);
      await assert.rejects(qboWrite({...input,payload:{DisplayName:"Someone else"}}));
      fault="corrected";
      assert.equal((await qboWrite({...input,payload:{DisplayName:"Staff (2)"}})).reused,false);
      assert.equal(posts,2);
      assert.notEqual(requests[0],requests[1]);
    });
    await t.test("uncertain saves, timeout and 503 never POST twice, verified success reuses a receipt",async()=>{
      for(fault of ["timeout","503","mismatch",""]){
        const input={entity:"Customer" as const,naturalKey:"customer-"+(fault||"ok"),payload:{DisplayName:"Staff"}};
        const count=posts;
        if(fault){
          await assert.rejects(qboWrite(input));
          await assert.rejects(qboWrite(input));
        }else{
          assert.equal((await qboWrite(input)).reused,false);
          assert.equal((await qboWrite(input)).reused,true);
          await assert.rejects(qboWrite({...input,payload:{DisplayName:"Another"}}));
        }
        assert.equal(posts,count+1);
      }
      await db.exec(`INSERT INTO qbo_write_intent(idempotency_key,entity,operation,payload,status,created_at)
       SELECT 'test'||i,'Bill','create','{}',CASE WHEN i%2=1 THEN 'failed' ELSE 'pending' END,now()-interval '11 minutes'
       FROM generate_series(1,55) i`);
      assert.equal((await unresolvedWrites()).length,58);
      assert.equal((await financeSyncEvidence()).uncertainWrites,58);
    });
  }finally{
    globalThis.fetch=send;globalThis.__p5Pool=old;
    for(const [key,value] of Object.entries(prior)){
      if(value===undefined)delete process.env[key];else process.env[key]=value;
    }
    await db.close();
  }
});
