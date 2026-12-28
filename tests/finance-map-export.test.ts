import {test} from "node:test";
import assert from "node:assert/strict";
import {defaults,plan,type Snapshot} from "../app/admin/finance/cash-forecast/model.ts";
import {decisions} from "../app/admin/finance/cash-forecast/cfo.ts";
import {mapFor} from "../app/admin/finance/cash-forecast/map-reserves.ts";
import {mapExportData} from "../app/admin/finance/cash-forecast/map-export.ts";

const today="2031-01-01",bank=20_000_000,share=2500,reserve=10_000_000;
const d:Snapshot={today,bank,operating:bank-share,savings:0,tax:3000,reserve,cards:0,
 ar:0,ap:0,held:0,overdue:0,ytd:0,undeposited:0,taxDue:0,burn:0,connected:true,fresh:true,sync:today,
 warnings:[],accounts:[{name:"Bank",balance:bank}],actuals:[],moves:[],pipeline:[],jobs:[],balanceSync:today,
 reserveBuild:{start:today,finish:"2031-12-31",protected:0},
 bankRecord:{date:today,account:"Example",book:bank-share,from:bank-share,current:bank-share,available:bank-share,
   share,shareAvailable:0,other:0,hold:0,owner:0,issued:0,rows:[]},
 taxBasis:{rate:0,confirmed:true,calculated:3000,book:0,source:"Fixture"}};
const book=defaults();
book.base.reservePlan={priority:"Tax",lookAhead:180,caps:[{date:today,end:"2031-01-31",operating:0}]};
const f=plan(d,book,"Expected");
const view=mapFor(d,f,book,undefined,decisions(d,f,book,"Expected",undefined,false));

test("exports keep additions, cumulative targets and closing cash distinct at each interval",()=>{
 const {sections}=mapExportData(d,view);
 for(const [i,rows] of [view.months,view.halves,view.years].entries()){
   const table=sections[i];
   assert.equal(table.rows.length,rows.length);
   assert.equal(table.headers.length,15);
   for(const [j,row] of table.rows.entries()){
     const r=rows[j],last=r.points.at(-1)!;
     assert.deepEqual(row,[r.start+" to "+r.end,bank,0,0,0,bank,share,bank-share-3000-last.operatingTarget,
       r.toOperating,last.operating,last.operatingTarget,last.opGap,r.toTax,3000,0]);
   }
 }
 assert.equal(sections[0].rows[0][11],Math.round(reserve*2/24));
 assert.equal(sections[0].rows[1][8],Math.round(reserve*4/24));
 assert.equal(sections[2].rows[0][8],reserve);
 assert.equal(sections[2].rows[0][7],bank-share-3000-reserve);
 const plan=sections.find(s=>s.title==="Required reserves")!;
 assert.deepEqual(plan.rows[0].slice(1),[reserve,3000,0,reserve,3000,bank-share-3000-reserve,0]);
 assert.equal(sections[3].rows[0].at(-1),view.years[0].low.outside);
});

test("exports withhold unverified reserve numbers and stop on reconciliation errors",()=>{
 const {sections,notes}=mapExportData({...d,reserveAccountsVerified:false},view);
 assert.equal(sections.length,3);
 assert.ok(sections.every(s=>s.headers.length===7&&s.rows.every(r=>r.length===7)));
 assert.ok(notes.some(n=>n.includes("unavailable")));
 assert.throws(()=>mapExportData(d,{...view,failures:["Mismatch"]}),/Reconcile/);
});
