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
 import AdminEnhance from "./app/admin/AdminEnhance.tsx";
 import FinanceNav from "./app/admin/finance/FinanceNav.tsx";
 const d={today:"2031-01-01",sync:"2031-01-01T10:00:00Z",balanceSync:"2031-01-01",bank:5000000,operating:5000000,
  reserve:100000,tax:0,burn:0,jobs:[],moves:[
   {id:"d",label:"Rough inspection",source:"Registry",kind:"Lender draw",date:"2031-01-12",amount:7300000,estimated:true,job:0},
   {id:"b",label:"Fixtures",source:"QuickBooks",kind:"Bill",date:"2031-01-12",amount:-4811000,estimated:false,job:0}],
  pipeline:[],actuals:[],accounts:[{name:"Example bank",balance:5000000}],ap:4811000,ar:0,held:0,ytd:0,
  undeposited:0,savings:0,taxBasis:{confirmed:true,rate:0,calculated:0,book:0,source:"Fixture"},taxDue:0,cards:0,overdue:0,connected:true,fresh:true,warnings:[]};
 if(location.hash==="#december"){
   d.today=d.balanceSync="2031-12-26";
   d.sync=d.today+"T10:00:00Z";
   d.moves[0].date="2032-01-01";
   d.moves[1].date="2031-12-31";
 }
 if(location.hash==="#risk")d.moves.push({id:"late",date:"2032-05-17",amount:-8000000,kind:"Materials",source:"Registry",estimated:true,job:0,label:"Late payment"});
 if(location.hash==="#mismatch")d.accounts[0].balance+=1;
 if(location.hash==="#proposals"){
   d.register={active:1,linked:1,issues:[],documents:[{kind:"Estimate",job:1,id:"doc",number:"TEST",name:"Sample",status:"Accepted",amount:0,problem:""}]};
   d.budgetCoverage={current:true,total:1,matched:1,caps:0,review:0,activeReview:0,other:0,rows:[]};
   d.jobs.push({id:1,name:"Sample",brand:"Test",status:"Active",signed:true,contract:0,approved:0,pending:0,
     uniqueCustomer:true,costLines:[
       {docId:"doc",lineId:"1",division:"01",price:200000,budget:140000,actual:20000,committed:5000,complete:false},
       {docId:"doc",lineId:"2",division:"09",price:100000,budget:125000,actual:0,committed:0,complete:false}
     ],
     collected:0,open:0,unbilled:0,budget:0,actual:0,paid:0,committed:0,remaining:0,net:null,gross:0,
     earned:0,held:0,finish:"2031-08-31",start:d.today,notes:[]});
   d.moves.push({id:"p1",date:"2031-03-15",job:1,kind:"Client payment",amount:250001,source:"Progress plan",estimated:true,
      label:"Additional work",optionalScope:true,progress:{phase:"change",condition:"Test",gross:250001,credit:0,direct:0,ref:"stage"}},
    {id:"p2",date:"2031-03-16",job:1,kind:"Project cost",amount:-200000,source:"Progress plan",estimated:true,
      label:"Additional costs",planPhase:"change"});
 }
 const book=defaults();book.rules.minimum=500000;book.rules.burn=0;
 createRoot(document.getElementById("root")).render(<div className="admin-body staff-app">
   <AdminChrome user={{fullName:"Example owner",role:"administrator",id:1}} active="finance" subtitle="Finance"/>
   <FinanceNav/>
   <Planner data={d} initial={{book,version:"1",viewer:1,history:[]}} alerts={{count:0}} activity={{items:[],partial:false,transfers:[{id:"transfer",date:d.today,amount:12500,from:"1",to:"2"}]}}/>
   <main hidden><table id="ordinary-table">
     <thead><tr><th>Item</th><th>Cost</th></tr></thead>
     <tbody><tr><td>Sample</td><td>$1</td></tr></tbody>
   </table></main>
   <AdminEnhance/>
 </div>);
 `,resolveDir:process.cwd(),loader:"tsx"},
 plugins:[{name:"offline",setup(b){
    b.onResolve({filter:/\/StaffFind/},a=>({path:a.path,namespace:"find"}));
    b.onLoad({filter:/.*/,namespace:"find"},()=>({contents:"export default function StaffFind(){return null}"}));
    b.onResolve({filter:/((^|[/-])actions|\/interpret|\/LiveBooks|\/Walkthrough|next\/navigation|next\/link)\b/},a=>({path:a.path,namespace:"offline"}));
    b.onLoad({filter:/.*/,namespace:"offline"},()=>({contents:`
     export const usePathname=()=>"/admin/finance",useRouter=()=>({refresh(){}}),StaffHelp=()=>null,Walkthrough=()=>null,LiveBooks=()=>null,useLiveBooks=()=>"";
     export default function Link({href,children,prefetch,...props}){return <a href={href} {...props}>{children}</a>}
     const no=async()=>null;
     export const readProjectSheet=async()=>window.missingBudget?null:window.linkedSheet??({
       url:"https://docs.google.com/spreadsheets/d/example/edit",readAt:new Date().toISOString(),
       jobs:[{number:"TEST",tabId:7,totals:{budget:270000,price:300000,profit:24000,labor:16000,toP5:40000},
         lines:[
           {division:"Div 01 Administration",lineId:"1",row:7,price:200000,budget:140000,profit:54000,labor:16000,paid:20000,committed:5000,quote:null,basis:"Estimated",flag:"Review",review:"Check hours",source:"Example budget"},
           {division:"Div 09 Electrical and lighting",lineId:"2",row:8,price:100000,budget:130000,profit:-30000,labor:0,paid:null,committed:null,quote:180000,basis:"Estimated",flag:"Loss",scope:"Fixture supply and installation",review:"Check trade scope and exclusions",source:"Sample quote"}
         ]}]
     });
     export {no as catchUpBooks,no as savePlan,no as checkBalanceSheet,no as restoreRevision,no as refreshBooks,no as interpretQuestion,no as logFinanceExport,no as reviewMonth,no as managePrivatePlans,no as reviewChange,no as checkDraw,no as saveCostAnswers,no as currentBookRevision,no as readPosted,no as recordBankCheck,no as compareTracker,no as compareMoneyMap};
    `,loader:"tsx",resolveDir:process.cwd()}));
 }}],outfile:"test.js",write:false,bundle:true,jsx:"automatic",define:{"process.env.NODE_ENV":'"production"'}
});
const styles=await Promise.all(["app/admin/staff.css","app/admin/admin.css","app/admin/finance/finance.css",root+"/planner.css",root+"/lens.css"].map(f=>readFile(f,"utf8")));
const font=await readFile("public/fonts/p5-sans.woff2","base64");
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||undefined});
try{
for(const [width,height,december,extra] of [[320,568,false,"proposals"],[390,844,false,"proposals"],[1280,720,false,"proposals"],[390,844],[1280,720],[320,568],[360,640],[430,920],[768,1024],[1024,768],[1440,900],[1920,1080],[390,844,true],[430,932,false,"mismatch"],[390,844,false,"risk"]]){
  const p=await browser.newPage({viewport:{width,height}});
  const errors=[];p.setDefaultTimeout(4500);
  p.on("pageerror",e=>{errors.push(e.message);console.error(e.stack)});
  await p.route("**/*",r=>r.request().url()==="http://localhost/"?r.fulfill({body:'<meta name="viewport" content="width=device-width"><div id="root"></div>',contentType:"text/html"}):r.abort());
  await p.goto("http://localhost/"+(december?"#december":extra?"#"+extra:""));
  if(extra==="proposals"){
    await p.addStyleTag({content:'@font-face{font-family:Manrope;font-weight:200 800;src:url(data:font/woff2;base64,'+font+')}'});
    assert.ok(await p.evaluate(async()=>!!(await document.fonts.load("600 16px Manrope")).length));
  }
  await p.addStyleTag({content:'* {box-sizing:border-box}body{margin:0;font-family:Manrope,sans-serif}:root{--font-display:"Cormorant Garamond",serif;--font-sans:Manrope,sans-serif;--ink:#20231f;--paper:#fbfaf6;--bone:#f1ede4}'+styles.join("\n")+code.outputFiles.find(f=>f.path.endsWith(".css")).text});
  await p.addScriptTag({content:code.outputFiles.find(f=>f.path.endsWith(".js")).text});
  const map=p.locator("#map-top");
  await map.waitFor();
  // Wait for the real admin table observer. The Money Map supplies its own
  // responsive layout. Other admin tables should still get their card labels.
  await p.locator('#ordinary-table[data-cards] td[data-label="Cost"]').waitFor({state:"attached"});
  const settle=()=>p.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))));
  const capture=async key=>{
    await settle();
    if(process.env.P5_MAP_SCREENSHOTS)await p.screenshot({path:process.env.P5_MAP_SCREENSHOTS+"/"+width+"-"+key+".png"});
    assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true,"Overflow at "+width+" "+key);
  };
  await capture(extra||(december?"december":"home"));
  const firstMonth=p.locator(".mp-month").first();
  const year=map.getByLabel("Year",{exact:true});
  const halves=p.getByRole("button",{name:"1st & 15th",exact:true});
  const chart=map.locator(".mp-chart");
  const tools=p.locator(".mp-tools");
  const detail=p.locator("dialog#map-detail[open]");
  const back=()=>detail.getByRole("button",{name:"Back to map",exact:true}).click();
  const close=()=>detail.getByRole("button",{name:"Close",exact:true}).click();
  const toolBack=p.locator(".mp-tool-head button").first();
  assert.equal(await p.locator(".mp-table table[data-cards], .mp-table [data-label]").count(),0);
  const panel=name=>map.locator(".mm-modes").getByRole("button",{name,exact:true}).click();
  if(extra){
    if(extra==="risk"){
      await panel("Bank check");
      const risk=map.locator(".cr");
      assert.equal(await risk.getAttribute("data-risk"),"negative");
      assert.match(await risk.locator(".cr-alert").innerText(),/6,110.00/);
      await year.selectOption("2031");
      assert.match(await risk.locator(".cr-alert").innerText(),/2032/);
      await risk.locator(".cr-alert").click();
      assert.match(await detail.innerText(),/Late payment/);
      await back();
      await map.locator(".cr-opening button").first().click();
      const form=p.locator("#map-editor .cr-form");
      for(const [key,value] of Object.entries({current:"48000",available:"47000",tax:"0",operating:"1000"})){
        await form.locator("input[name="+key+"]").fill(value);
        const advance=form.getByRole("button",{name:key==="operating"?"Review balances":"Continue",exact:true});
        assert.ok(await advance.evaluate(el=>el.getBoundingClientRect().bottom<=window.innerHeight));
        await advance.click();
      }
      await capture("bank-preview");
      await form.getByRole("button",{name:"Preview with bank figures"}).click();
      assert.match(await risk.locator(".cr-alert").innerText(),/2031/);
      assert.match(await map.locator(".mp-stat").first().innerText(),/47,000/);
      await risk.locator(".cr-title button").click();
      await form.locator("input").fill("1234.56");
      await form.getByRole("button",{name:"Preview minimum"}).click();
      assert.match(await risk.locator(".cr-title").innerText(),/1,234.56/);
      await capture("risk-adjusted");
    }else if(extra==="mismatch"){
      assert.match(await map.innerText(),/Forecast paused/);
      assert.equal(await map.locator(".mp-table,.mp-snapshot,.mp-chart").count(),0);
      await map.getByRole("button",{name:"Review forecast"}).click();
      assert.match(await detail.innerText(),/Verify opening bank cash/);
      await back();
    }else{
      await panel("Bank check");
      const projects=map.locator(".mp-head button").first();
      const result=p.locator("#project-list .ps-result");
      assert.match(await map.locator(".ps-close").innerText(),/74,890.00/);
      await projects.click();
      const choice=p.getByRole("switch",{name:"Include Sample Change order",exact:true});
      assert.equal(await choice.getAttribute("aria-checked"),"false");
      await choice.click();
      assert.match(await result.innerText(),/75,390.01/);
      assert.match(await result.innerText(),/500.01/);
      await capture("proposal-checks");
      await toolBack.click();
      assert.match(await map.locator(".mp-stat").last().innerText(),/Needs review/);
      assert.match(await map.locator(".ps-close").innerText(),/75,390.01/);
      await map.locator(".jl-summary button").first().click();
      await detail.locator(".pcr-status").getByText(/1 of 1 tabs matched/).waitFor();
      await detail.locator(".jl-card > summary").first().click();
      assert.match(await detail.innerText(),/2,500.01/);
      assert.match(await detail.innerText(),/2,000.00/);
      await capture("job-totals");
      const review=detail.locator(".pcr");
      await review.locator("h3").evaluate(el=>el.scrollIntoView({block:"start"}));
      await capture("budget");
      assert.match(await review.innerText(),/400.00/);
      assert.match(await review.innerText(),/1,250.00/);
      assert.match(await review.innerText(),/1,300.00/);
      await review.locator(".pcr-lines > summary").click();
      const first=review.locator(".pcr-division").first();
      await first.locator("a").first().evaluate(el=>el.scrollIntoView({block:"start"}));
      await settle();
      assert.ok(await first.locator("a").first().evaluate(el=>{
        const box=el.getBoundingClientRect();
        return document.elementFromPoint(box.x+box.width/2,box.y+box.height/2)===el;
      }),"The row link must be accessible below the sticky heading");
      assert.match(await first.innerText(),/Check trade scope/);
      assert.match(await first.innerText(),/1,800.00/);
      assert.match(await first.locator("a").first().getAttribute("href"),/gid=7&range=C8:Z8/);
      assert.ok(await review.evaluate(el=>[el,...el.querySelectorAll("*")].every(n=>!n.clientWidth||n.scrollWidth<=n.clientWidth+1)));
      await capture("division");
      await p.evaluate(()=>{window.missingBudget=true});
      await detail.locator(".pcr-status button").click();
      await detail.locator(".pcr-status").getByRole("button",{name:"Retry",exact:true}).waitFor();
      assert.equal(await detail.locator(".pcr").count(),0);
      await p.evaluate(()=>{window.missingBudget=false});
      await detail.locator(".pcr-status button").click();
      await review.waitFor();
      await back();
      await projects.click();
      await p.getByRole("button",{name:"Reset selections"}).click();
      assert.equal(await choice.getAttribute("aria-checked"),"false");
      await toolBack.click();
      assert.match(await map.locator(".ps-close").innerText(),/74,890.00/);

      // Simulate returning from Sheets with the job ledger closed. The same
      // read updates the overview, cash plan and date drill-down.
      const strip=map.locator(".pcr-overview");
      await strip.locator("summary").click();
      const loadSheet=async (budget,price,received,date)=>{
        await p.evaluate(([budget,price,received,date])=>{
          window.linkedSheet={readAt:new Date().toISOString(),url:"https://docs.google.com/spreadsheets/d/example/edit",
            jobs:[{project:"Kitchen",planKind:"fixed",number:"TEST",tabId:7,lines:[],price,received,remaining:price-received,
              totals:{budget,price,profit:price-budget,labor:0,toP5:price-budget},
              draws:[{row:10,milestone:"Finish",date,amount:price,received,balance:price-received,status:""}]}]};
          window.dispatchEvent(new Event("focus"));
          document.dispatchEvent(new Event("visibilitychange"));
        },[budget,price,received,date]);
      };
      await loadSheet(0,320000,20000,"2031-04-03");
      await strip.getByText(/Next open draw/).waitFor();
      assert.match(await strip.innerText(),/Apr 3/);
      assert.match(await strip.locator("a").last().getAttribute("href"),/gid=7&range=D10/);
      assert.match(await map.locator(".ps-close").innerText(),/77,890.00/);
      await capture("sheet-open");
      await loadSheet(195000,350000,55000,"2031-07-02");
      await strip.getByText(/Jul 2/).waitFor();
      for(const value of ["1,950.00","3,500.00","550.00","2,950.00"])assert.ok((await strip.innerText()).includes(value));
      assert.match(await map.locator(".ps-close").innerText(),/77,840.00/);
      await loadSheet(195000,350000,55000,null);
      await strip.getByText(/still needs a date/).waitFor();
      assert.match(await map.locator(".ps-close").innerText(),/74,890.00/);
      await capture("sheet-undated");
    }
    assert.deepEqual(errors,[]);
    console.log("Money Map check verified",extra);
    await p.close();
    continue;
  }
  if(width<900){
    const headers=await p.locator(".mp-table table").first().locator("thead th:visible").allInnerTexts();
    assert.deepEqual(headers.map(h=>h.trim().replace(/\s+/g," ").toLowerCase()),["2031","money in","money out","closing"]);
    const columns=await firstMonth.locator("button:visible").evaluateAll(buttons=>buttons.map(b=>{
      const {left,right,top,height}=b.getBoundingClientRect(),style=getComputedStyle(b);
      return {left,right,center:top+height/2,inset:Math.min(parseFloat(style.paddingLeft),parseFloat(style.paddingRight))};
    }));
    assert.equal(columns.length,4,"Month and three amounts must remain in one row");
    assert.ok(columns.every(({center,inset,left},i)=>Math.abs(center-columns[0].center)<2&&inset>0&&(!i||left>=columns[i-1].right-1)),
      "Columns must have inner padding and stay side by side at "+width);
  }
  assert.ok(await tools.isHidden(),"No editing panels on first load");
  const graph=await chart.boundingBox();
  const table=await map.locator(".mp-table table").first().boundingBox();
  const summary=await map.locator(".mm-balance").boundingBox();
  const warning=await map.locator(".mm-balance .mp-stat").boundingBox();
  const bar=await map.locator(".mp-bar").boundingBox();
  assert.ok(warning&&warning.y>=0&&warning.y<height,"Show balance status on the first screen");
  assert.ok(graph&&bar&&summary&&graph.y>=summary.y+summary.height-1&&graph.y<=bar.y+bar.height+64&&graph.y<Math.max(height,1450),"Chart opens directly below the controls");
  assert.ok(table&&table.y>=graph.y+graph.height-1&&table.y-graph.y-graph.height<100,"Cash table should follow the chart");
  assert.ok(await chart.locator("svg").first().isVisible(),"Cash flow graph should be visible");
  assert.equal(await chart.locator("svg polyline").count(),2,"Both cash flow lines should render");
  assert.match(await chart.innerText(),/Money in/i);
  assert.match(await chart.innerText(),/Money out/i);
  if(width===430||december){
    if(!december){
    await map.locator(".jl-summary button").nth(1).click();
    await detail.locator(".jl-card > summary").first().click();
    await detail.locator(".jl-part > summary").first().click();
    assert.match(await detail.innerText(),/48,110.00/);
    assert.match(await detail.innerText(),/Fixtures/);
    await capture("company-payments");
    await back();
    await map.locator(".jl-summary button:focus").waitFor();
    }
    await map.locator(".mv-check").click();
    await detail.getByText("Full forecast checks",{exact:true}).waitFor();
    await capture(december?"december-checks":"checks");
    await back();
    await map.locator(".mv-check:focus").waitFor();
  }
  await firstMonth.evaluate(el=>el.scrollIntoView({block:"center",behavior:"instant"}));
  await capture(december?"december-table":"table");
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
  const initial=await map.locator(".mm-end").innerText();
  await firstMonth.locator("th button").click();
  await detail.waitFor();
  assert.match(await detail.innerText(),/Monthly breakdown/);
  assert.match(await detail.innerText(),/Rough inspection/);
  assert.match(await detail.innerText(),/Fixtures/);
  await capture("statement");
  await back();
  assert.ok(await firstMonth.locator("th button").evaluate(b=>b===document.activeElement));
  await panel("Bank check");
  await capture("bank");
  assert.match(await map.locator(".mm-bank").innerText(),/Credit cards/);
  await map.getByLabel("Year",{exact:true}).selectOption("2032");
  assert.match(await map.locator(".mm-low").innerText(),/2032 low after savings/);
  await map.getByLabel("Year",{exact:true}).selectOption("2031");
  await panel("What if?");
  assert.match(await map.innerText(),/Provisional forecast/);
  await map.getByLabel("Delay in days").fill("14");
  await capture("delay");
  assert.match(await map.locator(".mw-test").innerText(),/2031/);
  await panel("Expected");
  await year.selectOption("");
  assert.equal(await map.locator(".mm-end").innerText(),initial);
  assert.equal(await p.locator(".mp-month").count(),36);
  assert.equal(await p.locator(".mp-year").count(),3);
  assert.equal(await p.locator(".mp-half").count(),0);
  await halves.click();
  assert.equal(await p.locator(".mp-half").count(),72);
  if(width===430||width===1280){
    // Exercise a row far below the fold, not just the first month. Back,
    // Close and Escape must all return to the same expanded half and offset.
    const amount=p.locator(".mp-half .mp-col3 button").nth(44);
    await amount.evaluate(b=>b.scrollIntoView({block:"center",behavior:"instant"}));
    await settle();
    const position=()=>amount.evaluate(b=>({y:scrollY,top:b.getBoundingClientRect().top,url:location.href}));
    const before=await position();
    assert.ok(before.y>height,"Exercise the scrolled map");
    for(const dismiss of [back,close,()=>p.keyboard.press("Escape")]){
      await amount.click();
      await detail.waitFor();
      assert.ok(await detail.evaluate(el=>el.matches(":modal")&&el.contains(document.activeElement)),"Focus belongs inside the lightbox");
      assert.equal(p.url(),before.url);
      await dismiss();
      await detail.waitFor({state:"hidden"});
      await settle();
      assert.ok(await amount.evaluate(b=>b===document.activeElement),"Return focus to the exact amount");
      const after=await position();
      assert.ok(Math.abs(after.y-before.y)<=1&&Math.abs(after.top-before.top)<=1,"Return to the exact scroll position");
      assert.equal(await p.locator(".mp-half").count(),72);
      assert.equal(await year.inputValue(),"");
    }
  }
  await year.selectOption("2031");
  assert.equal(await p.locator(".mp-month").count(),12);
  assert.equal(await p.locator(".mp-year").count(),1);
  assert.equal(await p.locator(".mp-half").count(),24);
  for(const kind of ["year","month","half"]){
    const funds=p.locator(".mp-funds-"+kind+" button");
    assert.equal(await funds.count(),await p.locator(".mp-"+kind).count());
    assert.ok(await funds.first().evaluate(b=>Math.abs(b.getBoundingClientRect().width-b.closest("table").getBoundingClientRect().width)<3));
  }
  const split=p.locator(".mp-funds-month button").first();
  await split.click();
  await detail.waitFor();
  const summaryText=await detail.innerText();
  for(const phrase of ["Total in the bank","74,890.00","Operating reserve","Tax savings","Holds and unmatched deposits","Available operating cash"]){
    assert.ok(summaryText.includes(phrase),phrase);
  }
  await back();
  await detail.waitFor({state:"hidden"});
  assert.ok(await split.evaluate(b=>b===document.activeElement));
  if(width<900){
    await firstMonth.locator(".mp-col5 button").click();
    await detail.waitFor();
    assert.match(await detail.innerText(),/Closing cash/);
    assert.match(await detail.innerText(),/74,890/);
    await capture("closing");
    await detail.getByRole("button",{name:/lowest cash after savings/i}).first().click();
  }else await firstMonth.locator(".mp-col2 button").click();
  await detail.waitFor();
  assert.match(await detail.innerText(),/Lowest cash after savings/);
  assert.match(await detail.innerText(),/Fixtures/);
  assert.match(await detail.innerText(),/1,890\.00/);
  await capture("low");
  if(width<900){
    await detail.getByRole("button",{name:"Back to Closing cash",exact:true}).click();
    assert.match(await detail.innerText(),/74,890/);
  }
  await back();
  await p.getByRole("button",{name:"Hide chart",exact:true}).click();
  await chart.waitFor({state:"hidden"});
  await p.getByRole("button",{name:"Show chart",exact:true}).click();
  await chart.waitFor();
  await chart.evaluate(el=>el.scrollIntoView({block:"center",behavior:"instant"}));
  await capture("chart");
  if(width===430){
    const monthCursor=chart.getByLabel("Explore chart by month");
    await monthCursor.press("Home");
    assert.match(await monthCursor.getAttribute("aria-valuetext"),/Jan 1–14, 2031/);
    await chart.locator(".mc-legend button").first().click();
    assert.match(await detail.innerText(),/Jan 1–14, 2031/);
    assert.match(await detail.innerText(),/Rough inspection/);
    assert.doesNotMatch(await detail.innerText(),/Fixtures/);
    await back();
    const bank=map.locator(".mp-stat").first();
    await bank.click();
    assert.match(await detail.innerText(),/Between P5 accounts/);
    assert.match(await detail.innerText(),/125\.00/);
    const editor=p.locator("dialog#map-editor[open]");
    for(const name of ["Verify balances","CFO calculations","Reserve plan"]){
      const open=detail.getByRole("button",{name,exact:true});
      await open.evaluate(el=>el.scrollIntoView({block:"center",behavior:"instant"}));
      const offset=await open.evaluate(el=>el.getBoundingClientRect().top);
      await open.click();
      await editor.waitFor();
      assert.equal(await editor.locator(".mp-tool-head h2").innerText(),name);
      await editor.getByRole("button",{name:"Back to Starting cash",exact:true}).click();
      await editor.waitFor({state:"hidden"});
      await settle();
      assert.ok(await open.evaluate((el,top)=>el===document.activeElement&&Math.abs(el.getBoundingClientRect().top-top)<=1,offset));
    }
    await close();
    assert.ok(await bank.evaluate(el=>el===document.activeElement));
    await map.locator(".mp-explain").first().click();
    assert.match(await detail.innerText(),/Cash flow explained/);
    assert.match(await detail.innerText(),/24,890.00/);
    await capture("year");
    await back();
    const origin=p.locator(".mp-month .mp-col5 button").nth(5);
    await origin.click();
    await detail.locator(".mp-low-link").click();
    await detail.getByRole("button",{name:"Review transfers",exact:true}).click();
    await editor.getByRole("button",{name:"Close",exact:true}).click();
    await settle();
    assert.ok(await origin.evaluate(el=>el===document.activeElement),"Closing all layers must restore the row");
    await year.selectOption("2033");
    await p.locator(".mp-chart").getByRole("button",{name:"Full plan"}).click();
    const slider=p.getByLabel("Explore chart by month");
    await slider.press("Home");
    const point=await slider.getAttribute("aria-valuetext");
    assert.match(point,/2031/);
    await p.locator(".mp-chart .mp-link").click();
    await detail.waitFor();
    assert.equal(await p.locator(".mp-year-label select").inputValue(),"2033");
    await p.keyboard.press("Escape");
    await p.locator(".mp-chart .mp-link:focus").waitFor();
    assert.equal(await year.inputValue(),"2033");
    assert.equal(await slider.getAttribute("aria-valuetext"),point);
  }
  await p.getByRole("button",{name:"More tools",exact:true}).click();
  await p.getByRole("button",{name:"Try a change",exact:true}).click();
  await p.getByLabel("Amount ($)",{exact:true}).fill("130");
  await p.getByRole("button",{name:"Preview impact",exact:true}).click();
  await p.locator(".mp-compare").waitFor();
  await capture("compare");
  await p.getByRole("button",{name:"View impact",exact:true}).click();
  await p.locator("#mp-impact[open]").waitFor();
  await p.locator("#mp-impact > summary").click();
  await panel("Bank check");
  await p.getByRole("button",{name:"View impact",exact:true}).click();
  await p.locator("#mp-impact[open]").waitFor();
  await panel("Expected");
  await p.getByRole("button",{name:"Undo",exact:true}).first().click();
  assert.equal(await p.locator(".mp-compare").count(),0);
  await p.getByRole("button",{name:"More tools",exact:true}).first().click();
  if(width===430){
    await p.locator("#mp-options").getByRole("button",{name:/Deposits & payments/}).click();
    await p.locator("#timing[open]").waitFor();
    await p.getByRole("searchbox",{name:"Find a payment"}).fill("Fixtures");
    assert.match(await p.locator("#timing").innerText(),/Fixtures/);
    assert.doesNotMatch(await p.locator("#timing").innerText(),/Rough inspection/);
    await capture("timing");
    const timing=p.locator("#timing");
    await timing.getByRole("searchbox").fill("");
    await timing.getByRole("button",{name:"Add expense"}).click();
    const entry=timing.locator(".pm-new");
    await entry.getByLabel("Payment name").fill("Office supplies");
    await entry.getByLabel("Amount ($)").fill("15.22");
    await entry.locator(".pm-settings").click();
    await entry.getByLabel("Repeat").selectOption({label:"Monthly"});
    await entry.getByLabel("Last date").fill("2031-03-03");
    await entry.getByRole("button",{name:"Back to payment"}).click();
    await entry.getByRole("button",{name:"Done"}).click();
    await timing.locator(".pm-preview b").first().waitFor();
    assert.match(await timing.locator(".pm-preview").innerText(),/45\.66/);
    await timing.getByRole("button",{name:"Undo all"}).click();
    await timing.getByRole("button",{name:"Select several"}).click();
    await timing.getByRole("button",{name:"Select all 2",exact:true}).click();
    await timing.getByLabel("New date").fill("2031-02-10");
    await timing.getByRole("button",{name:"Move selected payments"}).click();
    await timing.locator(".pm-preview").waitFor();
    assert.equal(await timing.locator(".pm-list .pm-row").count(),2);
    await toolBack.click();
    await p.getByRole("button",{name:"Discard edits"}).click();
    await p.locator("#mp-options").waitFor();
  }
  await p.locator("#mp-options").getByRole("button",{name:"Reserve plan",exact:true}).click();
  await p.locator("#reserves[open]").waitFor();
  await capture("reserves");
  const reserves=p.locator("#reserves");
  assert.ok(await reserves.evaluate(el=>!!el.closest("dialog:modal")),"Reserve editor opens in a lightbox");
  assert.equal(await p.locator("#timing:visible,#jobs:visible,#expenses:visible,#advisor:visible").count(),0);
  await reserves.getByRole("button",{name:"Schedule",exact:true}).click();
  await reserves.locator(".mp-limit").nth(1).click();
  await settle();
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
    if(await p.locator("#mp-options").isHidden())await p.getByRole("button",{name:"More tools",exact:true}).click();
    await p.locator("#mp-options").getByRole("button",{name:"Reserve plan",exact:true}).click();
    await capture("reserve-draft");
    const box=await reserves.getByRole("button",{name:"Preview transfers"}).boundingBox();
    assert.ok(box.y>=0&&box.y+box.height<=height-64,"Draft status must not obscure the reserve action");
    await toolBack.click();
    await p.locator("#mp-options").waitFor();
    await map.getByRole("button",{name:"Done",exact:true}).click();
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
