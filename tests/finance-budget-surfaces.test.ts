import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { fundingBoard, wipSchedule } from "../app/admin/finance/modules.ts";
import { estimateRow, totalFor } from "../app/admin/finance/margins/model.ts";
import { loadPortfolio } from "../app/lib/finance/dashboard.ts";
import { loadFinanceSettings } from "../app/lib/finance/settings.ts";

test("A new synced price and budget flow through jobs, margins, work in progress and funding without replaying a bill", async () => {
  const db = new PGlite();
  const old = globalThis.__p5Pool, url = process.env.DATABASE_URL;
  try {
    process.env.DATABASE_URL = "postgres://isolated";
    const pool = {query:(sql:string,args?:unknown[]) => db.query(sql,args),connect:async()=>({...pool,release(){}})};
    globalThis.__p5Pool = pool as unknown as typeof old;
    for (const file of ["001_init","003_finance","005_webhooks","006_lender_draws","009_assets_subcontracts","034_finance_dashboard"])
      await db.exec(readFileSync(new URL("../migrations/" + file + ".sql",import.meta.url), "utf8"));
    await db.exec(`
      INSERT INTO qbo_customer(qbo_id, display_name, raw, is_project) VALUES ('40','Fixture','{"ProjectId":"802"}',true);
      INSERT INTO p5_project(p5_id,name,division,project_type,contract_type,status,qbo_customer_id,contract_amount,current_budget,funding_buffer)
        VALUES ('A','Fixture','Boise Cabinet Co','Remodel','Fixed Price','Active','40',7800,7900,100);
      INSERT INTO setting(key,value) VALUES ('finance.officeHours.1',
        '{"management":1,"admin":0,"accounting":0,"included":0,"basis":"Fixture","draft":false,"version":1}');
      INSERT INTO qbo_connection(realm_id,access_cipher,refresh_cipher,access_expires_at,refresh_expires_at)
        VALUES ('test','unused','unused',now()+interval '1 hour',now()+interval '3 days');
      INSERT INTO qbo_sync_run(status,finished_at) VALUES ('succeeded',now());
      INSERT INTO qbo_txn(txn_type,qbo_id,txn_date,customer_qbo_id,total,balance,raw) VALUES
        ('Bill','10',current_date,null,3000,2400,'{}'),
        ('Invoice','11',current_date,'40',9500,9500,'{"ProjectRef":{"value":"802"}}'),
        ('Estimate','12',current_date,'40',10000,0,'{}');
      INSERT INTO qbo_txn_line(txn_type,qbo_id,line_no,item_qbo_id,amount,customer_qbo_id)
        VALUES ('Bill','10',1,'1',2000,'40'), ('Bill','10',2,'1',1000,'unrelated');
    `);
    const refresh = async (price:number, budget:number) => {
      const raw={TxnStatus:"Accepted", ProjectRef:{value:"802"},Line:[
        {Id:"1",DetailType:"SalesItemLineDetail",Amount:price,CostAmount:budget,Description:"Fixtures",SalesItemLineDetail:{ItemRef:{value:"1"},Qty:1,UnitPrice:price}}
      ]};
      await db.query("UPDATE qbo_txn SET raw=$1, total=$2 WHERE txn_type='Estimate'",[JSON.stringify(raw),price]);
      const [job] = await loadPortfolio(await loadFinanceSettings());
      const wip = await wipSchedule();
      const [funding] = await fundingBoard();
      return {job, wip, funding, margin: estimateRow(job)};
    };
    const initial = await refresh(10000,8000);
    const next = await refresh(11500,6250.35);
    for (const {job, wip, funding, margin} of [initial,next]) {
      assert.equal(job.liveCost, true);
      assert.equal(job.head.currentBudget,7900);
      assert.equal(job.head.contract,7800);
      assert.equal(job.result.paidCost,400);
      assert.equal(job.result.unpaidCost,1600);
      assert.equal(job.result.invoiced,9500);
      assert.equal(job.result.companyCost,125);
      assert.equal(wip.review.length,0);
      assert.equal(wip.totals.costToDate,2000);
      assert.equal(wip.totals.projectedGrossProfit,job.result.projectedGrossProfit);
      assert.equal(wip.totals.projectedFinalCost,job.result.estimateAtCompletion);
      assert.equal(wip.totals.earnedRevenue,job.result.earned);
      assert.equal(funding.nearTermRequirement,1700);
      assert.equal(funding.consumed,400);
      assert.equal(margin.profit, Math.round(job.result.projectedNetProfit*100));
    }
    assert.equal(initial.wip.totals.projectedGrossProfit,2000);
    assert.equal(next.wip.totals.projectedGrossProfit,5249.65);
    assert.equal(initial.funding.remainingCost,7600);
    assert.equal(next.funding.remainingCost,5850.35);
    assert.equal(initial.funding.recommendedDraw,500);
    assert.equal(next.funding.recommendedDraw,2000);
    assert.equal(next.margin.profit,512465);
    assert.equal(totalFor([next.margin]).profit,512465);
    // A revised base budget remains valid alongside fully matched, costed changes.
    next.job.linesWithoutBudget = 1;
    next.job.lines = [{}] as typeof next.job.lines;
    next.job.changeOrders = [{id:2,number:"1",title:"Linked change",price:200,cost:100,status:"approved",
      decidedOn:"2026-01-01",note:null,qboEstimateId:"14"}];
    assert.equal(estimateRow(next.job).profit,512465);
    next.job.liveCost = false;
    assert.equal(estimateRow(next.job).profit,null);
    await db.exec("INSERT INTO qbo_sync_run(status,finished_at) VALUES ('failed',now())");
    const stale = await refresh(12000,5800);
    assert.equal(stale.wip.rows.length,0);
    assert.equal(stale.wip.review.length,1);
    assert.equal(stale.funding.recommendedDraw,null);
    assert.equal(stale.margin.profit,null);
  } finally {
    globalThis.__p5Pool = old;
    if (url === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = url;
    await db.close();
  }
});
