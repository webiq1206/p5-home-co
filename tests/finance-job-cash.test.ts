import {test} from "node:test";
import assert from "node:assert/strict";
import {buildSummary,invoiceContext,jobTitle} from "../app/admin/finance/cash-forecast/map-job-cash.ts";

const range={start:"2031-01-01",end:"2031-12-31"};
const quote={number:"12",price:95000,cost:78000,labor:3000,scheduled:70000,credit:7000,source:"guide" as const};
const job={id:8,name:"Example Customer: Example - Remodel - 123 Main St",constructionPlan:quote};
const jobs=[job],selected=new Set([8]);
const move=(planPhase:string,amount:number,date="2031-03-05")=>({job:8,planPhase,amount,date});
const draw=(phase:string,amount:number)=>({...move("",amount),progress:{phase,gross:amount,direct:0,credit:0,ref:"",condition:""}});
const events=[draw("garage",12000),move("garage",-10000),draw("house",51000),move("house",-42500),
 move("planning",-2500),move("house",1200,"2032-01-02"),{...move("garage",50000),job:9}];

test("each construction phase is counted once, separately from planning and other jobs",()=>{
 const [row]=buildSummary({jobs,selected,events},range);
 assert.equal(row.name,"Example - Remodel");
 assert.deepEqual(row.parts.map(p=>[p.title,p.incoming,p.outgoing]),[
   ["Preconstruction",0,2500],["Garage",12000,10000],["House",51000,42500]
 ]);
 assert.ok(row.phases.every(p=>p.state==="Included"));
 assert.equal(jobTitle("Standalone"),"Standalone");
});
test("a quote alone never claims both phases are included",()=>{
 const part=buildSummary({jobs,selected,events:[draw("garage",12000),move("house",-1000)]},range)[0];
 assert.deepEqual(part.phases.map(p=>p.state),["Receipts only","Costs only"]);
 const cases:[Partial<typeof job>&{previewHiddenPhases?:string[];constructionExcluded?:boolean;constructionReview?:boolean},string[]][]=[
  [{...job,previewHiddenPhases:["garage"]},["Off","No payments"]],
  [{...job,constructionExcluded:true},["Off","Off"]],
  [{...job,constructionPlan:undefined,constructionReview:true},["Check estimate","Check estimate"]]
 ];
 for(const [input,expected] of cases){
   const [row]=buildSummary({jobs:[{...job,...input}],selected,events:[]},range);
   assert.deepEqual(row.phases.map(p=>p.state),expected);
 }
});

test("prior credits stay outside cash and cannot imply a zero when records are stale or missing",()=>{
 const invoice={id:"Invoice:1",kind:"Invoice",number:"1",job:8,customer:"Client",status:"Part paid",
   date:"2030-11-23",amount:40000,open:15000};
 const doc={kind:"Invoice" as const,id:"1",number:"1",name:"Client",job:8,status:"",amount:40000,balance:15000,problem:""};
 const raw={register:{documents:[doc],issues:[],active:1,linked:1},today:"2030-12-27",fresh:true,connected:true};
 const f={jobs,events},before=structuredClone(f);
 assert.equal(invoiceContext([invoice],raw,range,f)?.applied?.get(8),25000);
 for(const patch of [{connected:false},{fresh:false},{register:undefined}])
   assert.equal(invoiceContext([invoice],{...raw,...patch},range,f)?.applied,null);
 assert.equal(invoiceContext([],raw,range,f)?.applied,null);
 assert.equal(invoiceContext([invoice],raw,{start:"2032-01-01",end:"2032-12-31"},f),undefined);
 assert.deepEqual(f,before);
});
