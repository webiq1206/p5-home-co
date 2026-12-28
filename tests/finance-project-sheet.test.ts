import {test} from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {compareBudget,divisionReview,lineStatus,matchedBudgets,parseProjectSheet,projectRanges} from "../app/admin/finance/cash-forecast/project-sheet.ts";
import {registerOf,type DocumentRow} from "../app/admin/finance/cash-forecast/job-register.ts";

const tabs = ["A's","B","Phases"].map((title,index)=>({title,index,sheetId:index+20}));
const stamp = "2033-12-07T18:00:00Z";
function sample(): unknown[][][] {
  function build(change: boolean) {
    const grid: unknown[][] = Array.from({length:39},()=>[]);
    grid[0] = ["","","QuickBooks estimate #"+(change?"881":"882")];
    grid[3] = ["","Line","Division or item","Internal budget","Client price","Est. profit","Profit margin",
      "Office in budget","Other P5 labor\nin budget","All P5 labor","Labor %","Total to P5","Total to P5 %","Scope of work",
      "","","","Cost basis","Paid","Committed","Quote","Source","Review notes","Check","QBO budget","Review"];
    for(let r=7;r<=(change?31:27);r++) {
      grid[r-3] = ["",r-6,"Div 05",8,10,1.5,0.15,"","",0.5,0.05,2,0.2,"","","","","Estimated",0,"","","Ledger","Confirm","Review",8,"Open"];
    }
    if(change) {
      grid[29] = ["",26,"Credit",0,-10,-10,"Credit","","",0,"",-10];
      grid[31] = ["","Change","Additional scope",6,5,-1.25,-0.25,"","",0.25,"",-1,"","","","","","Quoted","",1,6.01,"Quote","Price","Loss"];
      grid[32] = ["","","Including change",206,245,26.25,"","","",12.75,"",39];
      grid[35] = ["","","Unused QuickBooks divisions"];
      grid[38] = ["","","Working total",206,245,26.25,"",0,0,12.75,"",39];
    } else {
      grid[27] = ["","","Unused QuickBooks divisions"];
      grid[36] = ["","","Working total",168,210,31.5,"",0,0,10.5,"",42];
    }
    return grid;
  }
  return [build(true),build(false),[["883 / 1"]],[]];
}
const parse=(data:unknown[][][])=>parseProjectSheet(tabs,data,"https://example.test",stamp).jobs;
test("only the approved workbook and a Finance session are allowed, with no user input or writes",()=>{
  const code=readFileSync(new URL("../app/admin/finance/cash-forecast/project-sheet-actions.ts",import.meta.url),"utf8");
  assert.match(code,/readProjectSheet\(\)[\s\S]*await getSessionUser\(\)[\s\S]*if\(!authorized\(user\)\)return null;[\s\S]*await openDrive\(\)/);
  assert.match(code,/createHash\("sha256"\)\.update\(f\.id\)\.digest\("hex"\)===approved/);
  assert.match(code,/sheet\.jobs\.map\(j=>j.tabId\+":"\+j.number\)\.sort\(\)[\s\S]*===approvedLinks \? sheet : null/);
  assert.doesNotMatch(code,/console\.|method:|body:|cache:"force-cache"/);
  assert.deepEqual(projectRanges(tabs),["'A''s'!A3:Z41","'B'!A3:Z41","'Phases'!B42","'Phases'!D1590:I1606"]);
});

test("link only exact, unique estimate numbers from reliable QuickBooks job records",()=>{
  const sheet=parseProjectSheet(tabs,sample(),"https://example.test",stamp);
  const entry:DocumentRow={customer:"a",name:"Shared name",job:true,active:true,kind:"Estimate",id:"d1",doc:"881",
    status:"Accepted",project:"p",amount:"200",balance:null,currency:"USD"};
  const links=[{customer:"a",project:"p",id:11},{customer:"b",project:"q",id:12}];
  const match=(rows:DocumentRow[],ids=[11,12])=>matchedBudgets(sheet,registerOf(rows,links),ids);
  const other={...entry,id:"d2",customer:"b",project:"q",doc:"882",status:"Closed"};
  const result=match([entry,other,{...entry,kind:"Invoice",balance:"0"},{...other,id:"d3",doc:"883",status:"Pending"}]);
  assert.deepEqual(result.get(11)?.map(j=>j.number),["881"]);
  assert.deepEqual(result.get(12)?.map(j=>j.number),["882","883"]);
  assert.deepEqual(match([entry,{...other,doc:entry.doc}]).size,0);
  assert.equal(match([entry,entry]).size,0);
  assert.equal(match([entry],[12]).size,0);
  assert.equal(match([entry],[11,11]).size,0);
  for(const change of [{project:"q"},{id:"881",doc:null},{doc:"0881"},{status:"Declined"},{currency:"EUR"},{customer:null}]){
    assert.equal(match([{...entry,...change}]).size,0);
  }
});

