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
          {id:"bill",label:"Sample bill",source:"QuickBooks",kind:"Bill",date:"2031-01-02",amount:-3800000,estimated:false,job:0}],
        pipeline:[],actuals:[],accounts:[{name:"Example checking",balance:3600000}],ap:3800000,ar:0,held:0,ytd:0,
        undeposited:0,savings:0,taxDue:0,cards:0,overdue:0,connected:true,fresh:true,warnings:[]};
    const b=defaults(),f=plan(d,b,"Expected");
    createRoot(document.getElementById("root")).render(<DecisionBoard d={d} f={f} report={decisions(d,f,b,"Expected",undefined,true)} name="Fixture" go={()=>{}} items={list=>list.map(m=><div key={m.id}>{m.label}</div>)}/>);
  `,resolveDir:process.cwd(),loader:"tsx"},
  outfile:"fixture.js",write:false,bundle:true,jsx:"automatic",define:{"process.env.NODE_ENV":'"production"'}
});
const css=await readFile(root+"/planner.css","utf8");
const browser=await chromium.launch();
try {
 for (const width of [320,360,390,768,1280]) {
  const p=await browser.newPage({viewport:{width,height:840}});
  await p.route("**/*",r=>r.abort());
  const errors=[];
  p.on("pageerror",e=>errors.push(e.message));
  await p.setContent('<meta name="viewport" content="width=device-width"><main class="admin-main cp" id="root"></main>');
  await p.addStyleTag({content:css+"\n"+component.outputFiles.find(f=>f.path.endsWith(".css")).text});
  await p.addScriptTag({content:component.outputFiles.find(f=>f.path.endsWith(".js")).text});
  await p.getByText("Hold extra spending").waitFor({timeout:5000});
  const section=p.locator("#cfo-months");
  assert.equal(await p.getByText(/days late|ICCU delay/).count(),0);
  assert.match(await section.innerText(),/Operating reserve goal change/);
  assert.match(await section.innerText(),/New tax estimate/);
  assert.match(await section.innerText(),/Marketing/);
  assert.match(await section.innerText(),/Owner pay/);
  assert.match(await section.innerText(),/Project costs/);
  assert.match(await section.locator(".mm-math").innerText(),/45,000/);
  assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth));
  await section.getByRole("button",{name:"Next month"}).click();
  assert.equal(await section.getByLabel("Choose month").inputValue(),"2031-02");
  await section.getByRole("button",{name:"Previous month"}).click();
  await section.getByText("Other payments",{exact:true}).click();
  await section.getByText("Bill",{exact:true}).click();
  assert.match(await section.innerText(),/Sample bill/);
  await section.getByText("Compare months",{exact:true}).click();
  await section.locator("#mm-compare[open]").waitFor();
  assert.equal(await section.locator("tbody tr").count(),15);
  assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth));
  await section.locator("tbody button").nth(2).click();
  assert.equal(await section.getByLabel("Choose month").inputValue(),"2031-03");
  await section.getByLabel("Choose month").selectOption("2031-01");
  await p.locator("#cfo-draws > summary").click();
  assert.match(await p.locator("#cfo-draws").innerText(),/ICCU milestone/);
  assert.match(await p.locator("#cfo-draws").innerText(),/pause new work/);
  await p.locator("#cfo-bank-risk > summary").click();
  assert.match(await p.locator("#cfo-bank-risk").innerText(),/Sample bill/);
  assert.match(await p.locator("#cfo-bank-risk").innerText(),/before deposits/);
  assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth));
  assert.deepEqual(errors,[]);
  console.log("Rendered monthly breakdown and scheduled draws at",width);
  await p.close();
 }
}finally{await browser.close()}
