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

const currentTabs=[...tabs,{title:"Phase project",index:5,sheetId:27}];
function schedule(n:number,price:number,proposal=false):unknown[][] {
  const rows:unknown[][]=[["Status","Milestone","Draw date","Draw amount","Received","Draw balance"]];
  for (let i=0;i<n;i++) {
    const amount=i===n-1 ? price-(n-1)*10 : 10;
    const received=i===0 ? 10 : i===1 ? 2.25 : "";
    rows.push(["", "Draw "+(i+1),proposal&&i>1?"":47484+i,amount,received,amount-Number(received)]);
  }
  rows.push(["",proposal?"Full project":"Scheduled draws","",price,12.25,price-12.25]);
  if (!proposal) rows.push(["","Preliminary plan","",price]);
  return rows;
}
function liveSample() {
  const ranges=sample();
  ranges[0][35][2]="+  Add optional work";
  ranges[0][0][4]=245;
  ranges[1][0][4]=210;
  const phase:unknown[][]=Array.from({length:58},()=>[]);
  phase[0]=["Approved","",120,140,20];
  phase[3]=["Phase","Scope","Internal budget","Client price","Est. profit","Margin","Pricing review"];
  for(let n=7;n<=25;n++) {
    if(n===13||n===20)continue;
    const discount=n===12||n===19;
    phase[n-3]=[n<13?"Phase 1":n<20?"Phase 2":"Fixtures","Item "+n,discount?0:8,discount?-5:10,discount?-5:2,"","Review"];
  }
  phase[24]=["Project","All phases",120,140,20];
  phase.splice(27,8,...schedule(6,140,true));
  phase[43][4]=15;
  phase[44][4]=1.75;
  phase[46][4]=35;
  phase[57][3]="QuickBooks #885 and #886 before the revision.";
  return [...ranges,schedule(4,245),schedule(13,210),schedule(15,200),phase,[],[]];
}
const read=(values=liveSample())=>parseProjectSheet(currentTabs,values,"https://example.test",stamp);

test("live reads keep the paid advance inside the price and never turn an undated draw into a new receipt",()=>{
  const {jobs}=read();
  assert.deepEqual(jobs.map(j=>j.planKind),["fixed","lender","advance","approved"]);
  assert.deepEqual(jobs.map(j=>j.draws?.length),[4,13,15,6]);
  assert.deepEqual(jobs.map(j=>j.received),[1225,1225,1225,1225]);
  assert.deepEqual(jobs.map(j=>j.remaining),[23275,19775,18775,12775]);
  assert.ok(jobs.every(j=>!j.drawIssue));
  assert.equal(jobs[2].totals,null);
  assert.match(jobs[2].pricingIssue!,/Preliminary/);
  const phase=jobs[3];
  assert.deepEqual(phase.estimateNumbers,["885","886"]);
  assert.equal(phase.lines.length,17);
  assert.equal(phase.lines[1].paid,175);
  assert.deepEqual(phase.totals,{budget:12000,price:14000,profit:2000,labor:1500,toP5:3500});
  assert.equal(phase.draws![0].balance,0);
  assert.equal(phase.draws![1].status,"Partial");
  assert.equal(phase.draws![1].balance,775);
  assert.equal(phase.draws![2].date,null);
  assert.equal(phase.draws![2].status,"Undated");
  const data=liveSample();
  data[7][30][2]=47489;
  assert.equal(read(data).jobs[3].draws![2].date,new Date(Date.UTC(1899,11,30+47489)).toISOString().slice(0,10));
});

test("invalid pricing and cash stay local to their projects, unknown costs never become zero",()=>{
  const data=liveSample();
  data[0][4][3]="";
  data[5][1][2]="bad date";
  data[7][4][2]="#REF!";
  const {jobs}=read(data);
  for(const i of [0,3]) {
    assert.equal(jobs[i].totals,null);
    assert.ok(jobs[i].pricingIssue);
    assert.equal(jobs[i].received,1225);
  }
  assert.ok(jobs[1].totals);
  assert.ok(jobs[1].drawIssue);
  assert.deepEqual(jobs[1].draws,[]);
  assert.equal(jobs[1].received,null);
  assert.equal(jobs[2].remaining,18775);
  data[7][0][3]=139;
  assert.ok(read(data).jobs[3].drawIssue);
  data[7][57][3]="QuickBooks #881 and #882";
  assert.throws(()=>read(data));
});

