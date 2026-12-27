// Render the complete planner with isolated local fixtures. No login, database,
// real names, or provider calls. Mock the server boundary, not the modeling code.
import assert from "node:assert/strict";
import {build} from "esbuild";
import {chromium} from "@playwright/test";
import {readFile} from "node:fs/promises";
const root="app/admin/finance/cash-forecast";
const code=await build({
 stdin:{contents:`
 import {createRoot} from "react-dom/client";
 import Planner from "./${root}/Planner.tsx";
 import {defaults} from "./${root}/model.ts";
 import AdminChrome from "./app/admin/AdminChrome.tsx";
 import FinanceNav from "./app/admin/finance/FinanceNav.tsx";
 const d={today:"2031-01-01",sync:"2031-01-01T10:00:00Z",balanceSync:"2031-01-01",bank:5000000,operating:5000000,
  reserve:100000,tax:0,burn:0,jobs:[],moves:[
   {id:"d",label:"Rough inspection",source:"Registry",kind:"Lender draw",date:"2031-01-12",amount:7300000,estimated:true,job:0},
   {id:"b",label:"Fixtures",source:"QuickBooks",kind:"Bill",date:"2031-01-12",amount:-4811000,estimated:false,job:0}],
  pipeline:[],actuals:[],accounts:[{name:"Example bank",balance:5000000}],ap:4811000,ar:0,held:0,ytd:0,
  undeposited:0,savings:0,taxDue:0,cards:0,overdue:0,connected:true,fresh:true,warnings:[]};
 if(location.hash==="#december"){
   d.today=d.balanceSync="2031-12-26";
   d.sync=d.today+"T10:00:00Z";
   d.moves[0].date="2032-01-01";
   d.moves[1].date="2031-12-31";
 }
 const book=defaults();book.rules.minimum=500000;book.rules.burn=0;
 createRoot(document.getElementById("root")).render(<div className="admin-body staff-app"><AdminChrome user={{fullName:"Example owner",role:"administrator",id:1}} active="finance" subtitle="Finance"/><FinanceNav/><Planner data={d} initial={{book,version:"1",viewer:1,history:[]}} alerts={{count:0}} activity={{items:[],partial:false}}/></div>);
 `,resolveDir:process.cwd(),loader:"tsx"},
 plugins:[{name:"offline",setup(b){
    b.onResolve({filter:/\/StaffFind/},a=>({path:a.path,namespace:"find"}));
    b.onLoad({filter:/.*/,namespace:"find"},()=>({contents:"export default function StaffFind(){return null}"}));
    b.onResolve({filter:/((^|[/-])actions|\/interpret|\/LiveBooks|\/Walkthrough|next\/navigation|next\/link)\b/},a=>({path:a.path,namespace:"offline"}));
    b.onLoad({filter:/.*/,namespace:"offline"},()=>({contents:`
     export const usePathname=()=>"/admin/finance",useRouter=()=>({refresh(){}}),StaffHelp=()=>null,Walkthrough=()=>null,LiveBooks=()=>null;
     export default function Link({href,children,prefetch,...props}){return <a href={href} {...props}>{children}</a>}
     const no=async()=>null;
     export {no as catchUpBooks,no as savePlan,no as checkBalanceSheet,no as restoreRevision,no as refreshBooks,no as interpretQuestion,no as logFinanceExport,no as reviewMonth,no as managePrivatePlans,no as reviewChange,no as checkDraw,no as saveCostAnswers,no as currentBookRevision,no as readPosted,no as recordBankCheck,no as compareTracker,no as compareMoneyMap};
    `,loader:"tsx",resolveDir:process.cwd()}));
 }}],outfile:"test.js",write:false,bundle:true,jsx:"automatic",define:{"process.env.NODE_ENV":'"production"'}
});
const styles=await Promise.all(["app/admin/staff.css","app/admin/admin.css","app/admin/finance/finance.css",root+"/planner.css",root+"/lens.css"].map(f=>readFile(f,"utf8")));
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||undefined});
try{
 for(const [width,height,december] of [[390,844],[1280,720],[320,568],[360,640],[430,920],[768,1024],[1024,768],[1440,900],[1920,1080],[390,844,true]]){
  const p=await browser.newPage({viewport:{width,height}});
  const errors=[];p.setDefaultTimeout(4500);
  p.on("pageerror",e=>{errors.push(e.message);console.error(e.stack)});
  await p.route("**/*",r=>r.request().url()==="http://localhost/"?r.fulfill({body:'<meta name="viewport" content="width=device-width"><div id="root"></div>',contentType:"text/html"}):r.abort());
  await p.goto("http://localhost/"+(december?"#december":""));
  await p.addStyleTag({content:'* {box-sizing:border-box}body{margin:0;font-family:Manrope,sans-serif}:root{--font-display:"Cormorant Garamond",serif;--font-sans:Manrope,sans-serif;--ink:#20231f;--paper:#fbfaf6;--bone:#f1ede4}'+styles.join("\n")+code.outputFiles.find(f=>f.path.endsWith(".css")).text});
  await p.addScriptTag({content:code.outputFiles.find(f=>f.path.endsWith(".js")).text});
  const map=p.locator("#map-top");
  await map.waitFor();
  const capture=async key=>{
    await p.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))));
    if(process.env.P5_MAP_SCREENSHOTS)await p.screenshot({path:process.env.P5_MAP_SCREENSHOTS+"/"+width+"-"+key+".png"});
    assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true,"Overflow at "+width+" "+key);
  };
  await capture(december?"december":"home");
  const firstMonth=p.locator(".mp-month").first();
  const year=p.getByLabel("Year",{exact:true});
  const halves=p.getByRole("button",{name:"1st & 15th",exact:true});
  const tools=p.locator(".mp-tools");
  const detail=p.locator("#map-detail");
  const back=()=>detail.getByRole("button",{name:"Back to map",exact:true}).click();
  assert.ok(await tools.isHidden(),"No editing panels on first load");
  const rect=await firstMonth.boundingBox();
  assert.ok(rect&&rect.y>=0&&rect.y<height,"First month must be in view at "+width+" × "+height+" (starts at "+rect?.y+")");
  assert.equal(await year.inputValue(),"");
  if(december){
    // A partial December is followed by 36 full months. The New Year
    // payment and receipt must stay in their own calendar years.
    assert.equal(await p.locator(".mp-month").count(),37);
    assert.equal(await p.locator(".mp-year").count(),3,"Do not repeat a December stub as a full year");
    await halves.click();
    assert.equal(await p.locator(".mp-half").count(),73);
    await year.selectOption("2031");
    assert.equal(await p.locator(".mp-month").count(),1);
    assert.equal(await p.locator(".mp-half").count(),1);
    assert.match(await firstMonth.locator(".mp-col3 button").getAttribute("aria-label"),/48,110/);
    await year.selectOption("2032");
    assert.equal(await p.locator(".mp-month").count(),12);
    assert.equal(await p.locator(".mp-half").count(),24);
    assert.match(await firstMonth.locator(".mp-col1 button").getAttribute("aria-label"),/73,000/);
    await capture("january-rollover");
    assert.deepEqual(errors,[]);
    console.log("Money Map December rollover verified");
    await p.close();
    continue;
  }
  assert.equal(await p.locator(".mp-month").count(),36);
  assert.equal(await p.locator(".mp-year").count(),3);
  assert.equal(await p.locator(".mp-half").count(),0);
  await halves.click();
  assert.equal(await p.locator(".mp-half").count(),72);
  await year.selectOption("2031");
  assert.equal(await p.locator(".mp-month").count(),12);
  assert.equal(await p.locator(".mp-year").count(),1);
  assert.equal(await p.locator(".mp-half").count(),24);
  if(width<900){
    await firstMonth.locator(".mp-col5 button").click();
    await detail.waitFor();
    assert.match(await detail.innerText(),/Closing cash/);
    assert.match(await detail.innerText(),/74,890/);
    await capture("closing");
    const low=detail.getByRole("button",{name:/low outside reserves/i}).first();
    if(await low.isVisible())await low.click();
    else {
      await back();
      await p.locator(".mp-month + .mp-low button:visible").first().click();
    }
  }else await firstMonth.locator(".mp-col2 button").click();
  await detail.waitFor();
  assert.match(await detail.innerText(),/Low outside reserves/);
  assert.match(await detail.innerText(),/Fixtures/);
  assert.match(await detail.innerText(),/1,890\.00/);
  await capture("low");
  await back();
  await p.getByRole("button",{name:"Chart",exact:true}).click();
  await p.locator(".mp-chart").waitFor();
  await capture("chart");
  if(width===430){
    await year.selectOption("2033");
    await p.locator(".mp-chart").getByRole("button",{name:"Full plan"}).click();
    await p.getByLabel("Explore chart by month").press("Home");
    await p.locator(".mp-chart .mp-link").click();
    await detail.waitFor();
    assert.equal(await year.inputValue(),"2031");
    await p.keyboard.press("Escape");
    await p.locator(".mp-chart .mp-link:focus").waitFor();
  }
  await p.getByRole("button",{name:"Try a change",exact:true}).click();
  await p.getByLabel("Amount ($)",{exact:true}).fill("130");
  await p.getByRole("button",{name:"Preview impact",exact:true}).click();
  await p.locator(".mp-compare").waitFor();
  await capture("compare");
  await p.getByRole("button",{name:"View impact",exact:true}).click();
  await p.locator("#mp-impact[open]").waitFor();
  await p.getByRole("button",{name:"Undo",exact:true}).first().click();
  assert.equal(await p.locator(".mp-compare").count(),0);
  await p.getByRole("button",{name:"Edit plan",exact:true}).first().click();
  if(width===430){
    await p.locator("#mp-options").getByRole("button",{name:/Deposits & payments/}).click();
    await p.locator("#timing[open]").waitFor();
    await p.getByRole("searchbox",{name:"Search payments"}).fill("Fixtures");
    assert.match(await p.locator("#timing").innerText(),/Fixtures/);
    assert.doesNotMatch(await p.locator("#timing").innerText(),/Rough inspection/);
    await capture("timing");
    await p.locator(".mp-tool-head button").click();
    await p.getByRole("button",{name:"Edit plan",exact:true}).click();
  }
  await p.locator("#mp-options").getByRole("button",{name:"Reserve plan",exact:true}).click();
  await p.locator("#reserves[open]").waitFor();
  await capture("reserves");
  const reserves=p.locator("#reserves");
  await reserves.getByRole("button",{name:"Schedule",exact:true}).click();
  await reserves.locator(".mp-limit").nth(1).click();
  await p.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))));
  assert.equal(await reserves.locator("select").filter({has:p.locator("option", {hasText:"2031-01-15"})}).first().inputValue(),"2031-01-15");
  if(width===320){
    const submit=await reserves.getByRole("button",{name:"Preview transfers"}).boundingBox();
    assert.ok(submit.y>=0&&submit.y+submit.height<=height-64,"Transfer action must fit above the phone navigation");
  }
  await p.locator('[name="tax"]').fill("0");
  await p.locator('[name="operating"]').fill("0");
  await p.getByRole("button",{name:"Preview transfers"}).click();
  await p.locator(".mp-compare").waitFor();
  assert.ok(await tools.isHidden(),"Reserve preview should return to the map");
  if(width===320){
    await p.getByRole("button",{name:"Edit plan",exact:true}).click();
    await p.locator("#mp-options").getByRole("button",{name:"Reserve plan",exact:true}).click();
    await capture("reserve-draft");
    const box=await reserves.getByRole("button",{name:"Preview transfers"}).boundingBox();
    assert.ok(box.y>=0&&box.y+box.height<=height-64,"Draft status must not obscure the reserve action");
    await p.locator(".mp-tool-head button").click();
    await p.evaluate(()=>{document.documentElement.style.fontSize="200%"});
    await capture("large-text");
    assert.ok(await p.locator(".mp-bar button").evaluateAll(buttons=>buttons.every(b=>b.scrollWidth<=b.clientWidth+1)));
    await p.evaluate(()=>{document.documentElement.style.fontSize=""});
  }
  await p.getByRole("button",{name:"Ask CFO",exact:true}).click();
  await p.locator("#advisor[open]").waitFor();
  await capture("cfo");
  assert.deepEqual(errors,[]);
  console.log("Money Map controls verified",width,height);
  await p.close();
 }
}finally{await browser.close()}
