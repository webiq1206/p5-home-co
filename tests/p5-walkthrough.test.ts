import test from "node:test";
import assert from "node:assert/strict";
import {services,plan,nextStep,sourceKey,allowed,validHouzz,validService,type Service} from "../app/admin/walkthrough/guide.ts";

const opts={service:"handyman" as Service,complex:false,permits:false,design:false};
for(const service of Object.keys(services) as Service[]) {
  test(service+" requires every approval in sequence",()=>{
    const o={...opts,service};
    const stages=plan(o);
    assert.equal(stages[0].tab,"record");
    assert.equal(stages.at(-1)?.title,"Close the scope");
    assert.equal(stages.length,["handyman","re10","remodel"].includes(service)?9:10);
    for (let i=0;i<stages.length;i++) {
      const current={step:i,version:i+1};
      const marks=stages[i].checks.map((_,n)=>String(n));
      assert.equal(nextStep(o,current,i+1,false,[],true,""),i);
      assert.throws(()=>nextStep(o,current,i+1,true,marks.slice(1),true,"proof"),/missing/);
      assert.throws(()=>nextStep(o,current,i+1,true,marks.length===1?["0","0"]:marks.map(()=>"0"),true,"proof"),/missing/);
      assert.throws(()=>nextStep(o,current,i+1,true,marks,true,"   "),/missing/);
      assert.throws(()=>nextStep(o,current,i,true,marks,true,"proof"),/stale/);
      if(i>=2)assert.throws(()=>nextStep(o,current,i+1,true,marks,false,"proof"),/manager/);
      assert.equal(nextStep(o,current,i+1,true,marks,true,"proof"),i+1);
    }
    assert.throws(()=>nextStep(o,{step:stages.length,version:9},9,true,[],true,"proof"),/stale/);
  });
}
test("scope identity and record keys",()=>{
  const a={kind:"lead" as const,id:4},b={kind:"job" as const,id:4};
  assert.equal(sourceKey(a,9),sourceKey(b,9));
  assert.notEqual(sourceKey(a,null),sourceKey(b,null));
  assert.throws(()=>sourceKey(a,0));
  assert.throws(()=>sourceKey({...b,id:NaN},null));
  assert.equal(validService("constructor"),false);
  assert.equal(validService("toString"),false);
});
test("Houzz links only accept project numbers",()=>{
  assert(validHouzz("987654"));
  assert(validHouzz(""));
  for(const unsafe of ["0","-1","https://example.org","../3","2?x=1","1/9","987 654"])assert(!validHouzz(unsafe));
});
test("lead assignments do not imply job permissions",()=>{
  assert(!allowed("sales_rep","job",true,true));
  assert(!allowed("sales_rep","lead",false,false));
  assert(allowed("sales_rep","lead",true,false));
  assert(allowed("manager","job",false,false));
  assert(allowed("administrator","job",false,false));
  assert(!allowed("project_manager","job",true,true));
});
test("escalate by complexity, approvals and scope",()=>{
  assert.equal(plan({...opts,complex:true}).length,10);
  assert.equal(plan({...opts,design:true}).length,10);
  assert.match(JSON.stringify(plan({...opts,permits:true})),/inspection dates/);
  assert.match(JSON.stringify(plan({...opts,service:"design"})),/Do not release construction/);
  assert.match(JSON.stringify(plan({...opts,service:"cabinet-product"})),/shop drawings/);
});