test("an individual loss stays visible within a profitable division and a credit is not a loss",()=>{
  const lines=parse(sample())[0].lines;
  const loss=lines.at(-1)!;
  const credit=lines.at(-2)!;
  const other={...lines[0],flag:"Checked",division:loss.division};
  const result=divisionReview([lines[0],other,credit,loss]);
  assert.equal(result.losses,1);
  assert.equal(result.review,2);
  assert.equal(result.divisions.length,3);
  assert.equal(result.divisions[0].profit,25);
  assert.equal(result.divisions[0].rows[0].row,loss.row);
  assert.equal(lineStatus({...loss,flag:"Checked"}),"Loss");
  assert.equal(lineStatus(credit),"Credit");
  assert.equal(divisionReview([credit]).review,0);
});

test("compare current working costs with exact job, document, line, division and price only",()=>{
  const tab=parse(sample())[0];
  const record:DocumentRow={customer:"a",name:"Job",job:true,active:true,kind:"Estimate",id:"d1",doc:"881",
    status:"Accepted",project:"p",amount:"240",balance:null,currency:"USD"};
  const register=registerOf([record],[{customer:"a",project:"p",id:11}]);
  const line={docId:"d1",lineId:"1",division:"05",price:1000,budget:820,actual:200,committed:400,complete:false};
  const job={id:11,uniqueCustomer:true,costLines:[line,{...line,lineId:"2",budget:800},
    {...line,docId:"other"},{...line,lineId:"26",price:-1000},{...line,lineId:"Change",price:500}]};
  const result=compareBudget(tab,job,register,true);
  assert.equal(tab.lines[0].lineId,"1");
  assert.equal(tab.lines.at(-1)?.lineId,undefined);
  assert.equal(result.count,25);
  assert.equal(result.compared,2);
  assert.deepEqual(result.differences,[{line:tab.lines[0],budget:820}]);
  assert.equal(tab.lines[0].budget,800);
  assert.equal(compareBudget(tab,job,register,false).compared,0);
  assert.equal(compareBudget(tab,{...job,uniqueCustomer:false},register,true).compared,0);
  assert.equal(compareBudget(tab,{...job,id:12},register,true).compared,0);
  assert.equal(compareBudget(tab,job,undefined,true).compared,0);
  const repeated={...tab,lines:[...tab.lines,tab.lines[0]]};
  assert.equal(compareBudget(repeated,job,register,true).compared,1);
  for(const costs of [[line,line],[{...line,price:1001}],[{...line,budget:null}],[{...line,division:"06"}],
    [{...line,docId:undefined}],[{...line,lineId:"01"}],[{...line,lineId:""}]]){
    assert.equal(compareBudget(tab,{...job,costLines:costs},register,true).compared,0);
  }
});
test("one credit and change, no repeated subtotal or cash from evidence, blank phase costs stay unknown",()=>{
  const [job,other,phases]=parse(sample());
  assert.equal(job.lines.length,27);
  assert.equal(other.lines.length,21);
  assert.equal(job.number,"881");
  assert.equal(other.tabId,21);
  assert.deepEqual(job.totals,{price:24500,budget:20600,profit:2625,labor:1275,toP5:3900});
  assert.equal(job.lines[0].paid,0);
  assert.equal(job.lines.at(-1)?.paid,null);
  assert.equal(job.lines.at(-1)?.committed,100);
  assert.equal(job.lines.at(-1)?.quote,601);
  assert.equal(job.lines.at(-1)?.profit,-125);
  assert.equal(job.lines.at(-1)?.flag,"Loss");
  assert.deepEqual(phases,{number:"883",tabId:22,lines:[],totals:null});
});
test("embedded labor is already inside the cost. Reclassifying more labor reduces profit, not total to P5",()=>{
  const data=sample();
  for(const r of [4,38]){
    data[0][r][7]=0.5;
    data[0][r][5]=Number(data[0][r][5])+0.5;
    data[0][r][11]=Number(data[0][r][11])+0.5;
  }
  const start=parse(data)[0];
  for(const r of [4,38]){
    data[0][r][9]=Number(data[0][r][9])+0.5;
    data[0][r][5]=Number(data[0][r][5])-0.5;
  }
  const end=parse(data)[0];
  assert.equal(end.totals?.toP5,start.totals?.toP5);
  assert.equal(end.totals?.profit,2625);
  assert.equal(end.totals?.labor,1325);
});
test("reject a shifted column, formula error, mismatched totals, invalid split, duplicate estimate or missing field",()=>{
  for(const [g,r,c,value] of [[0,3,17,"shifted"],[1,4,3,"#REF!"],[1,36,11,45],[0,4,7,2],[1,0,2,"QuickBooks estimate #881"],
    [2,0,0,"881 / 1"],[1,5,3,null],[1,5,18,"#N/A"],[1,4,20,0.001],[0,25,11,0]] as const) {
    const data=sample();
    data[g][r][c]=value;
    assert.throws(()=>parse(data));
  }
});
test("use just one complete, balanced phase method and never combine two methods",()=>{
  const data=sample();
  data[3]=[100,80,0,0,5,5,4,0.5,0.5,5,85,15,0.15,20,0.2,0.05,"Balanced"]
    .map(v=>[v,v,typeof v==="number"?v*2:v]);
  assert.deepEqual(parse(data)[2].totals,{price:20000,budget:16000,profit:3000,labor:1000,toP5:4000});
  data[3][16][0]="Check inputs";
  assert.equal(parse(data)[2].totals,null);
  data[3][16][0]="Balanced";
  data[3][0][3]=1;
  assert.equal(parse(data)[2].totals,null);
});
