import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { readSources } from "../app/admin/finance/cash-forecast/sources.ts";
import { readPlan, commitPlan, authorized } from "../app/admin/finance/cash-forecast/store.ts";
import { prepareOrigins } from "../app/admin/finance/cash-forecast/scenario-origin.ts";
import { committedView } from "../app/admin/finance/cash-forecast/cfo.ts";
import { blank, defaults, day, plan, sum } from "../app/admin/finance/cash-forecast/model.ts";
import { loadCompany } from "../app/lib/finance/dashboard.ts";
import { loadFinanceSettings } from "../app/lib/finance/settings.ts";
test("isolated QuickBooks mirror, job costs, pipeline, permissions and audited plan", async t => {
    const db = new PGlite();
    const url = process.env.DATABASE_URL;
    const old = globalThis.__p5Pool;
    try {
        process.env.DATABASE_URL = "postgres://isolated";
        const pool = { query: (sql: string, args?: unknown[]) => db.query(sql, args), connect: async () => ({ ...pool, release() { } }) };
        globalThis.__p5Pool = pool as unknown as typeof old;
        for (const f of ["001_init", "003_finance","040_qbo_receipts", "005_webhooks", "006_lender_draws", "008_qbo_writes", "009_assets_subcontracts", "034_finance_dashboard"])
            await db.exec(readFileSync(new URL("../migrations/" + f + ".sql", import.meta.url), "utf8"));
        // The planner groups posted transactions by Boise business day. CI runs on UTC.
        await db.exec("SET TIME ZONE 'America/Boise'");
        assert.equal((await readSources()).fresh, false);
        await db.exec(`
    INSERT INTO app_user (email,full_name,role) VALUES ('test@example.invalid','Test','administrator');
    INSERT INTO qbo_connection (realm_id,access_cipher,refresh_cipher,access_expires_at,refresh_expires_at) VALUES ('test','fixture','fixture',now(),now()+interval '1 day');
    INSERT INTO qbo_sync_run(status,finished_at) VALUES ('succeeded',now());
    INSERT INTO qbo_account (qbo_id,name,account_type,current_balance,raw) VALUES
      ('1','Bank','Bank',10000,'{}'),('2','AR','Accounts Receivable',1500,'{}'),('3','AP','Accounts Payable',600,'{}'),('4','Visa','Credit Card',200,'{}');
    INSERT INTO qbo_account (qbo_id,name,account_type,current_balance,raw,sub_type) VALUES ('5','Unsettled','Other Current Asset',800,'{}','UndepositedFunds');
    INSERT INTO p5_project(p5_id,name,division,project_type,contract_type,status,qbo_customer_id,contract_amount,current_budget)
      VALUES ('Job-A','Kitchen','Boise Cabinet Co','Remodel','Fixed Price','Active','10',10000,7000);
    INSERT INTO qbo_txn(txn_type,qbo_id,txn_date,due_date,customer_qbo_id,total,balance,raw) VALUES
      ('Invoice','1',current_date,current_date+4,'10',4000,1500,'{}'),
      ('Bill','1',current_date,current_date+8,null,1000,600,'{}'),
      ('Transfer','2',current_date,null,null,900,0,'{}'),
      ('Payment','3',current_date,null,'10',2500,0,'{"Line":[{"Amount":2500,"LinkedTxn":[{"TxnType":"Invoice","TxnId":"1"}]}]}'),
      ('Purchase','4',current_date,null,null,200,0,'{"PaymentType":"CreditCard"}'),
      ('Estimate','5',current_date,null,'10',4000,0,'{"TxnStatus":"Pending"}');
    INSERT INTO qbo_txn_line(txn_type,qbo_id,line_no,amount,customer_qbo_id) VALUES ('Bill','1',1,1000,'10');
    INSERT INTO project_milestone(project_id,name,amount,expected_on,qbo_invoice_id)
      VALUES(1,'Billed deposit',4000,current_date+1,'1'),(1,'Finish',6000,current_date+45,null);
    INSERT INTO subscription_registry(vendor_name,product,amount,next_renewal) VALUES ('Example','Tool',100,current_date+2);
   `);
        await db.exec(`INSERT INTO qbo_customer(qbo_id,display_name,parent_qbo_id,raw) VALUES ('cost-only','Child job','parent','{}');
          INSERT INTO qbo_txn_line(txn_type,qbo_id,line_no,amount,customer_qbo_id) VALUES ('Bill','1',2,0,'cost-only')`);
        const data = await readSources();
        assert.ok(data.register?.issues.some(s=>s.includes("Child job")));
        await db.exec(`DELETE FROM qbo_txn_line WHERE customer_qbo_id='cost-only';
          DELETE FROM qbo_customer WHERE qbo_id='cost-only'`);
        assert.equal(data.register?.documents.find(r=>r.kind==="Invoice"&&r.id==="1")?.job,1);
        assert.equal(data.register?.documents.find(r=>r.kind==="Estimate"&&r.id==="5")?.problem,"No project reference");
        assert.equal(data.bank, 1000000);
        assert.equal(data.undeposited, 80000);
        assert.equal(data.fresh, true);
        assert.equal(data.ar, 150000);
        assert.equal(data.ap, 60000);
        assert.equal(data.pipeline.length, 1);
        const base = plan(data, defaults(), "Expected");
        assert.equal(sum(base.events.filter(e => e.job === 1 && e.amount > 0)), 750000);
        assert.equal(sum(base.events.filter(e => e.job === 1 && e.amount < 0)), -660000);
        assert.equal(base.events.filter(e => e.kind === "Subscription").length, 36 + Number(!data.today.endsWith("-01") && day(data.today,2).slice(0,7)===data.today.slice(0,7)));
        assert.equal(base.events.filter(e => e.kind === "Transfer" || e.kind === "Payment" || e.kind === "Purchase").length, 0);
        assert.equal(sum(base.events.filter(e => e.kind === "Card payment")), -20000);
        // Refresh only the mirror. Check that a card credit keeps its sign, an
        // expired report falls back to account balances and no data is double counted.
        const raw = { Rows: { Row: [["1", "10,000.00"], ["2", "1,500.00"], ["3", "600.00"], ["4", "-62.90"]].map(([id, value]) => ({ ColData: [{ id }, { value }] })) } };
        await db.query("INSERT INTO qbo_report(report_key,period_end,raw) VALUES ('cash-balance',$1,$2::jsonb)", [data.today, JSON.stringify(raw)]);
        const checked = await readSources();
        assert.ok(checked.balanceSync);
        assert.equal(checked.bank, data.bank);
        assert.equal(checked.cards, 0);
        await db.exec("UPDATE qbo_report SET synced_at=now()-interval '37 hours'");
        const stale = await readSources();
        assert.equal(stale.cards, 20000);
        assert.ok(!stale.balanceSync);
        assert.equal(authorized(null), false);
        for (const role of ["project_manager", "sales_rep", "lead_coordinator", "vendor", "client"])
            assert.equal(authorized({ role, isActive: true }), false);
        assert.equal(authorized({ role: "administrator", isActive: false }), false);
        assert.equal(authorized({ role: "manager", isActive: true }), true);
        const { book, version } = await readPlan();
        assert.equal(version, "0");
        book.rules.burn = 100000;
        assert.equal((await commitPlan(1, version, book)).ok, true);
        assert.equal((await commitPlan(1, version, defaults())).ok, false);
        assert.equal((await readPlan()).book.rules.burn, 100000);
        assert.equal((await db.query("SELECT * FROM qbo_txn")).rows.length, 6);
        assert.equal((await db.query("SELECT * FROM finance_audit")).rows.length, 1);
        await t.test("verify saved scenario comparisons against the server and restore an audited pair",async()=>{
            const saved=await readPlan();
            const caseDraft={...saved.book,cases:[{...blank("Timing review","review-case"),keepOrigin:true}]};
            const computed=prepareOrigins(committedView(await readSources()),saved.book,caseDraft);
            assert.ok(computed.ok);
            const altered=structuredClone(computed.book);
            altered.cases[0].origin!.operating.schedule="0000000000000000";
            assert.equal((await commitPlan(1,saved.version,altered)).ok,false);
            assert.equal((await commitPlan(1,saved.version,computed.book)).ok,true);
            assert.equal((await commitPlan(1,(await readPlan()).version,altered)).ok,false);
            assert.equal((await commitPlan(1,(await readPlan()).version,saved.book)).ok,true);
            assert.equal((await commitPlan(1,(await readPlan()).version,computed.book)).ok,true);
            assert.equal((await commitPlan(1,(await readPlan()).version,saved.book)).ok,true);
        });
        await db.exec(`
          UPDATE p5_project SET contract_amount=0;
          UPDATE qbo_txn SET due_date=null WHERE txn_type='Bill';
          INSERT INTO qbo_txn(txn_type,qbo_id,txn_date,due_date,total,po_status,raw)
             VALUES ('PurchaseOrder','10',current_date,current_date+6,2100,'Open','{}'),
                    ('PurchaseOrder','11',current_date,null,900,'Closed','{}');
          INSERT INTO qbo_txn_line(txn_type,qbo_id,line_no,amount,customer_qbo_id) VALUES
             ('PurchaseOrder','10',1,1100,'10'),('PurchaseOrder','10',2,0,'10'),('PurchaseOrder','11',1,900,'10');
        `);
        const report={rows:[{id:"9",name:"Campaign",account:"Advertising",project:"",customer:"",amount:30000,
            vendor:"Sample",date:data.today,end:"",repeat:"Monthly",source:"Purchase"}],review:[]};
        await db.query("INSERT INTO qbo_report(report_key,raw) VALUES ('cash-recurring:test',$1::jsonb)",[JSON.stringify(report)]);
        const updated=await readSources(), rolled=plan(updated,defaults(),"Expected");
        assert.ok(updated.recurringSync);
        assert.equal(rolled.events.filter(m=>m.kind==="Advertising").length,36+Number(!updated.today.endsWith("-01")));
        assert.equal(rolled.events.find(m=>m.kind==="Bill")?.date,data.today);
        assert.equal(sum(rolled.events.filter(m=>m.kind==="Purchase order")),-110000);
        assert.equal(sum(rolled.events.filter(m=>m.job===1 && m.amount<0)),-660000);
        assert.equal(rolled.events.some(m=>m.source==="Milestone"),false);
        // The registry labels imported project customers Active by default.
        // Invoices and orders remain real, even with no signed project.
        await db.exec("UPDATE p5_project SET origin='quickbooks',contract_amount=10000");
        const imported=await readSources();
        const unconfirmed=plan(imported,defaults(),"Expected");
        assert.equal(unconfirmed.jobs[0].stage,"Potential");
        assert.equal(sum(unconfirmed.events.filter(m=>m.job===1&&m.amount>0)),150000);
        assert.equal(sum(unconfirmed.events.filter(m=>m.job===1&&m.amount<0)),-170000);
        const reviewed=defaults();
        reviewed.decisions=[{id:1,stage:"Upcoming",basis:imported.jobs[0].basis!}];
        assert.ok((await commitPlan(1,(await readPlan()).version,reviewed)).ok);
        const verified=plan(imported,(await readPlan()).book,"Expected");
        assert.equal(sum(verified.events.filter(m=>m.job===1&&m.amount>0)),750000);
        await db.exec("UPDATE project_milestone SET amount=8500 WHERE qbo_invoice_id IS NULL");
        const limited=plan(await readSources(),reviewed,"Expected");
        assert.equal(limited.jobs[0].capped,250000);
        assert.equal(sum(limited.events.filter(m=>m.job===1&&m.amount>0)),750000);
        await db.exec("UPDATE p5_project SET status='Closed'");
        const closed=plan(await readSources(),reviewed,"Expected");
        assert.equal(closed.jobs[0].stage,"Completed");
        assert.ok(closed.jobs[0].stale);
        assert.equal(sum(closed.events.filter(m=>m.job===1&&m.amount>0)),150000);
        assert.equal(sum(closed.events.filter(m=>m.job===1&&m.amount<0)),-170000);
        await db.exec("UPDATE qbo_txn SET balance=0 WHERE txn_type IN ('Invoice','Bill')");
        const paid=plan(await readSources(),reviewed,"Expected");
        assert.equal(paid.events.filter(m=>["Invoice","Bill"].includes(m.kind)).length,0);
        await t.test("only a complete account sync and matching balance sheet can retire an obsolete payable from totals", async () => {
            await db.exec(`
              BEGIN;
              UPDATE qbo_connection SET connected_at=now()-interval '2 days';
              UPDATE qbo_sync_run SET started_at=now()-interval '10 minutes',
                finished_at=now()-interval '3 minutes',entities='{"Account":6}';
              UPDATE qbo_account SET synced_at=now()-interval '7 minutes',
                current_balance=CASE WHEN qbo_id IN ('2','3') THEN 0 ELSE current_balance END;
              INSERT INTO qbo_account(qbo_id,name,account_type,current_balance,active,raw,synced_at) VALUES
                ('6','Archived','Expense',0,false,'{}',now()-interval '7 minutes'),
                ('7','Old payable','Accounts Payable',-93.42,true,'{"Id":"7"}',now()-interval '1 day');
            `);
            const settings=await loadFinanceSettings();
            const check=async (current:string,old?:string)=>{
                // Zero balance rows may be omitted by the provider.
                const lines=[["1","10,000.00"],["4","-62.90"]];
                if(current)lines.push(["3",current]);
                if(old)lines.push(["7",old]);
                const raw={Rows:{Row:lines.map(([id,value])=>({ColData:[{id},{value}]}))}};
                await db.query("UPDATE qbo_report SET synced_at=now(),raw=$1::jsonb WHERE report_key='cash-balance'",[JSON.stringify(raw)]);
            };
            const history=async()=> (await db.query("SELECT * FROM qbo_account ORDER BY qbo_id")).rows;
            const before=await history();
            const discrepancies=(s:Awaited<ReturnType<typeof readSources>>)=>
                s.warnings.filter(text=>/accounts payable|missing from the balance sheet/i.test(text));
            const liabilities=async()=> (await loadCompany(settings)).liabilities.byGroup;
            await check("");
            const clean=await readSources();
            assert.equal(clean.ap,0);
            assert.deepEqual(discrepancies(clean),[]);
            assert.equal(clean.cards,0);
            assert.equal((await liabilities()).accounts_payable,0);
            assert.equal((await liabilities()).credit_cards,-62.90);
            assert.deepEqual(await history(),before);
            for(const [reason,sql] of [
                ["incomplete account count",`UPDATE qbo_sync_run SET entities='{"Account":5}'`],
                ["missing account count",`UPDATE qbo_sync_run SET entities='{}'`],
                ["failed refresh","UPDATE qbo_sync_run SET status='failed'"],
                ["outdated report","UPDATE qbo_report SET synced_at=now()-interval '37 hours' WHERE report_key='cash-balance'"],
                ["no current payable","UPDATE qbo_account SET active=false WHERE qbo_id='3'"],
                ["unpaid bill","UPDATE qbo_txn SET balance=50 WHERE txn_type='Bill'"]
            ]){
                await db.exec("SAVEPOINT caution");
                await db.exec(sql);
                assert.ok(discrepancies(await readSources()).length,reason);
                assert.equal((await liabilities()).accounts_payable,-93.42,reason);
                await db.exec("ROLLBACK TO SAVEPOINT caution");
            }
            await check("","-41.92");
            assert.ok(discrepancies(await readSources()).length);
            assert.equal((await liabilities()).accounts_payable,-41.92,"fresh report still lists the older account");
            await check("-28.10");
            await db.exec("UPDATE qbo_account SET current_balance=-28.10 WHERE qbo_id='3'");
            assert.ok(discrepancies(await readSources()).some(s=>/accounts payable/i.test(s)));
            assert.ok((await loadCompany(settings)).liabilities.groups.some(g=>
                g.accounts.some(a=>a.qboId==="3"&&a.balance===-28.10)),"keep a current vendor credit visible");
            await db.exec("ROLLBACK");
        });
        await db.exec("UPDATE qbo_connection SET realm_id='another'");
        assert.equal((await readSources()).moves.some(m=>m.template),false);
    }
    finally {
        globalThis.__p5Pool = old;
        if (url === undefined)
            delete process.env.DATABASE_URL;
        else
            process.env.DATABASE_URL = url;
        await db.close();
    }
});
