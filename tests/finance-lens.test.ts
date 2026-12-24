import {test} from "node:test";
import assert from "node:assert/strict";
import {localIntent,questionToDecision} from "../app/admin/finance/cash-forecast/questions.ts";
import {performance,possibleDuplicates,cashWindow,revenueGoal,trackerDays} from "../app/admin/finance/cash-forecast/insights.ts";
import {views,type Job,type Move,defaults,blank} from "../app/admin/finance/cash-forecast/model.ts";
import {schema} from "../app/admin/finance/cash-forecast/store.ts";

test("advisor understands cost, cadence and follow-ups without inventing dates or costs",()=>{
 const ask=(q:string)=>questionToDecision(q,localIntent(q),"2030-01-02");
 assert.deepEqual(ask("Can we hire someone at $65,000 a year with 22% benefits?"),{decision:{kind:"hire",amount:6500000,burden:22}});
 assert.deepEqual(ask("What if our next client payment is delayed by 30 days?"),{decision:{kind:"delay",days:30,nextOnly:true}});
 assert.deepEqual(ask("Can we increase monthly marketing to $11k?"),{decision:{kind:"marketing",amount:1100000}});
 assert.deepEqual(ask("How much revenue covers our overhead?"),{decision:{kind:"revenue"}});
 assert.deepEqual(ask("Can we spend $2,250 on equipment on 2030-04-01?"),{decision:{kind:"spend",amount:225000,start:"2030-04-01"}});
 assert.deepEqual(questionToDecision("What about $85k?",localIntent("What about $85k?"),"2030-01-02",{kind:"hire",amount:7000000,burden:19}),{decision:{kind:"hire",amount:8500000,burden:19}});
 for(const q of ["Can we hire a manager?", "Increase marketing by $300","Buy for $1200 or $1300?","Spend $22 on 2030-02-29","Should I buy at -$10?","Can we delay a payment?","Set marketing to $1,00"])assert.ok("clarify" in ask(q),q);
});
test("reserve releases change availability but are excluded from burn and income in all views",()=>{
 const days=trackerDays([[46023,100,40,0,0,50,5,0,10,65,95],[46024,95,10,0,0,6,4,0,0,85,95]],[[25,10,0,0,5],[0,10,0,0,0]],[[0],[130],[0],[30]]);
 for(const u of views){
  const x=cashWindow(days,days[0].date,days[1].date,u)!;
  assert.equal(x.incoming,5000);assert.equal(x.outgoing,6500);assert.equal(x.low.low,6500);
  assert.equal(x.close,9500);assert.equal(x.changeInHolds,-1000);
  assert.equal(x.rows.reduce((s,r)=>s+r.incoming-r.outgoing,0),-1500);
 }
 assert.throws(()=>trackerDays([[46023,100,40,0,0,50,5,0,10,65,500]],[[25,10,0,0,5]],[[0],[130],[0],[30]]));
 assert.throws(()=>trackerDays([[46023,null,0]],[[0]],[[0],[130],[0],[30]]));
});
test("break-even and incremental contribution solve the margin equation, rounded up",()=>{
 assert.deepEqual(revenueGoal(20001,20,10,100000,5000),{breakEven:100005,additional:50000});
 assert.equal(revenueGoal(500,19,20,1000,0)?.additional,null);
 assert.equal(revenueGoal(1,30,20,500,100)?.additional,0);
 assert.equal(revenueGoal(10,0,20,1000,0),null);
});
test("unpriced work blocks a combined budget and duplicate flags never drop entries",()=>{
 const j={contract:9000,approved:1000,actual:5000,earned:4000,budget:8000,gross:2000,remaining:3000,open:10,collected:100,committed:600} as Job;
 assert.equal(performance([j]).forecast,2000);
 assert.equal(performance([j]).variance,3000);
 assert.equal(performance([j,{...j,budget:0,gross:null}]).variance,null);
 const m={id:"1",job:4,kind:"Purchase",date:"2031-01-01",amount:-500,party:"Example"} as Move;
 assert.deepEqual([...possibleDuplicates([m,{...m,id:"2"},{...m,id:"3",job:8}])],["1","2"]);
});
test("saved plan validates work dates, cash overrides and scenario-only options",()=>{
 const b=defaults(),s=blank("Stress","test");b.cases=[s];
 s.overrun=10;s.excludeKinds=["Vehicle"];s.dates=[{job:3,start:"2030-03-01",finish:"2030-04-01"}];
 s.changes=[{id:"move",amount:100,date:"2030-03-03",skip:false}];
 assert.ok(schema.safeParse(b).success);
 s.dates[0].finish="2030-02-01";assert.ok(!schema.safeParse(b).success);
 s.dates=[];b.base.overrun=20;assert.ok(!schema.safeParse(b).success);
});
