import {test} from "node:test";
import assert from "node:assert/strict";
import {renderDailyReport} from "../app/lib/finance/daily-report-render.ts";
import {laborLine,laborTotals} from "../app/lib/finance/p5-labor.ts";
import {dailyLabor,snapshotCurrent,type DailyReport,type ProjectCard} from "../app/lib/finance/daily-report.ts";
const job:ProjectCard={p5Id:"EXAMPLE",name:"Sample",division:"Service",customer:null,qboCustomerId:"x",status:"Active",contractValue:5000,
  originalBudget:4025.1,currentBudget:4025.1,committed:0,actualCost:60.25,remainingBudget:3964.85,budgetUsedPct:1.5,invoiced:0,paymentsReceived:0,customerBalance:5000,
  outstandingInvoices:0,outstandingBills:0,projectedGrossProfit:974.9,projectedMarginPct:19.5,targetMarginPct:20,health:"ACTION REQUIRED",
  healthReasons:["Below net floor"],problems:[],p5Labor:372.89,overhead:627.11,projectedNet:347.79,netMargin:6.96};
const message=(p:ProjectCard)=>{
  const report:DailyReport={coversDate:"2026-04-01",generatedAt:"2026-04-01T00:00:00Z",qboConnected:true,lastSyncAt:null,company:null,
    attention:{critical:0,urgent:0,warning:0,items:[]},projects:[p],upcoming:[],limitations:[],txns:[]};
  return renderDailyReport(report,[],"https://example.org");
};
test("both daily summaries show internal cost inside the budget and net after payroll overlap",()=>{
  const m=message(job);
  for(const body of [m.text,m.html])for(const value of ["$4,025.10","$60.25","$372.89","$627.11","$347.79","6.96%"])
    assert.ok(body?.includes(value),value);
});
test("daily report marks missing net as pending and supports previously saved snapshots",()=>{
  const p={...job,currentBudget:0,projectedMarginPct:null,netMargin:null,projectedNet:null,overhead:null};
  const m=message(p);
  assert.match(m.html??"",/pending/);assert.match(m.text??"",/Forecast net pending/);
  assert.doesNotMatch(message({...p,p5Labor:undefined}).text??"",/NaN|undefined/);
});
test("daily report compares new jobs to a net target without claiming a gross target",()=>{
  const m=message({...job,targetMarginPct:45,netTarget:20,costLimit:4000,roomAfterForecast:-652.21,targetBasis:"Net contract"});
  for(const body of [m.text,m.html]){
    for(const value of ["20%","$4,000.00","652.21","Net contract"])assert.ok(body?.includes(value),value);
    assert.doesNotMatch(body??"",/goal 45%/);
  }
});

test("daily report separates included office pay from field work without a second charge",()=>{
  const plan={management:16,admin:0,accounting:0,draft:false,basis:"Original plan",version:1,
    included:1200,locked:{rate:75,total:1200}};
  const split=dailyLabor(1200,{amount:2700,covered:1200},plan);
  assert.equal(split.officeInBudget,1200);
  assert.equal(split.otherLabor,1500);
  const m=message({...job,...split,overhead:0});
  for(const body of [m.text,m.html]){
    assert.match(body,/16 hours × \$75.00 = \$1,200.00/);
    assert.match(body,/Other labor tags to check/);
    assert.match(body,/\$1,500.00/);
    assert.doesNotMatch(body,/\$2,700.00|\$372.89/);
  }
});

test("daily office plans show role hours, draft exclusion, and separately budgeted amounts",()=>{
  const plan={management:3,admin:1,accounting:0.75,draft:false,basis:"Recorded",version:1,included:0};
  const fields={amount:0,covered:0};
  const extra=message({...job,...dailyLabor(0,fields,plan),overhead:593.75});
  for(const body of [extra.text,extra.html]){
    assert.match(body,/4.75 hours × \$125.00 = \$593.75/);
    assert.match(body,/3 \/ 1 \/ 0.75/);
    assert.match(body,/Office work inside job budget/);
    assert.match(body,/\$0.00/);
  }
  const draft=message({...job,...dailyLabor(null,fields,{...plan,draft:true}),overhead:null,projectedNet:null,netMargin:null});
  for(const body of [draft.text,draft.html]){
    assert.match(body,/Draft office work, excluded from margin/);
    assert.match(body,/pending/);
  }
  assert.equal(dailyLabor(null,fields,null).officeInBudget,null);
});

test("mixed management and outside costs require an explicit split before using a margin",()=>{
  const bundle={title:"Management and general conditions",code:"01-31-03",tagged:true,vendor:false,
    budget:2500,remaining:2500,committed:0,time:0,saved:null};
  const unknown=laborTotals([laborLine(bundle)]);
  assert.equal(unknown.amount,0);
  assert.equal(unknown.invalid,true);
  const approved=laborTotals([laborLine({...bundle,saved:{amount:1200,covered:1200}})]);
  assert.equal(approved.amount,1200);
  assert.equal(approved.invalid,false);
  const allExternal=laborTotals([laborLine({...bundle,saved:{amount:0,covered:0}})]);
  assert.equal(allExternal.invalid,false);
  assert.equal(allExternal.covered,0);
});

test("daily figures require the latest sync to succeed within 36 hours",()=>{
  const now=new Date('2026-01-04T12:00:00Z');
  assert.equal(snapshotCurrent(true,now,"succeeded",now),true);
  for(const status of ["running","failed",null])assert.equal(snapshotCurrent(true,now,status,now),false);
  assert.equal(snapshotCurrent(false,now,"succeeded",now),false);
  assert.equal(snapshotCurrent(true,null,"succeeded",now),false);
  assert.equal(snapshotCurrent(true,new Date('2026-01-03T00:00:00Z'),"succeeded",now),false);
});
