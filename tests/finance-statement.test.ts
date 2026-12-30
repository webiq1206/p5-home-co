import {test} from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {PGlite} from "@electric-sql/pglite";
import {compareStatement,ledgerLine,readStatement,readMoney} from "../app/admin/finance/cash-forecast/statement.ts";
import {ledgerFor,logFeed,logStatement,readBankCheck,reportChecked} from "../app/admin/finance/cash-forecast/statement-store.ts";
test("posted CSV supports quoted dollars, US dates and alternate card signs, rejects ambiguous or missing data",()=>{
 const raw='Date,Description,Amount\r\n12/23/2026,"Vendor, Inc","($1,003.21)"\r\n';
 assert.deepEqual(readStatement(raw),[{date:"2026-12-23",amount:-100321,label:"Vendor, Inc"}]);
 assert.equal(readStatement(raw,true)[0].amount,100321);
 assert.equal(readStatement("Date,Description,Debit,Credit\n2026-12-23,Gas,31.04,")[0].amount,-3104);
 for(const bad of ["2026-02-29,A,1.00","2026-12-23,A,1.009","2026-12-23,A,","2026-12-23,A,1,000"])assert.throws(()=>readStatement("Date,Description,Amount\n"+bad));
 for(const bad of ["$","1,","1,2","4.001","NaN","1e10"])assert.equal(readMoney(bad),null);
});
test("no matching by amount alone, duplicate rows and repeated candidates stay open",()=>{
 const a={date:"2026-12-15",amount:10000,label:"Fictional Merchant"};
 const b={...a,key:"Purchase 1"};
 assert.equal(compareStatement([a],[b]).unresolved,0);
 assert.equal(compareStatement([a,a],[b]).unresolved,3);
 assert.equal(compareStatement([a,{...a,date:"2026-12-16"}],[b]).unresolved,3);
 assert.equal(compareStatement([a],[b,{...b,key:"Purchase 2"}]).unresolved,3);
 assert.equal(compareStatement([a],[{...b,label:"Unrelated"}]).unresolved,2);
});
test("account-specific signed movements exclude invoice and undeposited cash and keep both sides of transfers",()=>{
 const t={date:"2026-12-15",amount:"100.01",qbo_id:"124",txn_type:"Transfer",raw:{FromAccountRef:{value:"1"},ToAccountRef:{value:"2"}}};
 assert.equal(ledgerLine(t,"1",false)?.amount,-10001);
 assert.equal(ledgerLine(t,"2",false)?.amount,10001);
 assert.equal(ledgerLine({...t,txn_type:"Payment",raw:{DepositToAccountRef:{value:"4"}}},"1",false),null);
 assert.equal(ledgerLine({...t,txn_type:"Invoice"},"1",false),null);
 const card={...t,txn_type:"Purchase",raw:{AccountRef:{value:"3"},Credit:false}};
 assert.equal(ledgerLine(card,"3",true)?.amount,10001);
 assert.equal(ledgerLine({...card,raw:{...card.raw,Credit:true}},"3",true)?.amount,-10001);
});
test("bank evidence records a comparison only, checks dates, rejects duplicate and stale results and isolates the company",async()=>{
 const db=new PGlite(),old=globalThis.__p5Pool,url=process.env.DATABASE_URL;
 try{
  process.env.DATABASE_URL="postgres://isolated";
  const pool={query:(sql:string,p?:unknown[])=>db.query(sql,p),connect:async()=>({...pool,release(){}})};
  globalThis.__p5Pool=pool as unknown as typeof old;
  for(const name of ["001_init","003_finance","040_qbo_receipts"])await db.exec(readFileSync(new URL("../migrations/"+name+".sql",import.meta.url),"utf8"));
  await db.exec(`INSERT INTO app_user(email,full_name,role) VALUES('a@example.invalid','A','administrator');
    INSERT INTO qbo_connection(realm_id,access_cipher,refresh_cipher,access_expires_at,refresh_expires_at)
       VALUES('test','x','y',now(),now()+interval '1 day');
    INSERT INTO qbo_account(qbo_id,name,account_type,current_balance,raw) VALUES('1','Checking','Bank',100,'{}');
    INSERT INTO qbo_txn(txn_type,qbo_id,txn_date,total,raw) VALUES('Purchase','x','2024-03-02',10,'{"AccountRef":{"value":"1"}}');`);
  const p={from:"2024-03-01",to:"2024-03-31",account:"1"};
  const l=await ledgerFor(p);
  assert.equal(l.lines[0].amount,-1000);
  const r={...p,revision:l.revision,opening:10000,closing:9000,net:-1000,unresolved:2,digest:"a".repeat(64),count:1,reference:"March statement"};
  assert.equal(await logStatement(1,{...r,opening:9999}),false);
  assert.equal(await logStatement(1,r),true);
  assert.equal(await logStatement(1,r),false);
  assert.ok((await readBankCheck("2024-04-01")).issues.some(x=>x.includes("statement differences")));
  const check={...p,digest:r.digest,revision:l.revision,report:"March close",closing:r.closing,difference:0};
  assert.equal(await reportChecked(1,{...check,closing:1}),false);
  assert.equal(await reportChecked(1,check),true);
  assert.equal(await reportChecked(1,check),false);
  assert.ok(!(await readBankCheck("2024-04-01")).issues.some(x=>x.includes("statement differences")));
  await db.exec("UPDATE qbo_txn SET total=20");
  assert.equal(await logStatement(1,{...r,digest:"b".repeat(64)}),false);
  assert.equal(await logFeed(1,2,null),true);
  assert.equal(await logFeed(1,0,null),false);
  const data=await readBankCheck("2024-04-01");
  assert.equal(data.feed?.count,2);
  assert.equal(data.checks[0].delta,0);
  assert.equal(data.checks.length,1);
  assert.ok(data.checks[0].stale);
  await db.exec("UPDATE qbo_connection SET connected_at=clock_timestamp()");
  assert.equal(await logFeed(1,0,null),true);
  await db.exec("UPDATE qbo_connection SET realm_id='other'");
  assert.equal((await readBankCheck("2024-04-01")).checks.length,0);
  assert.equal((await db.query("SELECT total::int AS amount FROM qbo_txn")).rows[0].amount,20);
 }finally{globalThis.__p5Pool=old;if(url===undefined)delete process.env.DATABASE_URL;else process.env.DATABASE_URL=url;await db.close()}
});
