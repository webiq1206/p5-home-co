import {currentActivity} from "../app/admin/finance/cash-forecast/map-bank-server.ts";
import {ledgerFor} from "../app/admin/finance/cash-forecast/statement-store.ts";
import {test} from "node:test";
import assert from "node:assert/strict";
import {PGlite} from "@electric-sql/pglite";
import {readFileSync} from "node:fs";
import {randomBytes} from "node:crypto";
import {encryptSecret} from "../app/lib/finance/crypto.ts";
import {deletedIds,normalizeVoid} from "../app/lib/finance/qbo/mirror.ts";
import {refreshForecastMirror} from "../app/lib/finance/qbo/sync.ts";
import {refreshProject} from "../app/lib/finance/qbo/project-refresh.ts";
import {latestWatch,monitorForecast} from "../app/lib/finance/forecast-watch.ts";
import {planAtRevision,readPlan} from "../app/admin/finance/cash-forecast/store.ts";
import {readFinancialDetails,readSources} from "../app/admin/finance/cash-forecast/sources.ts";

test("void evidence, zero-net advance draws and explicit CDC tombstones remain distinct",()=>{
  const draw={Id:"9",TotalAmt:0,Line:[{Amount:10},{Amount:-10}]};
  assert.equal(normalizeVoid(draw),draw);
  assert.deepEqual(normalizeVoid({...draw,TxnStatus:"Voided",Balance:19}).Line,[]);
  assert.equal(normalizeVoid({...draw,status:"Void",Balance:19}).Balance,0);
  assert.throws(()=>deletedIds({},"Bill"));
  const feed={CDCResponse:[{QueryResponse:[{Invoice:[{Id:"1",status:"Deleted"}]},
    {Bill:[{Id:"1",status:"Voided"},{Id:"2",status:"Deleted"}]}]}]};
  assert.deepEqual([...deletedIds(feed,"Bill")],["2"]);
});

