import {test} from "node:test";
import assert from "node:assert/strict";
import {officeAllocation,officePlan,preserveAllowance,rateFor,validOffice} from "../app/lib/finance/office-budget.ts";
import {officeCoverage,shareCents,isOfficeTime,type OfficeJob} from "../app/lib/finance/office-coverage.ts";
import {costTarget} from "../app/lib/finance/cost-target.ts";

const p={management:240,admin:0,accounting:0,included:18000,version:1,draft:false,basis:"Approved"};
const keep={...p,locked:preserveAllowance(p)};
const a:OfficeJob={id:1,name:"Existing",status:"Active",plan:keep,start:"2026-12-01",finish:"2026-12-31",active:true,prior:0,posted:0};
const b:OfficeJob={...a,id:2,plan:{...p,management:80,included:0}};
const date="2026-12-18";

test("a locked office allowance cannot grow or change cost at the new rate",()=>{
  assert.equal(rateFor(officePlan(JSON.stringify(keep))),75);
  assert.equal(rateFor(p),125);
  assert.equal(officeAllocation(keep,18000)?.total,18000);
  assert.equal(officeAllocation(keep,18000)?.adjustment,0);
  assert.equal(officeAllocation(keep,17999),null);
  assert.equal(validOffice({...keep,management:241}),false);
  assert.equal(validOffice({...keep,included:21000}),false);
  assert.equal(validOffice({...keep,management:220,accounting:10,admin:10}),true);
  assert.throws(()=>preserveAllowance({...p,management:0}));
  const t=costTarget({contract:100000,office:keep,fixed:0,posted:10000,committed:0,baseline:85000,forecast:85300});
  assert.deepEqual([t.office,t.other,t.variance,t.profit,t.excess],[18000,62000,-5300,20000,5300]);
});
test("company retains undercoverage as jobs enter and leave, including caps and overlaps",()=>{
  let s=officeCoverage([a,b],date,3000000,12000);
  assert.deepEqual([s.budget?.uncovered,s.actual?.recovered,s.rows[0].share,s.rows[1].share],[200000,0,1800000,1000000]);
  s=officeCoverage([a,{...b,status:"Closed"}],date,3000000,0);
  assert.equal(s.budget?.uncovered,1200000);
  assert.equal(s.rows[0].share,1800000);
  s=officeCoverage([a,b],date,1400000,0);
  assert.deepEqual(s.rows.map(r=>r.share),[900000,500000]);
  assert.equal(officeCoverage([a],date,1400000,0).rows[0].share,1400000);
  assert.equal(officeCoverage([],date,45600,null).budget?.uncovered,45600);
});
test("recorded time displaces estimates, prior hours limit the job and late postings survive closeout",()=>{
  const s=officeCoverage([{...a,prior:230,posted:12},{...b,status:"Closed",posted:1}],date,null,120000);
  assert.deepEqual(s.rows.map(r=>[r.used,r.over,r.assigned]),[[10,2,75000],[1,0,12500]]);
  assert.equal(s.actual?.uncovered,32500);
  assert.equal(s.budget,null);
  assert.equal(isOfficeTime("Division 01: Project Management"),true);
  assert.equal(isOfficeTime("PB-01-31-04"),true);
  for(const label of ["Framing","Field labor","Outside accounting","Office supplies",null])assert.equal(isOfficeTime(label),false);
});
test("no life-of-job hours dumped into a month, no automatic spending on proposals",()=>{
  for(const j of [{...a,start:null},{...a,active:false},{...a,finish:"2026-12-15"},{...a,start:"2026-12-28"},{...a,status:"Cancelled"},{...a,plan:{...p,draft:true}}])
    assert.equal(officeCoverage([j],date,30000,null).rows[0].used,0);
  const dated={...b,active:false,plan:{...p,draft:true,monthPlan:{month:"2026-12",hours:13,source:"Internal phase plan"}}};
  assert.equal(officeCoverage([dated],date,500000,null).rows[0].share,162500);
  assert.equal(officeCoverage([dated],"2027-01-01",500000,null).rows[0].share,0);
  assert.equal(officeCoverage([{...a,finish:"2027-01-31"}],date,500000,null).rows[0].used,120);
});
test("rounding is deterministic, including one cent and an empty month",()=>{
  for(let pool=0;pool<=33;pool++){
    const w=[{id:3,limit:0},{id:1,limit:13},{id:2,limit:13}];
    const q=shareCents(pool,w);
    assert.equal([...q.byJob.values()].reduce((x,y)=>x+y,0)+q.uncovered,pool);
    assert.equal(q.byJob.get(3),0);
    assert.deepEqual(q.byJob,shareCents(pool,[...w].reverse()).byJob);
  }
});
