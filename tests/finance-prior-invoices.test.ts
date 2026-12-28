import {test} from "node:test";
import assert from "node:assert/strict";
import {priorInvoices} from "../app/admin/finance/cash-forecast/map-prior.ts";
import type {Register} from "../app/admin/finance/cash-forecast/job-register.ts";

const invoice={id:"Invoice:a",kind:"Invoice",date:"2030-12-11",number:"7",job:1,customer:"Client",status:"Part paid",amount:53000,open:7000};
const doc={kind:"Invoice" as const,id:"a",number:"7",name:"Client",job:1,status:"",amount:53000,balance:7000,problem:""};
const register:Register={documents:[doc],issues:[],active:1,linked:1};
const span={start:"2031-01-01",end:"2031-12-31"};
const forecast={jobs:[{id:1,name:"First"},{id:2,name:"Second"}],events:[
 {job:1,date:"2031-01-01",amount:7000},{job:1,date:"2031-12-31",amount:-6500},
 {job:2,date:"2031-01-09",amount:-1100},{job:1,date:"2032-01-01",amount:51000},
 {job:1,date:"2030-12-31",amount:15500},{job:0,date:"2031-01-01",amount:-8200}
]};
const today="2030-12-27";
test("compare invoice credits only, without posting history or changing the schedule",()=>{
 const before=structuredClone(forecast);
 const docs=[invoice,...["Estimate","Deposit","Payment","CreditMemo"].map(kind=>({...invoice,kind})),
  {...invoice,id:"Invoice:b",date:"2029-12-31"},{...invoice,id:"Invoice:c",date:"2030-12-30"},
  {...invoice,id:"Invoice:d",status:"Void"},{...invoice,id:"Invoice:e",amount:0,open:0}];
 const result=priorInvoices(docs,register,today,span,forecast);
 assert.equal(result.review,false);
 assert.deepEqual([result.byJob,result.other,result.total,result.invoices.length],[46000,0,46000,1]);
 assert.deepEqual(result.planned.map(r=>[r.incoming,r.outgoing,r.applied]),[[7000,6500,46000],[0,1100,0]]);
 assert.deepEqual(forecast,before);
});
test("turning off a project only moves its history to other jobs",()=>{
 const result=priorInvoices([invoice],register,today,span,{jobs:forecast.jobs.slice(1),events:forecast.events.slice(2,3)});
 assert.equal(result.review,false);
 assert.deepEqual([result.byJob,result.other,result.total],[0,46000,46000]);
});
test("missing, duplicated or ambiguous data must not look verified",()=>{
 for(const input of [undefined,[],[invoice,invoice],[{...invoice,date:""}],[{...invoice,open:null}],
    [{...invoice,job:2}],[{...invoice,amount:80000}]]){
  assert.equal(priorInvoices(input,register,today,span,forecast).review,true);
 }
 assert.ok(priorInvoices([invoice],undefined,today,span,forecast).review);
 assert.ok(priorInvoices([invoice],{...register,documents:[{...doc,problem:"Check currency"}]},today,span,forecast).review);
});
