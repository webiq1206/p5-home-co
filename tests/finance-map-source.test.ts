import {test} from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {parseMoneyMap} from "../app/admin/finance/cash-forecast/map-source.ts";

const stamp="2032-02-02T12:00:00Z";
const serial=(i:number)=>(Date.UTC(2032,i,1)-Date.UTC(1899,11,30))/86400000;
function source():unknown[][][]{
  const months=Array.from({length:36},(_,i)=>[serial(i),200+i,5,50,-4,1,201+i]);
  const job:unknown[]=["Sample",serial(1),100,0.125,1.12,0];
  job[19]="record";
  return [
    [["Period","Opening cash","Money in","Low outside reserves","Money out","Net change","Closing cash"],[],[],[],
      ...months.slice(0,12),["2032 total"],...months.slice(12)],
    [["Cash minimum",5,"Look ahead",30,"Savings goal",10],["Tax savings at start",1,"Operating savings at start",2]],
    [["Job or phase","Start / first draw","Full job price","Profit margin","P5 labor income","Fixed cost override",
      ...Array(13).fill(""),"QuickBooks / P5 ID"],job,["Sample 2","Paid earlier",100,0,0]],
    [["Recurring expense","Monthly $","First month","Last month","Bill day","Category","Job (optional)"],
      ["Hosting",9.1,serial(1),"",12,"Subscriptions","Sample"],["","",null,null,null,"Office"]],
    [["Date","Job or company","Category","Description","Amount","Include","Cash in","Cash out","Entry check","","QuickBooks key","","Closed month"],
      [serial(1),"Sample","Draw","First",12,"Yes",12,0,"In plan","","receipt"],
      [serial(1),"Sample","Cost","Payment",4,"Yes",0,4,"In plan"],
      [serial(2),"Sample","Cost","Payment",4,"Yes",0,4,"In plan","","","","Closed"],
      [serial(2),"Sample","Cost","Payment",4,"Yes",0,4,"In plan","","","Posted"],
      [serial(2),"Sample","Cost","Payment",4,"No",0,4,"In plan"],
      [serial(2),"Sample","Cost","Payment",4,"Yes",0,4,"Superseded"]]
  ];
}
test("sheet comparison reads only open forecast events, serial dates, input costs and positive cents",()=>{
  const result=parseMoneyMap(source(),stamp);
  assert.equal(result.readAt,stamp);
  assert.equal(result.months.length,36);
  assert.deepEqual(result.months[12],{date:"2033-01-01",opening:21200,incoming:500,outgoing:400,closing:21300,low:5000});
  assert.deepEqual(result.reserve,{minimum:500,lookAhead:30,goal:1000,tax:100,operating:200});
  assert.deepEqual(result.jobs[0],{name:"Sample",key:"record",price:10000,labor:112,margin:12.5,fixed:0,start:"2032-02-01"});
  assert.equal(result.jobs[1].start,"");
  assert.equal(result.jobs[1].fixed,null);
  assert.equal(result.expenses.length,1);
  assert.equal(result.expenses[0].amount,910);
  assert.deepEqual(result.entries.map(e=>[e.incoming,e.outgoing]),[[1200,0],[0,400]]);
});
test("a partial opening period is separate from all 36 complete months",()=>{
  const data=source();
  data[0].splice(4,0,[serial(0)-5,190,10,30,0,10,200]);
  assert.equal(parseMoneyMap(data,stamp).months.length,37);
  data[0].pop();
  assert.throws(()=>parseMoneyMap(data,stamp));
});
test("sheet comparison rejects unsupported layouts, bad totals, broken formulas and missing periods",()=>{
  for(const [sheet,row,col,value] of [[0,0,0,"renamed"],[0,4,6,5],[0,5,0,serial(6)],[1,0,3,"#REF!"],[4,1,7,1]] as const){
    const data=source();
    data[sheet][row][col]=value;
    assert.throws(()=>parseMoneyMap(data,stamp));
  }
  const truncated=source();
  truncated[0].pop();
  assert.throws(()=>parseMoneyMap(truncated,stamp));
});
test("only a Finance session can read the approved source, without accepting any browser-selected URL",()=>{
  const server=readFileSync(new URL("../app/admin/finance/cash-forecast/map-source-actions.ts",import.meta.url),"utf8");
  assert.match(server,/compareMoneyMap\(\)[\s\S]*await getSessionUser\(\)[\s\S]*if\(!authorized\(user\)\)return null;[\s\S]*await openDrive\(\)/);
  assert.match(server,/createHash\("sha256"\)\.update\(f\.id\)\.digest\("hex"\)===approved/);
  assert.doesNotMatch(server,/console\.|method:|body:|cache:"force-cache"/);
});
