import {test} from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {randomBytes} from "node:crypto";
import {PGlite} from "@electric-sql/pglite";
import {openAttention,recordAttentionNote} from "../app/admin/finance/queries.ts";
import {encryptSecret} from "../app/lib/finance/crypto.ts";
import {getInboxCounts,canPostReview,decideCostAnswers,decideSharedCost,decideReview,listReviews,reviewRows,type Choice} from "../app/lib/finance/qbo/review.ts";

const accounts=[
  {id:"10",name:"Uncategorized expense",type:"Expense"},
  {id:"11",name:"Trade supplies",type:"Cost of Goods Sold"},
  {id:"12",name:"Postage",type:"Expense"},
  {id:"13",name:"Miscellaneous income",type:"Income"},
  {id:"14",name:"Checking",type:"Bank"},
  {id:"15",name:"Uncategorized income",type:"Other Current Asset"},
];
const jobs=[{id:"20",name:"Test job A",type:"job"},{id:"21",name:"Test job B",type:"job"}];
const reason="Checked the original receipt";
const line=(Id:string,Amount:number,account:string,job="")=>({
  Id,Amount,Description:"Synthetic line "+Id,DetailType:"AccountBasedExpenseLineDetail",
  AccountBasedExpenseLineDetail:{AccountRef:{value:account},ClassRef:{value:"8"},BillableStatus:"NotBillable",
    ...(job?{CustomerRef:{value:job}}:{})}
});
const purchase=(Id:string)=>({
  Id,SyncToken:"3",TxnDate:"2030-02-03",DocNumber:"TEST-"+Id,TotalAmt:81.33,PaymentType:"Cash",
  CurrencyRef:{value:"USD"},AccountRef:{value:"14"},EntityRef:{value:"92",name:"Synthetic vendor "+Id,type:"Vendor"},
  Line:[line("4",30.12,"10"),line("7",51.21,"12","21")]
});
const deposit={Id:"120",SyncToken:"3",TxnDate:"2030-02-03",TotalAmt:80,DepositToAccountRef:{value:"14"},
  Line:[{Id:"4",Amount:80,DetailType:"DepositLineDetail",DepositLineDetail:{AccountRef:{value:"15"}}}]};
const linked=[{TxnType:"Payment",TxnId:"81"}];
const choice=(id:string):Choice=>({kind:"Purchase",id,line:"4",version:"3",account:"11",job:"20",reason});

test("financial review blocks billable, linked, credited, ambiguous and special transactions",()=>{
  const raw=purchase("90");
  const altered=structuredClone(raw);
  altered.Line[1].AccountBasedExpenseLineDetail.BillableStatus="Billable";
  const unsafe=[altered,{...raw,TotalAmt:99},{...raw,TxnStatus:"Voided"},{...raw,Credit:true},
    {...raw,sparse:true},{...raw,ProjectRef:{value:"75"}},{...raw,CurrencyRef:{value:"EUR"}},
    {...raw,TxnDate:"2030-02-31"},{...raw,Line:[{...raw.Line[0],Amount:30.121},raw.Line[1]]},
    {...raw,Line:[{...raw.Line[0],AccountBasedExpenseLineDetail:{...raw.Line[0].AccountBasedExpenseLineDetail,
        ProjectRef:{value:"82"}}},raw.Line[1]]},
    {...raw,Line:[{...raw.Line[0],DepositLineDetail:{AccountRef:{value:"12"}}},raw.Line[1]]},
    {...raw,TxnTaxDetail:{TotalTax:1}},{...raw,RecurDataRef:{value:"82"}},
    {...raw,Line:[raw.Line[0],{...raw.Line[1],Id:"4"}]},
    {...raw,Line:[raw.Line[0],{...raw.Line[1],LinkedTxn:linked}]}];
  for(const kind of ["Purchase","Bill"] as const) for(const doc of unsafe)
    assert.ok(!reviewRows(kind,kind==="Bill"?{...doc,Balance:doc.TotalAmt}:doc,accounts,jobs).some(row=>row.allowed));
  for(const Balance of [undefined,0,25])
    assert.ok(!reviewRows("Bill",{...raw,Balance},accounts,jobs).some(row=>row.allowed));
  const item=deposit.Line[0];
  for(const doc of [{...deposit,LinkedTxn:linked},{...deposit,Line:[{...item,LinkedTxn:linked}]},
    {...deposit,Line:[{...item,DepositLineDetail:{...item.DepositLineDetail,Entity:{Type:"Customer",EntityRef:{value:"20"}}}}]},
    {...deposit,TotalAmt:160,Line:[item,{...item,Id:"5"}]}])
    assert.ok(!reviewRows("Deposit",doc,accounts,jobs).some(row=>row.allowed));
});

