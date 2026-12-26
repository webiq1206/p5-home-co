import {test} from "node:test";
import assert from "node:assert/strict";
import {projectBooks,type NativeBudget,type SalesDoc} from "../app/lib/finance/project-books.ts";
import type {ProjectView,BudgetLineView} from "../app/lib/finance/dashboard.ts";
import type {Job} from "../app/admin/finance/cash-forecast/model.ts";
import {budgetCoverage,checkJobBudget} from "../app/admin/finance/cash-forecast/budget-coverage.ts";

const link={unique_job:true,leaf:true,cap:false};
const item=(id:string,title:string,price:number,cost?:number)=>({
  Id:id,Description:title,DetailType:"SalesItemLineDetail",Amount:price,CostAmount:cost,
  SalesItemLineDetail:{ItemRef:{value:id,name:"Div 10 Plumbing"},Qty:1}
});
const good:SalesDoc={txn_type:"Estimate",qbo_id:"42",doc_number:"1000",total:"100",balance:null,
 raw:{TxnStatus:"Accepted",ProjectRef:{value:"678"},TotalCostAmount:80,
 Line:[item("1","10-01-01 Supply",60,45),item("2","10-01-02 Drain",40,35)]}};
const job={id:1,name:"Sample",contract:10000,accepted:true} as Job;
function project(s:SalesDoc=good,lines:BudgetLineView[]=[],native:NativeBudget|null=null):ProjectView{
 const books=projectBooks([s],[],lines,native);
 return {head:{id:1,status:"Active",contractType:"Fixed Price",qboCustomerId:"5"},
   result:{revisedContract:100,revisedBudget:80},lines,linesWithoutBudget:0,costs:[],
   books:{...books,stale:false,connected:true,project:"678",budgetId:native?.id||""}} as unknown as ProjectView;
}
const fromLines=(...lines:NonNullable<SalesDoc["raw"]["Line"]>):SalesDoc=>({...good,raw:{...good.raw,Line:lines}});

test("complete accepted estimate needs no separate budget object, and no posted invoice changes its original costs",()=>{
 const p=project();
 p.books!.lines.push(...projectBooks([{...good,txn_type:"Invoice"}],[],[]).lines);
 const row=checkJobBudget(p,job,link);
 assert.equal(row.matched,true);
 assert.equal(row.original,8000);
 assert.equal(row.costs,2);
 assert.equal(row.codes,2);
 assert.equal(row.price,10000);
 assert.deepEqual(row.issues,[]);
 assert.equal(checkJobBudget(p,job,{...link,unique_job:false}).matched,false);
 assert.equal(checkJobBudget(p,job,{...link,leaf:false}).matched,false);
 p.books!.project="679";
 assert.equal(checkJobBudget(p,job,link).matched,false);
});

test("the P5 budget cannot fill in a missing QuickBooks cost or conceal two opposing variances",()=>{
 const local=[{id:1,costCode:"10-01-01",title:"Supply",division:"10",price:60,budget:45},
   {id:2,costCode:"10-01-02",title:"Drain",division:"10",price:40,budget:35}] as BudgetLineView[];
 const missing=checkJobBudget(project(fromLines(item("1","10-01-01 Supply",60),item("2","10-01-02 Drain",40,35)),local),job,link);
 assert.equal(missing.original,null);
 assert.equal(missing.costs,1);
 assert.equal(missing.items[0].line,"1");
 assert.equal(missing.amountIssue,true);
 assert.equal(checkJobBudget(project(good,local),job,link).matched,true);
 local[0].budget=40;local[1].budget=40;
 assert.equal(checkJobBudget(project(good,local),job,link).items.length,2);
 local[0].budget=45;local[1].budget=35;
 local[0].price=50;local[1].price=50;
 assert.equal(checkJobBudget(project(good,local),job,link).items.length,2);
});

test("a price balancing row, disputed costs, stale books and locked replacement costs cannot prove original amounts",()=>{
 const sample=item("1","10-01-01 Test",100,0);
 const nested=fromLines({...sample,SalesItemLineDetail:{...sample.SalesItemLineDetail,CostAmount:80}});
 assert.equal(checkJobBudget(project(nested),job,link).original,8000);
 const clash=fromLines({...sample,CostAmount:75,SalesItemLineDetail:{...sample.SalesItemLineDetail,CostAmount:80}});
 assert.equal(checkJobBudget(project(clash),job,link).original,null);
 assert.equal(checkJobBudget(project(fromLines({...sample,Amount:99,CostAmount:80})),job,link).matched,false);
 const native={id:"25",project:"678",updated:new Date().toISOString(),state:"LOCKED",
    items:["1","2"].map(id=>({key:"b"+id,item:id,account:"",price:null,label:"Test",cost:4000}))};
 assert.equal(checkJobBudget(project(good,[],native),job,link).matched,false);
 const stale=project();
 stale.books!.stale=true;
 assert.equal(checkJobBudget(stale,job,link).matched,false);
});

test("a genuine division alone is partial evidence, a credit never counts as another priced work line",()=>{
 const s=fromLines(item("1","Supply",125,80),item("2","Discount",-25));
 const row=checkJobBudget(project(s),job,link);
 assert.equal(row.matched,false);
 assert.equal(row.price,10000);
 assert.equal(row.costs,1);
 assert.equal(row.priced,1);
 assert.equal(row.codes,0);
 assert.equal(row.amountIssue,false);
});

test("caps, completed work, proposal-only jobs and failed refreshes remain distinct",()=>{
 const projects=[project(),project(),project(),project()],jobs:Job[]=[],links=new Map();
 projects.forEach((p,i)=>{
   p.head.id=i+1;
   jobs.push({...job,id:i+1});
   links.set(i+1,{...link,cap:i===1});
 });
 projects[2].head.status="Closed";projects[2].books!.stale=true;
 projects[3].head.status="Proposal";projects[3].books=undefined;
 jobs[3].accepted=false;jobs[3].contract=0;
 const c=budgetCoverage(projects,jobs,links,true);
 assert.equal(c.total,3);assert.equal(c.matched,1);assert.equal(c.caps,1);
 assert.equal(c.review,1);assert.equal(c.other,1);assert.equal(c.activeReview,0);
 assert.equal(c.rows.find(r=>r.cap)?.original,null);
 const stale=budgetCoverage(projects,jobs,links,false);
 assert.equal(stale.matched,0);assert.equal(stale.review,3);assert.equal(stale.activeReview,2);
});
