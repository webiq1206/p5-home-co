import {test} from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {PGlite} from "@electric-sql/pglite";
import {blank,defaults,month,type Entry} from "../app/admin/finance/cash-forecast/model.ts";
import {lockedChange} from "../app/admin/finance/cash-forecast/period-lock.ts";
import {captureLastMonth,cashActivity,monthHistory} from "../app/admin/finance/cash-forecast/period-store.ts";
import {privatePlans} from "../app/admin/finance/cash-forecast/private-store.ts";
import {commitPlan,planAtRevision,readPlan,schema} from "../app/admin/finance/cash-forecast/store.ts";

const entry=(date:string):Entry=>({id:"test",label:"Sample",date,job:0,amount:-900,kind:"Subscription",
  included:false,estimated:true,repeat:"Once",end:""});

test("Boise period protection catches both sides of a move and the closed part of a series",()=>{
  const old=defaults(),b=defaults(),date="2028-02-29",now="2028-03-01";
  b.base.entries=[entry(date)];
  assert.match(lockedChange(old,b,now)!,/2028-02/);
  assert.match(lockedChange(b,old,now)!,/2028-02/);
  assert.ok(!lockedChange(old,b,now,new Set(["2028-02"])));
  assert.ok(!lockedChange(b,structuredClone(b),now));
  const override=structuredClone(b);
  override.base.changes=[{id:"test",date:"",skip:true}];
  assert.ok(lockedChange(b,override,now));
  b.base.entries[0].date=now;
  assert.ok(!lockedChange(old,b,now));
  b.base.entries[0]={...entry("2028-01-15"),repeat:"1st & 15th"};
  assert.match(lockedChange(old,b,now,new Set(["2028-01"]))!,/2028-02/);
  const future=structuredClone(b);
  future.base.entries[0].end="2028-04-15";
  assert.ok(!lockedChange(b,future,now));
  future.base.entries[0].amount=-1000;
  assert.ok(lockedChange(b,future,now));
  const active=defaults();
  active.base.dates=[{job:1,start:date,finish:now}];
  const later=structuredClone(active);
  later.base.dates![0].finish="2028-03-19";
  assert.ok(!lockedChange(active,later,now));
  later.base.dates![0].start=now;
  assert.ok(lockedChange(active,later,now));
  const overlap=defaults();
  overlap.base.expenses=[{id:"sample",from:"2028-02-01",amount:1},{id:"sample",from:date,amount:3}];
  const reordered=structuredClone(overlap);
  reordered.base.expenses!.reverse();
  assert.ok(lockedChange(overlap,reordered,now));
  const scenario=blank("Extra","new");
  scenario.trialJobs=[{id:"trial",name:"Job",start:date,finish:now,collect:now,revenue:1000,cost:500,office:0}];
  const variants=[
    {dates:[{job:1,start:date,finish:now}]},
    {expenses:[{id:"test",from:date,amount:45}]},
    {paySplits:[{from:date,first:300,second:200}]},
    {changes:[{id:"test@"+date,skip:true,date:""}]},
    {reservePlan:{priority:"Operating" as const,lookAhead:90,caps:[{date,end:now,operating:0}]}},
    {allocations:[{job:1,phase:"base" as const,start:date,finish:now,price:2000,margin:20,labor:100}]},
    {drawDates:[{id:"draw",ready:date,submitted:now,reason:"Verify"}]}
  ];
  for(const fields of variants){
    const update={...old,base:{...old.base,...fields}};
    assert.ok(schema.safeParse(update).success);
    assert.ok(lockedChange(old,update,now));
    assert.ok(lockedChange(update,old,now));
  }
  assert.ok(lockedChange(old,{...old,cases:[scenario]},now));
  assert.ok(!schema.safeParse({...old,base:{...old.base,entries:[{...entry(now),shares:[{job:1,bp:200}]}]}}).success);
  assert.equal(schema.safeParse({...old,rules:{...old.rules,late:1126}}).success,true);
  assert.equal(schema.safeParse({...old,rules:{...old.rules,late:1127}}).success,false);
});

test("a period close uses bank postings once and holds back an unprovable balance",()=>{
  const accounts=["1","2"];
  const r={date:"2028-02-29",amount:"10.00",txn_type:"Deposit",qbo_id:"1",raw:{DepositToAccountRef:{value:"1"}}};
  const rows=[r,r,
    {...r,qbo_id:"2",txn_type:"Transfer",raw:{FromAccountRef:{value:"2"},ToAccountRef:{value:"1"}}},
    {...r,qbo_id:"3",txn_type:"Purchase",raw:{AccountRef:{value:"3"}}},
    {...r,qbo_id:"4",date:"2028-03-01"}];
  const history=cashActivity(rows,accounts,"2028-02",4000);
  assert.deepEqual([history.totalIn,history.totalOut,history.opening,history.closing],[1000,0,2000,3000]);
  assert.equal(cashActivity(rows,accounts,"2028-02",null).closing,null);
  assert.equal(cashActivity([...rows,{...r,qbo_id:"5",txn_type:"JournalEntry"}],accounts,"2028-02",4000).closing,null);
});

