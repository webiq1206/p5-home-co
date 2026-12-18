import {test} from "node:test";
import assert from "node:assert/strict";
import {renderDailyReport} from "../app/lib/finance/daily-report-render.ts";
import type {DailyReport,ProjectCard} from "../app/lib/finance/daily-report.ts";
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