test("isolated planner refresh reconciles amounts, jobs and deletions without publishing or running workflows",async()=>{
  const db=new PGlite(),old=globalThis.__p5Pool,send=globalThis.fetch;
  const prior={DATABASE_URL:process.env.DATABASE_URL,QBO_TOKEN_KEY:process.env.QBO_TOKEN_KEY};
  try{
    process.env.DATABASE_URL="postgres://isolated";
    process.env.QBO_TOKEN_KEY=randomBytes(32).toString("base64");
    const pool={query:(sql:string,args?:unknown[])=>db.query(sql,args),connect:async()=>({...pool,release(){}})};
    globalThis.__p5Pool=pool as unknown as typeof old;
    for(const migration of ["001_init","003_finance","040_qbo_receipts","005_webhooks","006_lender_draws","009_assets_subcontracts","024_scope_platform","034_finance_dashboard"])
      await db.exec(readFileSync(new URL("../migrations/"+migration+".sql",import.meta.url),"utf8"));
    await db.query("INSERT INTO qbo_connection(realm_id,access_cipher,refresh_cipher,access_expires_at,refresh_expires_at) VALUES('test',$1,'unused',now()+interval '1 hour',now()+interval '3 days')",[encryptSecret("sample")]);
    const date=new Intl.DateTimeFormat("en-CA",{timeZone:"America/Boise",year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date());
    const item={Id:"1",Amount:100,CostAmount:80,DetailType:"SalesItemLineDetail",SalesItemLineDetail:{ItemRef:{name:"Div 10 Plumbing",value:"3"},Qty:1}};
    const client={value:"40"},vendor={value:"7"};
    const sale={TxnDate:date,CustomerRef:client,Line:[item],TotalAmt:100};
    const cost=(customer:string,Amount=25)=>({Amount,DetailType:"AccountBasedExpenseLineDetail",AccountBasedExpenseLineDetail:{CustomerRef:{value:customer}}});
    const spend={TxnDate:date,EntityRef:vendor,PaymentType:"CreditCard",TotalAmt:25,Line:[cost("40")]};
    const docs:Record<string,unknown[]>={
      Account:[{Id:"1",Name:"Checking",AccountType:"Bank",CurrentBalance:700}],
      Customer:[{Id:"40",IsProject:true,DisplayName:"Fixture",Active:true}],
      Vendor:[{Id:"7",DisplayName:"Fixture vendor"}],
      Estimate:[{...sale,Id:"1",DocNumber:"1060",TxnStatus:"Accepted",ProjectRef:{value:"801"}}],
      Invoice:[{...sale,Id:"2",DocNumber:"1100",Balance:65,DueDate:date},{...sale,Id:"3",DocNumber:"1101",TxnStatus:"Voided",Balance:99}],
      SalesReceipt:[{...sale,Id:"41",DepositToAccountRef:{value:"1"}}],
      RefundReceipt:[{...sale,Id:"42",TotalAmt:20,DepositToAccountRef:{value:"1"}}],
      Payment:[{Id:"4",TxnDate:date,CustomerRef:client,TotalAmt:35,Line:[{Amount:35,LinkedTxn:[{TxnType:"Invoice",TxnId:"2"}]}]}],
      Purchase:[{...spend,Id:"5",RecurDataRef:{value:"8"}},{...spend,Id:"6",Credit:true},
        {...spend,Id:"7",TotalAmt:50,Line:[cost("40"),cost("60")]}],
      Bill:[{Id:"8",DocNumber:"B40",TxnDate:date,VendorRef:vendor,TotalAmt:100,Balance:40,Line:[cost("40",100)]}],
      BillPayment:[{Id:"9",TxnDate:date,VendorRef:vendor,TotalAmt:60,Line:[{Amount:60,LinkedTxn:[{TxnType:"Bill",TxnId:"8"}]}]}]
    };
    const calls:string[]=[];
    let deleted=false;
    globalThis.fetch=async (input,opts)=>{
      const u=new URL(String(input));
      calls.push((opts?.method??"GET")+" "+u.pathname);
      if(u.pathname.endsWith("/query")){
        const type=u.searchParams.get("query")?.split(" ")[3]??"";
        return Response.json({QueryResponse:{[type]:docs[type]??[]}});
      }
      if(u.pathname.endsWith("/cdc"))return Response.json({CDCResponse:[{QueryResponse:[{Purchase:deleted?[{Id:"5",status:"Deleted"}]:[]}]}]});
      if(u.pathname.endsWith("/BalanceSheet"))
        return Response.json({Header:{EndPeriod:date},Rows:{Row:[{ColData:[{id:"1"},{value:"700"}]}]}});
      if(u.pathname.endsWith("/ProfitAndLoss"))
        return Response.json({Header:{ReportBasis:"Accrual"},Columns:{Column:[{}, {ColType:"Money",MetaData:[{Name:"StartDate",Value:date}]}]},
          Rows:{Row:["Income","GrossProfit","NetIncome"].map((group,i)=>({group,Summary:{ColData:[{},{value:String([120,80,30][i])}]}}))}});
      throw Error("Unexpected provider call");
    };
    const pull=await refreshForecastMirror();
    assert.equal(pull.status,"succeeded");
    assert.equal(pull.counts.ProjectsRegistered,1);
    assert.equal(pull.counts.BalanceSheet,1);
    assert.equal((await db.query("SELECT id FROM vendor_profile")).rows.length,0);
    const d=await readSources(),details=await readFinancialDetails();
    const base=await readPlan();
    assert.equal(await latestWatch(),null);
    const count=calls.length;
    await monitorForecast();
    const projected=await latestWatch();
    assert.ok(projected?.provisional);
    assert.equal(projected?.stale,false);
    assert.ok(!("iccu" in projected)&&!("stress" in projected));
    // Historical checks survive the change. The home screen reads only
    // the scheduled forecast, even during the first refresh after release.
    await db.query(`INSERT INTO finance_audit(action,object_kind,object_id,next,reason)
      VALUES ('forecast_watch','cash_watch','company',$1::jsonb,'Prior forecast')`,
      [JSON.stringify({...projected,iccu:{date,low:-1000,gap:1000,firstShort:date},stress:-1000})]);
    assert.deepEqual(await latestWatch(),projected);
    assert.equal(calls.length,count);
    assert.equal(await planAtRevision("1"),null);
    const revision=(await db.query<{id:string}>("INSERT INTO finance_audit(object_kind,object_id,action,next) VALUES('cash_plan','company','cash_plan_saved',$1::jsonb) RETURNING id",[JSON.stringify(base.book)])).rows[0];
    assert.equal((await latestWatch())?.stale,true);
    assert.deepEqual(await planAtRevision(String(revision.id)),JSON.parse(JSON.stringify(base.book)));
    assert.equal(await planAtRevision("not-an-id"),null);
    assert.equal(pull.counts.SalesReceipt,1);
    assert.equal(pull.counts.RefundReceipt,1);
    assert.equal(d.actuals.find(m=>m.id==="SalesReceipt:41")?.amount,10000);
    assert.equal(d.actuals.find(m=>m.id==="RefundReceipt:42")?.amount,-2000);
    assert.equal(d.moves.some(m=>m.id.includes("Receipt:")),false);
    const posted=async()=> (await ledgerFor({account:"1",from:date,to:date})).lines
      .filter(l=>l.key.includes("Receipt")).map(l=>l.amount).sort((a,b)=>a-b);
    assert.deepEqual(await posted(),[-2000,10000]);
    const activity=await currentActivity(d);
    assert.deepEqual(activity?.items.filter(i=>i.id.includes("Receipt:")).map(i=>i.amount).sort((a,b)=>a-b),[-2000,10000]);
    assert.equal(d.ar,6500);
    assert.equal(d.ap,4000);
    assert.equal(d.moves.find(m=>m.id==="Invoice:2")?.faceAmount,10000);
    assert.equal(d.moves.find(m=>m.kind==="Bill")?.faceAmount,-10000);
    assert.equal(d.actuals.find(m=>m.id==="Payment:4")?.document,"1100");
    assert.equal(d.actuals.find(m=>m.id==="BillPayment:9")?.document,"B40");
    assert.equal(d.actuals.find(m=>m.id==="BillPayment:9")?.job,1);
    assert.equal(d.actuals.find(m=>m.id==="Purchase:5")?.template,"8");
    assert.equal(d.actuals.find(m=>m.id==="Purchase:6")?.amount,2500);
    assert.equal(d.actuals.find(m=>m.id==="Purchase:7")?.job,0);
    assert.equal(d.actuals.find(m=>m.id==="Purchase:7")?.kind,"Split purchase");
    assert.equal(details.documents.find(m=>m.id==="Invoice:3")?.status,"Void");
    assert.equal(details.jobs[0].lines[0].budget,8000);
    assert.equal(details.jobs[0].lines[0].collected,3500);
    assert.deepEqual(details.months,[{month:date.slice(0,7),income:12000,gross:8000,net:3000}]);
    docs.Purchase.shift();
    await db.exec("UPDATE qbo_sync_run SET finished_at=now()-interval '2 minutes'");
    assert.equal((await refreshForecastMirror()).status,"failed");
    const kept=()=>db.query("SELECT amount FROM qbo_txn_line WHERE txn_type='Purchase' AND qbo_id='5'");
    assert.equal((await kept()).rows.length,1);
    deleted=true;
    assert.equal((await refreshForecastMirror()).counts.Deleted,1);
    assert.equal((await kept()).rows.length,0);
    assert.deepEqual(await posted(),[-2000,10000]);
    assert.equal((await db.query("SELECT * FROM qbo_receipt")).rows.length,2);
    docs.Purchase[0]={...spend,Id:"6",Line:[cost("60")]};
    await refreshProject(1);
    const moved=await db.query("SELECT customer_qbo_id FROM qbo_txn_line WHERE txn_type='Purchase' AND qbo_id='6'");
    assert.equal(moved.rows[0].customer_qbo_id,"60");
    assert.equal((await db.query("SELECT id FROM p5_project")).rows.length,1);
    assert.ok(calls.every(c=>c.startsWith("GET ")&&/\/(query|cdc|reports\/(BalanceSheet|ProfitAndLoss))$/.test(c)));
  }finally{
    globalThis.fetch=send;
    globalThis.__p5Pool=old;
    for(const [key,value] of Object.entries(prior)){
      if(value===undefined)delete process.env[key];else process.env[key]=value;
    }
    await db.close();
  }
});