test("month lock, audited corrections, optimistic concurrency and private-plan isolation",async()=>{
  const prior=process.env.DATABASE_URL,old=globalThis.__p5Pool;
  const db=new PGlite();
  try{
    process.env.DATABASE_URL="postgres://isolated";
    const pool={query:(sql:string,params?:unknown[])=>db.query(sql,params),connect:async()=>({...pool,release(){}})};
    globalThis.__p5Pool=pool as unknown as typeof old;
    for(const f of ["001_init","003_finance","040_qbo_receipts"])await db.exec(readFileSync(new URL("../migrations/"+f+".sql",import.meta.url),"utf8"));
    await db.exec(`INSERT INTO app_user(email,full_name,role) VALUES ('a@example.invalid','A','administrator'),
      ('b@example.invalid','B','administrator'),('c@example.invalid','C','manager'),('d@example.invalid','D','sales_rep');
      INSERT INTO qbo_connection(realm_id,access_cipher,refresh_cipher,access_expires_at,refresh_expires_at)
        VALUES ('isolated','unused','unused',now(),now()+interval '1 day');
      INSERT INTO qbo_account(qbo_id,name,account_type,current_balance,raw) VALUES ('1','Bank','Bank',500,'{}');
      INSERT INTO qbo_txn(txn_type,qbo_id,txn_date,total,raw) VALUES ('Deposit','1',
        date_trunc('month',now() AT TIME ZONE 'America/Boise')::date-1,100,'{"DepositToAccountRef":{"value":"1"}}');`);
    const today=(await db.query<{day:string}>("SELECT (now() AT TIME ZONE 'America/Boise')::date::text AS day")).rows[0].day;
    const before=month(today.slice(0,7)+"-01",-1);
    const d={today,bank:50000,balanceSync:today,savings:2500,tax:7000,held:3000,reserve:5000,sync:"sample",fresh:true};
    const b=defaults();
    b.base.entries=[entry(before)];
    assert.ok(await captureLastMonth(d));
    assert.equal(await captureLastMonth(d),false);
    const savedStart=await db.query<{value:string}>(`SELECT next#>>'{initialBook,base,id}' AS value FROM finance_audit WHERE action='month_closed'`);
    assert.equal(savedStart.rows[0].value,"base");
    const history=await monthHistory(1,d);
    assert.equal(history.period,before.slice(0,7));
    assert.equal(history.baseline?.closing,50000);
    assert.equal(history.baseline?.totalIn,10000);
    assert.ok(!history.open);
    assert.equal((await commitPlan(1,"0",b)).ok,false);
    assert.equal((await commitPlan(4,"0",defaults())).ok,false);
    const request={change:"reopen" as const,period:history.period,reason:"Date correction",revision:history.revision};
    await assert.rejects(()=>monthHistory(3,d,history.period,request));
    await assert.rejects(()=>monthHistory(1,d,history.period,{...request,reason:" "}));
    await assert.rejects(()=>monthHistory(1,d,today.slice(0,7)));
    const opened=await monthHistory(1,d,history.period,request);
    assert.ok(opened.mine&&opened.open);
    await assert.rejects(()=>monthHistory(1,d,history.period,request));
    assert.equal((await commitPlan(2,"0",b)).ok,false);
    assert.equal((await commitPlan(1,"0",b)).ok,true);
    assert.equal((await commitPlan(1,"0",b)).ok,false);
    assert.equal(await captureLastMonth(d),false);
    await db.exec("UPDATE qbo_txn SET total=120");
    const changed=await monthHistory(1,{...d,bank:52000});
    assert.ok(changed.changed);
    assert.equal(changed.baseline?.closing,50000);
    assert.equal(changed.current.closing,52000);
    const line=changed.activity[0];
    assert.deepEqual([line.key,line.before,line.now,line.status],["Deposit:1",10000,12000,"Changed"]);
    const close={...request,change:"reclose" as const,revision:changed.revision};
    await assert.rejects(()=>monthHistory(1,d,history.period,close));
    const closed=await monthHistory(1,{...d,bank:52000},history.period,close);
    assert.ok(!closed.open&&!closed.changed);
    assert.equal(closed.baseline?.closing,52000);
    assert.equal(closed.log.length,3);
    assert.equal(closed.activity[0].status,"Unchanged");
    await db.exec(`UPDATE qbo_txn SET raw=raw||'{"SyncToken":"1"}'::jsonb`);
    assert.ok(!(await monthHistory(1,{...d,bank:52000})).changed);
    await db.exec(`UPDATE qbo_txn SET raw=raw||'{"ClassRef":{"value":"2"}}'::jsonb`);
    assert.equal((await monthHistory(1,{...d,bank:52000})).activity[0].status,"Changed");
    await db.exec("UPDATE qbo_txn SET qbo_id='2'");
    const replaced=await monthHistory(1,{...d,bank:52000});
    assert.deepEqual(replaced.activity.map(r=>r.status).sort(),["Added","Removed"]);
    assert.equal(replaced.current.closing,replaced.baseline?.closing);
    assert.ok(replaced.changed);
    const saved=await readPlan();
    assert.equal((await commitPlan(1,saved.version,defaults())).ok,false);
    assert.equal((await planAtRevision(saved.version))?.base.entries.length,1);
    const draft=await privatePlans(1,{action:"save",version:saved.version,name:"Alternate",book:b});
    const id=draft.rows[0].id;
    assert.equal((await privatePlans(2,{action:"list"})).rows.length,0);
    await assert.rejects(()=>privatePlans(2,{action:"open",id}));
    await assert.rejects(()=>privatePlans(2,{action:"archive",id}));
    assert.deepEqual((await privatePlans(1,{action:"open",id})).preview,b);
    assert.equal((await privatePlans(1,{action:"archive",id})).rows.length,0);
    await assert.rejects(()=>privatePlans(1,{action:"open",id}));
    assert.equal((await readPlan()).version,saved.version);
    await db.exec("UPDATE app_user SET is_active=false WHERE id=1");
    await assert.rejects(()=>monthHistory(1,d));
    await assert.rejects(()=>privatePlans(1,{action:"list"}));
    assert.equal((await commitPlan(1,saved.version,b)).ok,false);
  } finally {
    globalThis.__p5Pool=old;
    if(prior===undefined)delete process.env.DATABASE_URL;else process.env.DATABASE_URL=prior;
    await db.close();
  }
});