test("isolated bookkeeping decisions use fresh snapshots, one intent and verified Intuit readback",async t=>{
  const db=new PGlite(),poolBefore=globalThis.__p5Pool,fetchBefore=globalThis.fetch;
  const env={DATABASE_URL:process.env.DATABASE_URL,QBO_TOKEN_KEY:process.env.QBO_TOKEN_KEY,QBO_ENV:process.env.QBO_ENV};
  type Doc=ReturnType<typeof purchase>;
  const writes:{path:string;request:string|null;payload:{Id:string;SyncToken:string;Line:Doc["Line"]}}[]=[];
  const reports:string[]=[];
  const docs=new Map<string,Doc>();
  const additional=new Map<string,Record<string,unknown>>();
  const unexpected:string[]=[];
  let fault="";
  let onPeriodCheck:(()=>Promise<void>)|undefined;
  const counts=async()=> (await db.query(`SELECT
    (SELECT count(*)::int FROM qbo_write_intent) AS intents,
    (SELECT count(*)::int FROM finance_audit WHERE object_kind='book_review') AS audits`)).rows[0];
  const load=async(id:string)=>{
    const raw=purchase(id);
    docs.set(id,raw);
    await db.query("INSERT INTO qbo_txn(txn_type,qbo_id,txn_date,total,raw) VALUES('Purchase',$1,$2,$3,$4::jsonb)",
      [id,raw.TxnDate,raw.TotalAmt,JSON.stringify(raw)]);
    return choice(id);
  };
  const confirmable=async(c:Choice)=>{
    const response=await decideReview(1,c);
    assert.ok(response.preview, response.message);
    assert.ok(!response.updated);
    assert.match(response.before??"",/Uncategorized expense/);
    assert.match(response.after??"",/Trade supplies/);
    assert.match(response.after??"",/Test job A/);
    assert.equal(response.amount,3012);
    return {...c,preview:response.preview};
  };
  try {
    process.env.DATABASE_URL="postgres://isolated";
    process.env.QBO_ENV="sandbox";
    process.env.QBO_TOKEN_KEY=randomBytes(32).toString("base64");
    const pool={query:(sql:string,args?:unknown[])=>db.query(sql,args),connect:async()=>({...pool,release(){}})};
    globalThis.__p5Pool=pool as unknown as typeof poolBefore;
    // Every request terminates here. Never fall back to the network.
    globalThis.fetch=async (url,init)=>{
      const target=new URL(String(url)),path=target.pathname;
      const method=init?.method??"GET";
      if(method==="GET"&&path.endsWith("/preferences")){
        await onPeriodCheck?.();
        return Response.json(fault==="unknown-period"?{}:fault==="missing-close"?{Preferences:{AccountingInfoPrefs:{}}}:{Preferences:{AccountingInfoPrefs:{BookCloseDate:fault==="closed"?"2030-02-03":"2029-01-01"}}});
      }
      const other=path.match(/^\/v3\/company\/fixture\/(bill|deposit)(?:\/(\d+))?$/);
      if(other){
        const kind=other[1]==="bill"?"Bill":"Deposit";
        const payload=method==="POST"?JSON.parse(String(init?.body)):null;
        const key=kind+":"+(payload?.Id??other[2]);
        const current=additional.get(key);
        if(current&&method==="GET")return Response.json({[kind]:current});
        if(current&&payload&&!other[2]){
          writes.push({path,request:target.searchParams.get("requestid"),payload});
          const saved={...current,SyncToken:"4",Line:structuredClone(payload.Line)};
          additional.set(key,fault==="account-switched"?{...saved,[kind==="Bill"?"APAccountRef":"DepositToAccountRef"]:{value:"88"}}:saved);
          return Response.json({[kind]:saved});
        }
      }
      const endpoint=path.match(/^\/v3\/company\/fixture\/(purchase|deposit)\/(\d+)$/);
      if(method==="GET" && endpoint) {
        if(endpoint[1]==="deposit")return Response.json({Deposit:{...deposit,LinkedTxn:linked}});
        const doc=docs.get(endpoint[2]);
        if(!doc || (fault==="missing" && doc.SyncToken==="4"))return Response.json({});
        return Response.json({Purchase:doc});
      }
      if(method==="POST" && path==="/v3/company/fixture/purchase"){
        const payload=JSON.parse(String(init?.body));
        writes.push({path,request:target.searchParams.get("requestid"),payload});
        if(fault==="unavailable")return new Response("Provider unavailable",{status:503});
        if(fault==="timeout")throw Error("Synthetic timeout");
        const saved:Doc={...docs.get(payload.Id)!,SyncToken:"4",Line:structuredClone(payload.Line)};
        const response=structuredClone(saved);
        if(fault==="wrong-ack-id")response.Id="999";
        if(fault==="wrong-ack-amount")response.TotalAmt+=1;
        if(fault==="held-during-readback")
          await db.query("UPDATE qbo_write_intent SET status='needs_review' WHERE payload->>'Id'=$1",[payload.Id]);
        if(fault==="missing-ack")return Response.json({});
        if(fault==="older-ack")saved.SyncToken=response.SyncToken="2";
        if(fault==="invalid-ack")saved.SyncToken=response.SyncToken="bad";
        if(fault==="newer-readback")saved.SyncToken="5";
        if(fault==="wrong-project")saved.Line[0].AccountBasedExpenseLineDetail.CustomerRef={value:"21"};
        if(fault==="wrong-category")saved.Line[0].AccountBasedExpenseLineDetail.AccountRef.value="12";
        if(fault==="wrong-amount")saved.Line[1].Amount+=1;
        if(fault==="class-changed")saved.Line[1].AccountBasedExpenseLineDetail.ClassRef.value="22";
        if(fault==="billable")saved.Line[1].AccountBasedExpenseLineDetail.BillableStatus="Billable";
        if(fault==="wrong-document")saved.Id="999";
        if(fault==="same-version")saved.SyncToken="3";
        docs.set(payload.Id,saved);
        return Response.json({Purchase:response});
      }
      if(method==="GET" && path.endsWith("/reports/BalanceSheet")){
        reports.push("balance");
        return Response.json({Header:{EndPeriod:target.searchParams.get("end_date")},
          Rows:{Row:[{ColData:[{id:"14"},{value:"220.00"}]}]}});
      }
      if(method==="GET" && path.endsWith("/reports/ProfitAndLoss")){
        reports.push("income");
        return Response.json({Header:{ReportBasis:"Accrual"},Columns:{Column:[{}, {ColType:"Money",
          MetaData:[{Name:"StartDate",Value:target.searchParams.get("start_date")}]}]},
          Rows:{Row:["Income","GrossProfit","NetIncome"].map(group=>({group,Summary:{ColData:[{},{value:"100"}]}}))}});
      }
      unexpected.push(method+" "+path);
      throw Error("Unexpected provider request");
    };
    for(const name of ["001_init","003_finance","006_lender_draws","008_qbo_writes","009_assets_subcontracts","034_finance_dashboard"])
      await db.exec(readFileSync(new URL("../migrations/"+name+".sql",import.meta.url),"utf8"));
    await db.query("INSERT INTO qbo_connection(realm_id,access_cipher,refresh_cipher,access_expires_at,refresh_expires_at) VALUES('fixture',$1,'unused',now()+interval '1 hour',now()+interval '3 days')",[encryptSecret("test")]);
    await db.exec(`INSERT INTO app_user (email,full_name,role) VALUES ('one@example.invalid','One','administrator'),('two@example.invalid','Two','administrator'),('three@example.invalid','Three','manager'),('four@example.invalid','Four','sales_rep');`);
    for(const a of accounts)await db.query("INSERT INTO qbo_account(qbo_id,name,account_type,raw) VALUES($1,$2,$3,'{}')",[a.id,a.name,a.type]);
    for(const j of jobs)await db.query("INSERT INTO qbo_customer(qbo_id,display_name,is_project,raw) VALUES($1,$2,true,'{}')",[j.id,j.name]);
    await db.exec(`INSERT INTO qbo_customer(qbo_id,display_name,is_project,raw) VALUES('22','Closed job',true,'{}');
      INSERT INTO p5_project(p5_id,name,division,project_type,contract_type,status,qbo_customer_id)
      VALUES('fixture','Closed job','Boise Cabinet Co','Remodel','Fixed Price','Closed','22')`);
    await db.query("INSERT INTO qbo_txn(txn_type,qbo_id,txn_date,total,raw) VALUES('Deposit',$1,$2,$3,$4::jsonb)",
      [deposit.Id,deposit.TxnDate,deposit.TotalAmt,JSON.stringify({...deposit,LinkedTxn:linked})]);

    await t.test("preview never posts, changes the journal or creates an intent",async()=>{
      assert.deepEqual((await listReviews()).corrections,{mode:"sandbox",confirmed:0,awaiting:0,lastConfirmed:null});
      const c=await load("101");
      const row=(await listReviews()).rows.find(r=>r.id===c.id && r.line===c.line);
      assert.ok(row?.allowed);
      const proposal=await confirmable(c);
      const oldPause=process.env.P5_PAUSE_BOOK_EDITS;
      try{
        process.env.P5_PAUSE_BOOK_EDITS="Deposit, Purchase";
        assert.match((await decideReview(1,proposal)).message,/paused/);
        assert.equal((await listReviews()).rows.find(r=>r.id===c.id&&r.line===c.line)?.allowed,false);
      }finally{if(oldPause===undefined)delete process.env.P5_PAUSE_BOOK_EDITS;else process.env.P5_PAUSE_BOOK_EDITS=oldPause}
      assert.equal((await decideReview(1,{...c,job:"22"})).preview,undefined);
      assert.equal((await decideReview(1,{...c,line:"7",job:""})).preview,undefined);
      assert.equal((await decideReview(1,{...c,account:"13"})).preview,undefined);
      assert.equal(writes.length,0);
      assert.deepEqual(await counts(),{intents:0,audits:0});
    });

    await t.test("edits are bound to the actor, selected line, company connection, job, account, reason and source revision",async()=>{
      const c=await confirmable(await load("102"));
      for(const change of [{reason:"Different reason"},{job:"21"},{job:"83"},{account:"12"},{account:"14"},
        {line:"7"},{version:"4"},{id:"101"},{preview:"0".repeat(64)},{payload:{TotalAmt:1}},
        {kind:"Transfer"},{amount:1},{job:"",account:"10"}]){
        const r=await decideReview(1,{...c,...change});
        assert.ok(!r.updated&&!r.preview);
      }
      assert.ok(!(await decideReview(2,c)).updated);
      const before=docs.get(c.id)!;
      docs.set(c.id,{...before,SyncToken:"4"});
      assert.ok(!(await decideReview(1,c)).updated);
      const changed=structuredClone(before);
      changed.Line[1].Description="Updated elsewhere";
      docs.set(c.id,changed);
      assert.ok(!(await decideReview(1,c)).updated);
      docs.set(c.id,before);
      await db.exec("UPDATE qbo_connection SET connected_at=connected_at+interval '1 second'");
      assert.ok(!(await decideReview(1,c)).updated);
      const linkedDeposit=await decideReview(1,{...choice(deposit.Id),kind:"Deposit",account:"13",job:""});
      assert.ok(!linkedDeposit.updated&&!linkedDeposit.preview);
      assert.equal(writes.length,0);
      assert.deepEqual(await counts(),{intents:0,audits:0});
    });

    await t.test("explicit confirmation changes one category and job, verifies all original lines, refreshes reports and rejects replay",async()=>{
      const c=await confirmable(await load("103"));
      const result=await decideReview(1,c);
      assert.equal(result.updated,true,result.message);
      assert.equal(writes.length,1);
      assert.ok(writes[0].request);
      const expected=purchase(c.id).Line;
      expected[0].AccountBasedExpenseLineDetail.AccountRef={value:c.account};
      expected[0].AccountBasedExpenseLineDetail.CustomerRef={value:c.job};
      assert.deepEqual(writes[0].payload,{Id:c.id,SyncToken:c.version,sparse:true,Line:expected});
      const lines=await db.query("SELECT line_no,amount::text,account_qbo_id,customer_qbo_id FROM qbo_txn_line WHERE txn_type='Purchase' AND qbo_id='103' ORDER BY line_no");
      assert.deepEqual(lines.rows,[
        {line_no:1,amount:"30.12",account_qbo_id:"11",customer_qbo_id:"20"},
        {line_no:2,amount:"51.21",account_qbo_id:"12",customer_qbo_id:"21"}]);
      assert.deepEqual(reports.sort(),["balance","income"]);
      const review=await listReviews();
      assert.equal(review.rows.find(r=>r.id===c.id&&r.line===c.line)?.version,"4");
      assert.deepEqual(review.history.map(h=>h.action),["review_saved","review_requested"]);
      assert.equal(review.corrections?.confirmed,1);
      assert.equal(review.corrections?.awaiting,0);
      assert.ok(review.corrections?.lastConfirmed);
      assert.ok(review.history.every(h=>h.reason===reason));
      assert.ok(!(await decideReview(1,c)).updated);
      assert.equal(writes.length,1);
      assert.deepEqual(await counts(),{intents:1,audits:2});
    });

    const failures=["missing","unavailable","timeout","wrong-project","wrong-category","wrong-amount","wrong-document","same-version",
      "wrong-ack-id","wrong-ack-amount","missing-ack","older-ack","invalid-ack","newer-readback","class-changed","billable","held-during-readback"];
    for(const [i,name] of failures.entries())await t.test(name+" holds the write for review, never retries or replaces a verified mirror",async()=>{
      fault=name;
      const c=await confirmable(await load(String(200+i)));
      const n=writes.length,prior=reports.length;
      const response=await decideReview(1,c);
      assert.ok(!response.updated);
      assert.equal(writes.length,n+1);
      const intent=await db.query("SELECT status,attempts FROM qbo_write_intent WHERE payload->>'Id'=$1",[c.id]);
      assert.deepEqual(intent.rows,[{status:"needs_review",attempts:1}]);
      const local=await db.query<{raw:unknown}>("SELECT raw FROM qbo_txn WHERE qbo_id=$1 AND txn_type='Purchase'",[c.id]);
      assert.deepEqual(local.rows[0].raw,purchase(c.id));
      // Even a provider still showing the old revision cannot trigger another POST.
      docs.set(c.id,purchase(c.id));
      assert.ok(!(await decideReview(1,c)).updated);
      assert.equal(writes.length,n+1);
      assert.equal(reports.length,prior);
    });
    for(const kind of ["Bill","Deposit"] as const)for(const scenario of ["ok","account-switched"]){
      await t.test(kind+" "+scenario+" checks the original, applies one change and verifies the mirrored record",async()=>{
        fault=scenario;
        const id=String((kind==="Bill"?310:320)+(fault==="ok"?0:1));
        const raw=kind==="Bill"?{Id:id,SyncToken:"3",TxnDate:"2030-02-03",DueDate:"2030-02-25",
          Balance:81.33,TotalAmt:81.33,APAccountRef:{value:"9"},VendorRef:{value:"92",name:"Bill supplier "+id},
          Line:[line("4",30.12,"10"),line("7",51.21,"12","21")]}:{...deposit,Id:id};
        additional.set(kind+":"+id,raw);
        const input:Choice=kind==="Deposit"?{...choice(id),kind,job:"",standalone:true,account:"13"}:{...choice(id),kind};
        await db.query("INSERT INTO qbo_txn(txn_type,qbo_id,txn_date,total,raw) VALUES($1,$2,$3,$4,$5::jsonb)",
          [kind,id,raw.TxnDate,raw.TotalAmt,JSON.stringify(raw)]);
        const n=writes.length, prior=reports.length;
        if(kind==="Deposit"){
          assert.ok(!(await decideReview(1,{...input,standalone:undefined})).preview);
          assert.ok(!(await decideReview(1,{...input,job:"20"})).preview);
        }
        const preview=await decideReview(1,input);
        assert.ok(preview.preview,preview.message);
        assert.equal(writes.length,n);
        const approved={...input,preview:preview.preview};
        const result=await decideReview(1,approved);
        assert.equal(!!result.updated,scenario==="ok",result.message);
        assert.equal(writes.length,n+1);
        assert.ok(writes[n].request);
        const mirror=(await db.query<{raw:unknown}>("SELECT raw FROM qbo_txn WHERE txn_type=$1 AND qbo_id=$2",[kind,id])).rows[0];
        const lines=(await db.query("SELECT account_qbo_id,customer_qbo_id FROM qbo_txn_line WHERE txn_type=$1 AND qbo_id=$2 ORDER BY line_no",[kind,id])).rows;
        if(scenario==="ok"){
          assert.deepEqual(mirror.raw,additional.get(kind+":"+id));
          assert.deepEqual(lines,kind==="Bill"?[{account_qbo_id:"11",customer_qbo_id:"20"},{account_qbo_id:"12",customer_qbo_id:"21"}]:
            [{account_qbo_id:"13",customer_qbo_id:null}]);
          assert.equal(reports.length,prior+2);
        }else{
          assert.deepEqual(mirror.raw,raw);
          assert.deepEqual(lines,[]);
          assert.equal(reports.length,prior);
        }
        assert.ok(!(await decideReview(1,approved)).updated);
        assert.equal(writes.length,n+1);
      });
    }
    await t.test("only verified corrections count and sandbox results never certify a live company",async()=>{
      fault="";
      const evidence=(await listReviews()).corrections;
      assert.equal(evidence?.confirmed,3);
      assert.equal(evidence?.awaiting,failures.length+2);
      assert.equal(evidence?.mode,"sandbox");
      process.env.QBO_ENV="production";
      try{
        assert.deepEqual((await listReviews()).corrections,{mode:"production",confirmed:0,awaiting:0,lastConfirmed:null});
      }finally{process.env.QBO_ENV="sandbox"}
      await db.exec("UPDATE qbo_connection SET realm_id='unrelated'");
      assert.deepEqual((await listReviews()).corrections,{mode:"sandbox",confirmed:0,awaiting:0,lastConfirmed:null});
      await db.exec("UPDATE qbo_connection SET realm_id='fixture',refresh_expires_at=now()-interval '1 hour'");
      assert.equal((await listReviews()).corrections,null);
      await db.exec("UPDATE qbo_connection SET refresh_expires_at=now()+interval '3 days'");
      assert.deepEqual((await listReviews()).corrections,evidence);
    });
    await t.test("shared costs are line-specific, reversible, and never change QuickBooks",async()=>{
      const original=writes.length;
      const doc=purchase("901");
      doc.Line=[line("4",30.12,"11"),line("7",51.21,"11")];
      doc.Line[0].Description="Supply Store, Example City. General handyman supplies for use across jobs.";
      const save=async()=>db.query(`INSERT INTO qbo_txn(txn_type,qbo_id,txn_date,total,raw) VALUES('Purchase',$1,$2,$3,$4::jsonb)
        ON CONFLICT (txn_type,qbo_id) DO UPDATE SET raw=EXCLUDED.raw`,[doc.Id,doc.TxnDate,doc.TotalAmt,JSON.stringify(doc)]);
      await save();
      const read=async()=>(await listReviews()).rows.filter(r=>r.id===doc.Id);
      const [auto,open]=await read();
      assert.equal(auto.shared,"note");
      assert.equal(auto.flag,"");
      assert.ok(open.flag&&open.shareToken);
      const mark={kind:"Purchase",id:doc.Id,line:"7",version:"3",prior:"",shared:true,token:open.shareToken};
      assert.ok(!(await decideSharedCost(1,{...mark,line:"4"})).updated);
      assert.ok(!(await decideSharedCost(1,{...mark,kind:"Deposit"})).updated);
      assert.ok((await decideSharedCost(1,mark)).updated);
      assert.ok(!(await decideSharedCost(1,mark)).updated);
      const both=await read();
      assert.deepEqual(both.map(r=>r.shared),["note","confirmed"]);
      assert.equal(both.reduce((n,r)=>n+r.amount,0),8133);
      assert.ok((await decideSharedCost(1,{...mark,line:"4",prior:"note",shared:false,token:auto.shareToken})).updated);
      assert.ok((await read())[0].flag);
      assert.ok((await decideSharedCost(1,{...mark,prior:"confirmed",shared:false,token:both[1].shareToken})).updated);
      assert.ok((await read())[1].flag);
      assert.ok((await decideSharedCost(1,{...mark,token:(await read())[1].shareToken})).updated);
      doc.SyncToken="4";
      await save();
      assert.ok((await read())[1].flag);
      assert.ok(!(await decideSharedCost(1,mark)).updated);
      doc.Line[0].AccountBasedExpenseLineDetail.AccountRef.value="10";
      doc.Line[1].Description="General business use";
      doc.Line[1].AccountBasedExpenseLineDetail.BillableStatus="Billable";
      await save();
      const unsafe=await read();
      assert.equal(unsafe[0].flag,"Choose a category");
      assert.ok(unsafe.every(r=>r.flag&&!r.shared&&!r.shareToken));
      assert.equal(writes.length,original);
      assert.deepEqual((await db.query<{raw:unknown}>("SELECT raw FROM qbo_txn WHERE qbo_id='901'")).rows[0].raw,doc);
    });

    await t.test("only active administrators can preview or post, and confirmation rechecks the period",async()=>{
      const n=writes.length;
      fault="";
      const input=await load("921");
      assert.equal(canPostReview({role:"manager",isActive:true}),false);
      assert.equal(canPostReview({role:"administrator",isActive:false}),false);
      assert.equal(canPostReview({role:"administrator",isActive:true}),true);
      assert.equal((await decideReview(3,input)).preview,undefined);
      assert.ok(!(await decideReview(3,{...input,preview:"1".repeat(64)})).updated);
      await db.exec("UPDATE app_user SET is_active=false WHERE id=2");
      assert.equal((await decideReview(2,input)).preview,undefined);
      const reviewed=await confirmable(input);
      for(const issue of ["closed","unknown-period","missing-close"]){
        fault=issue;
        assert.match((await decideReview(1,reviewed)).message,/period/);
        assert.equal((await decideReview(1,input)).preview,undefined);
      }
      assert.match((await decideReview(1,{...input,kind:"Deposit",account:"13",job:""})).message,/standalone/);
      assert.equal(writes.length,n);
      fault="";
    });
    await t.test("job and unsure answers are atomic, undoable, protected by revision, and separate from QBO",async()=>{
      const n=writes.length;
      const doc=purchase("922");
      doc.EntityRef.name="Second vendor";
      doc.Line=[line("4",30.12,"11"),line("7",51.21,"11")];
      const save=async()=>db.query(`INSERT INTO qbo_txn(txn_type,qbo_id,txn_date,total,raw) VALUES('Purchase',$1,$2,$3,$4::jsonb)
        ON CONFLICT (txn_type,qbo_id) DO UPDATE SET raw=EXCLUDED.raw`,[doc.Id,doc.TxnDate,doc.TotalAmt,JSON.stringify(doc)]);
      const read=async()=>(await listReviews()).rows.filter(r=>r.id===doc.Id);
      const request=(rows:Awaited<ReturnType<typeof read>>)=>rows.map(r=>({kind:r.kind,id:r.id,line:r.line,version:r.version,prior:r.shared,token:r.shareToken}));
      await save();
      const lines=request(await read());
      const input={lines,answer:"job",job:"20"};
      const before=await getInboxCounts();
      assert.ok(before.questions>=2);
      for(const user of [2,4])assert.ok(!(await decideCostAnswers(user,input)).updated);
      assert.ok(!(await decideCostAnswers(3,{...input,job:"22"})).updated);
      assert.ok(!(await decideCostAnswers(3,{...input,lines:[lines[0],lines[0]]})).updated);
      assert.ok(!(await decideCostAnswers(3,{...input,lines:[lines[0],{...lines[1],version:"1"}]})).updated);
      assert.ok((await read()).every(r=>!r.answer));
      const done=await decideCostAnswers(3,input);
      assert.ok(done.updated);
      assert.deepEqual((await read()).map(r=>r.answerId),done.answerIds);
      assert.deepEqual((await listReviews()).history.slice(0,2).map(h=>h.actor),["Three","Three"]);
      assert.deepEqual(await getInboxCounts(),{questions:before.questions-2,finance:before.finance+2});
      assert.ok(!(await decideCostAnswers(3,input)).updated);
      assert.ok((await read()).every(r=>r.suggestedJob==="20"&&r.answer==="job"&&r.flag&&!r.job));
      const undo={lines:request(await read()),answer:"undo"};
      assert.ok((await decideCostAnswers(3,undo)).updated);
      assert.ok(!(await decideCostAnswers(3,undo)).updated);
      assert.ok(!(await decideCostAnswers(3,input)).updated);
      assert.deepEqual(await getInboxCounts(),before);
      assert.ok((await decideCostAnswers(3,{lines:request(await read()),answer:"unsure"})).updated);
      assert.ok((await read()).every(r=>r.answer==="unsure"&&r.flag));
      doc.SyncToken="4";
      doc.Line[0].Description="A different item";
      await save();
      const [first,second]=await read();
      assert.equal(first.answer,"changed");
      assert.equal(second.answer,"unsure");
      assert.ok((await decideCostAnswers(3,{lines:request([first]),answer:"shared"})).updated);
      doc.SyncToken="5";
      doc.Line[1].Description="Another correction";
      await save();
      const edited=await read();
      assert.equal(edited[0].shared,"confirmed");
      assert.equal(edited[1].answer,"changed");
      assert.equal(writes.length,n);
    });
    await t.test("a local answer after the preview cancels that preview, and uncertain writes remain blocked",async()=>{
      const n=writes.length;
      const doc=purchase("923");
      doc.EntityRef.name="Third vendor";
      doc.Line=[line("4",30.12,"11"),line("7",51.21,"11")];
      docs.set(doc.Id,doc);
      await db.query("INSERT INTO qbo_txn(txn_type,qbo_id,txn_date,total,raw) VALUES('Purchase',$1,$2,$3,$4::jsonb)",
        [doc.Id,doc.TxnDate,doc.TotalAmt,JSON.stringify(doc)]);
      const c=choice(doc.Id);
      const {preview}=await decideReview(1,c);
      assert.ok(preview);
      const rows=(await listReviews()).rows;
      const r=rows.find(r=>r.id===doc.Id)!;
      assert.ok(rows.find(r=>r.id==="200")?.blocked);
      const lines=[{kind:r.kind,id:r.id,line:r.line,version:r.version,prior:r.shared,token:r.shareToken}];
      assert.ok((await decideCostAnswers(3,{lines,answer:"unsure"})).updated);
      assert.ok(!(await decideReview(1,{...c,preview})).updated);
      assert.equal(writes.length,n);
    });

    await t.test("another matching line blocks preview, stale confirmation and final claim even if added mid-check",async()=>{
      const before=await counts(),n=writes.length;
      const c=await confirmable(await load("930"));
      const dupe=purchase("931");
      dupe.EntityRef.name="   SYNTHETIC VENDOR 930 ";
      const insert=async()=>{
        await db.query("INSERT INTO qbo_txn(txn_type,qbo_id,txn_date,total,raw) VALUES('Purchase',$1,$2,$3,$4::jsonb)",
          [dupe.Id,dupe.TxnDate,dupe.TotalAmt,JSON.stringify(dupe)]);
      };
      // Arrive after the final GET and before the intent is claimed.
      onPeriodCheck=insert;
      const reply=await decideReview(1,c);
      onPeriodCheck=undefined;
      assert.match(reply.message,/matches another entry/);
      assert.ok(!reply.updated);
      assert.equal((await decideReview(1,choice("930"))).preview,undefined);
      assert.ok(!(await decideReview(1,c)).updated);
      assert.equal(writes.length,n);
      assert.deepEqual(await counts(),before);
    });
    await t.test("a possible duplicate outside a selected group blocks all P5 answers",async()=>{
      const before=writes.length;
      const save=async(id:string,date:string)=>{
        const doc=purchase(id);
        doc.TxnDate=date;
        doc.EntityRef.name="Local merchant";
        doc.Line=[line("4",30.12,"11"),line("7",51.21,"11")];
        await db.query("INSERT INTO qbo_txn(txn_type,qbo_id,txn_date,total,raw) VALUES('Purchase',$1,$2,$3,$4::jsonb)",
          [doc.Id,doc.TxnDate,doc.TotalAmt,JSON.stringify(doc)]);
      };
      await save("932","2030-03-01");
      await save("933","2030-03-02");
      const read=async()=>(await listReviews()).rows.filter(r=>["932","933"].includes(r.id)&&r.line==="4");
      const lines=(await read()).map(r=>({kind:r.kind,id:r.id,line:r.line,version:r.version,prior:r.shared,token:r.shareToken}));
      assert.equal(lines.length,2);
      await save("934","2030-03-02");
      assert.equal((await read()).filter(r=>r.possibleRepeat).length,1);
      const decision=await decideCostAnswers(3,{lines,answer:"shared"});
      assert.match(decision.message,/matches another entry/);
      assert.ok(!decision.updated);
      assert.ok((await read()).every(r=>!r.answerId&&!r.shared));
      assert.equal(writes.length,before);
    });
    await t.test("notes preserve the alert until the source check confirms a fix",async()=>{
      await db.exec(`INSERT INTO attention_item(kind,subject_key,severity,title,detail)
       VALUES('write_needs_review','write:1','critical','Check transaction','Synthetic provider check')`);
      const row=(await openAttention())[0];
      assert.equal(row.subjectKey,"write:1");
      for(const actor of [2,4])assert.equal(await recordAttentionNote(actor,row.id,"Checked"),false);
      for(const bad of ["","   ","x".repeat(501),null])assert.equal(await recordAttentionNote(1,row.id,bad),false);
      assert.equal(await recordAttentionNote(3,row.id,"Check the original receipt."),true);
      const active=await openAttention();
      assert.equal(active.length,1);
      assert.equal(active[0].lastNote,"Check the original receipt.");
      await db.exec("UPDATE attention_item SET resolved_at=now()");
      assert.equal(await recordAttentionNote(3,row.id,"stale"),false);
      assert.deepEqual(await openAttention(),[]);
    });
    assert.deepEqual(unexpected,[]);
  }finally{
    globalThis.fetch=fetchBefore;
    globalThis.__p5Pool=poolBefore;
    for(const [key,value] of Object.entries(env)){
      if(value===undefined)delete process.env[key];else process.env[key]=value;
    }
    await db.close();
  }
});