test("one phase pair links once only when both pending estimates belong to the same unique project",()=>{
  const sheet=read();
  const row:DocumentRow={customer:"a",name:"Phase project",job:true,active:true,id:"d1",kind:"Estimate",doc:"885",
    status:"Pending",project:"p",amount:"100",balance:null,currency:"USD"};
  const other={...row,id:"d2",doc:"886"};
  const match=(rows:DocumentRow[])=>matchedBudgets(sheet,registerOf(rows,[
    {customer:"a",project:"p",id:11},{customer:"b",project:"q",id:12}
  ]),[11,12]);
  assert.deepEqual(match([row,other]).get(11),[sheet.jobs[3]]);
  assert.equal(match([row]).size,0);
  assert.equal(match([row,{...other,customer:"b",project:"q"}]).size,0);
  assert.equal(match([row,other,other]).size,0);
});

test("construction uses one balanced method and excludes the itemized division subtotal",()=>{
  const data=liveSample();
  data[3]=[100,80,0,0,5,5,4,0.5,0.5,5,85,15,0.15,20,0.2,0.05,"Balanced"]
    .map(v=>[v,v,typeof v==="number"?v*2:v]);
  const row=["Div 01","Management",80,100,80,100,30,0.15,0,0,0,0,10];
  data[8]=[[],row];
  const division=read(data).jobs[2];
  assert.equal(division.lines.length,1);
  assert.equal(division.totals?.profit,3000);
  data[3]=data[3].map(r=>["","","",...r]);
  data[8]=[[]];
  data[9]=[row,["01-01-01","Plan",...row.slice(2)]];
  const byItem=read(data).jobs[2];
  assert.deepEqual(byItem.totals,division.totals);
  assert.deepEqual(byItem.phaseTotals,division.phaseTotals);
  assert.equal(byItem.lines.length,1);
  assert.equal(byItem.lines[0].row,49);
});

test("phase budgets carry the exact labor and costs when a garage cost changes independently of the house",()=>{
  const data=liveSample();
  data[6]=schedule(15,200000);
  data[6][17][1]="Garage + house price";
  const update=(garageBudget:number)=>{
    // Office allowance is 10% of price. Some office and field labor
    // are already in each budget. Only uncovered office time is added.
    const garage=[60000,garageBudget,1000,500,6000,5000,4800,600,600,6500,garageBudget+5000,
      55000-garageBudget,0,61500-garageBudget,0,0,"Balanced"];
    const house=[140000,115000,8000,2000,14000,6000,11200,1400,1400,16000,121000,19000,0,35000,0,0,"Balanced"];
    data[3]=garage.map((g,i)=>[g,house[i],typeof g==="number"?g+Number(house[i]):"Balanced"]);
    data[8]=[[],["Div 03","Site",garageBudget,60000,115000,140000,74000-garageBudget,0,1000,8000,500,2000,22500]];
    return read(data).jobs[2];
  };
  const initial=update(43000);
  const edited=update(43971.27);
  assert.deepEqual(edited.phaseTotals?.garage,{budget:4397127,price:6000000,profit:1102873,labor:650000,toP5:1752873});
  assert.deepEqual(edited.phaseTotals?.house,{budget:11500000,price:14000000,profit:1900000,labor:1600000,toP5:3500000});
  assert.deepEqual(edited.phaseTotals?.house,initial.phaseTotals?.house);
  assert.equal(initial.totals!.profit-edited.totals!.profit,97127);
  assert.deepEqual(edited.draws,initial.draws);
  // A stale phase split with the same combined total is unsafe.
  data[8][1][2]=43970.27;
  data[8][1][4]=115001;
  assert.equal(read(data).jobs[2].phaseTotals,undefined);
  assert.ok(read(data).jobs[2].pricingIssue);
  update(43000);
  data[3][16][1]="Check inputs";
  const partial=read(data).jobs[2];
  assert.match(partial.pricingIssue!,/house budget/);
  assert.equal(partial.phaseTotals,undefined);
  assert.equal(partial.totals,null);
  assert.equal(partial.price,20000000);
  assert.equal(partial.received,1225);
});
