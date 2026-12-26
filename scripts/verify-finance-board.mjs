// Isolated UI exercise with fictitious data. No database or network access.
import assert from "node:assert/strict";
import {build} from "esbuild";
import {chromium} from "@playwright/test";
import {readFile} from "node:fs/promises";

const root="app/admin/finance/cash-forecast";
const component=await build({
  stdin:{contents:`
    import {createRoot} from "react-dom/client";
    import {DecisionBoard} from "./${root}/DecisionBoard.tsx";
    import {defaults,plan} from "./${root}/model.ts";
    import {decisions} from "./${root}/cfo.ts";
    const d={today:"2031-01-01",sync:"2031-01-01",balanceSync:"2031-01-01",bank:3600000,operating:3600000,
        reserve:50000,tax:10000,burn:200000,jobs:[],moves:[
          {id:"draw",label:"ICCU milestone",source:"Registry",kind:"Lender draw",date:"2031-01-02",amount:4500000,estimated:true,job:0},
          {id:"bill",label:"Sample bill",source:"QuickBooks",kind:"Bill",date:"2031-01-07",amount:-3800000,estimated:false,job:0}],
        pipeline:[],actuals:[],accounts:[{name:"Example checking",balance:3600000}],ap:3800000,ar:0,held:0,ytd:0,
        undeposited:0,savings:0,taxDue:0,cards:0,overdue:0,connected:true,fresh:true,warnings:[]};
    const b=defaults(),f=plan(d,b,"Expected");
    createRoot(document.getElementById("root")).render(<DecisionBoard d={d} f={f} report={decisions(d,f,b,"Expected",undefined,true)} name="Fixture" go={()=>{}} items={()=>null}/>);
  `,resolveDir:process.cwd(),loader:"tsx"},
  outfile:"fixture.js",write:false,bundle:true,jsx:"automatic",define:{"process.env.NODE_ENV":'"production"'}
});
const css=await readFile(root+"/planner.css","utf8");
const browser=await chromium.launch();
try {
 for (const width of [360,390,768,1280]) {
  const p=await browser.newPage({viewport:{width,height:840}});
  await p.route("**/*",r=>r.abort());
  const errors=[];
  p.on("pageerror",e=>errors.push(e.message));
  await p.setContent('<meta name="viewport" content="width=device-width"><main class="admin-main cp" id="root"></main>');
  await p.addStyleTag({content:css+"\n"+component.outputFiles.find(f=>f.path.endsWith(".css")).text});
  await p.addScriptTag({content:component.outputFiles.find(f=>f.path.endsWith(".js")).text});
  await p.getByText("Hold extra spending").waitFor({timeout:5000});
  const delay=p.getByRole("button",{name:"ICCU 30 days late"});
  await delay.click();
  assert.equal(await delay.getAttribute("aria-pressed"),"true");
  await p.locator("#cfo-bank-risk > summary").click();
  assert.match(await p.locator("#cfo-bank-risk").innerText(),/Sample bill/);
  assert.match(await p.locator("#cfo-bank-risk").innerText(),/before deposits/);
  assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth));
  await p.locator("#cfo-months > summary").click();
  await p.locator(".cfo-line > summary").first().click();
  assert.match(await p.locator("#cfo-months").innerText(),/Sample bill/);
  assert.equal(await p.locator(".cfo-line").count(),15);
  assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth));
  await p.getByRole("button",{name:"Plan",exact:true}).click();
  assert.equal(await delay.getAttribute("aria-pressed"),"false");
  assert.deepEqual(errors,[]);
  console.log("Rendered protected-cash view and lender stress at",width);
  await p.close();
 }
}finally{await browser.close()}
