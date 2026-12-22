/** Offline interaction coverage in the existing Playwright image. No live server or transports. */
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdir, readFile } from "node:fs/promises";
import { chromium, webkit } from "@playwright/test";
import { build } from "esbuild";

const fixture = `
import {createRoot} from "react-dom/client";
import {flushSync} from "react-dom";
import GrowthPage from "./app/admin/growth/page.tsx";
import {LogOutcomeForm} from "./app/admin/LogOutcomeForm.tsx";
const originalFetch=window.fetch;
window.fetch=async (url,init)=>{
  if(url!=="/api/admin/growth/groups")return originalFetch(url,init);
  if(init?.method && init.method!=="GET")throw Error("Group monitoring is read only");
  return Response.json({
    readAt:"2026-12-21T17:00:00Z",
    groups:[["Facebook group","Membership","How to participate","Purpose and rules","Page access","Privacy","Members","Posts today","Posts last month","Last checked","Feed review","Promotion limits","Group URL","Other source"],["Example group","Joined","Offer tips","No ads","Allowed"]],
    activity:[["Facebook group","Boise date","Type","Status","Context or result","P5 wording","Post URL","Replies","Reactions","Lead","HubSpot URL","Owner","Follow-up","Next action"],["Example group","12/21/2026","Comment","Draft","","Sample reply"]],
  });
};
const root=createRoot(document.querySelector("#root"));
window.showPane=async (tab,role="manager")=>{
  window.fixtureRole=role;
  let node;
  try{
    node=tab==="outcome"?<main className="admin-main"><section className="lead-panel">
      <LogOutcomeForm currentStage="Estimate Sent" dealId={1} revision="1" lostReasons={[]} recorded={["Qualified"]} timeZone="America/Boise"/>
    </section></main>:await GrowthPage({searchParams:Promise.resolve({tab})});
  }catch(e){if(e.message==="/admin")return "restricted";throw e}
  flushSync(()=>root.render(node));
  scrollTo({top:0,behavior:'instant'});
  return "ok";
};
`;

// Only replace service boundaries. Exercise the actual admin page, forms, permissions and CSS.
const stubs: Record<string,string>={
  "next/link":'export default function Link({prefetch,...rest}){return <a {...rest}/>}',
  "next/navigation":'export const usePathname=()=>"/admin/growth";export function redirect(path){throw Error(path)}',
  "../../lib/auth.ts":'export const getSessionUser=async()=>({role:window.fixtureRole,isActive:true,fullName:"Test user"})',
  "../../lib/leads/settings.ts":'export const loadSettings=async()=>({featureFlags:{hubspotIntegrationEnabled:true},firstResponseTargetMinutes:5})',
  "./actions.ts":'export async function saveGrowth(data){window.saved=Object.fromEntries(data)};export async function savePlacement(data){window.saved=Object.fromEntries(data);return window.simulateConflict?"conflict":"saved"};export const logOutcomeAction=()=>null,recordSalesMilestones=()=>null',
  "./metrics.ts":`
    const total={source:"Jobsite",code:"ys001",leads:3,qualified:2,booked:1,held:0,won:0,wonValueKnown:0,profitKnown:0,wonValue:null,expectedProfit:null};
    export const growthPeriod=()=>({monday:"2026-12-21",today:"2026-12-22"});
    export const loadGrowthMetrics=async()=>({needsReply:1,overdue:1,dueToday:1,open:3,unassigned:0,waiting:1,missingDate:0,
      estimatesDue:1,estimatesSent:1,today:2,week:3,month:3,upcomingAppointments:1,openValue:12000,openValueKnown:1,activeProjects:1,
      monthByBrand:[{brand:"Boise Cabinet Co",qualified:2}],stages:[{stage:"Estimate Sent",count:1}],
      total,sources:[total],onTime:2,firstAttempts:3,medianMinutes:3,unverifiedAttempts:0,missingAttempt:0});`,
  "./store.ts":`export const growthRecords=async()=>({week:[],prior:[],placements:[{code:"ys001",source:"jobsite",slug:"",label:"Sample jobsite",
    active:true,started:"2026-12-21",review_on:"2027-01-11",owner_name:"Nick",opens:5,revision:1}],
    efforts:[{channel:"Jobsite",code:"ys001",spend_cents:1000,minutes:12,rate_cents:12500,revision:1}]})`,
  "./reconcile.ts":'export function checkCoverage(){throw Error("No external calls")}',
  "../../lib/integrations/hubspot-portal.ts":'export const P5_HUBSPOT_PORTAL_ID=0',
};

for(const engine of [chromium,webkit]){
  const supported=!!(process.env.GITHUB_ACTIONS||process.env.P5_GROWTH_BROWSER) && existsSync(engine.executablePath());
  test("offline growth interactions and responsive layouts in "+engine.name(),{skip:!supported,timeout:160000},async()=>{
    const bundle=await build({stdin:{contents:fixture,resolveDir:process.cwd(),loader:"tsx"},jsx:"automatic",bundle:true,
      platform:"browser",define:{"process.env.NODE_ENV":'"production"'},write:false,loader:{".css":"empty"},
      plugins:[{name:"local-fixtures",setup(b){
        b.onResolve({filter:/.*/},a=>Object.hasOwn(stubs,a.path)?{path:a.path,namespace:"stub"}:undefined);
        b.onLoad({filter:/.*/,namespace:"stub"},a=>({contents:stubs[a.path],loader:"tsx",resolveDir:process.cwd()}));
        // Resolve the read-only server component before React renders on the fixture page.
        b.onLoad({filter:/growth\/Coverage\.tsx$/},async a=>({loader:"tsx",
          contents:(await readFile(a.path,"utf8")).replace("async function Coverage","function Coverage").replace("await checkCoverage()", "checkCoverage()")}));
      }}]});
    const icon=await readFile("public/brands/p5-home-co-icon-light.svg","base64").catch(()=>"");
    const css=(await Promise.all(["globals.css","admin/staff.css","admin/admin.css","admin/growth/growth.css","admin/growth/groups.css"]
      .map(f=>readFile("app/"+f,"utf8")))).join("\n");
    const dir="p5-verification/growth/"+engine.name();
    await mkdir(dir,{recursive:true});
    const browser=await engine.launch({headless:true});
    // Keep an interrupted browser from pinning the whole prebuild test process.
    const shutdown=setTimeout(()=>{void browser.close().catch(()=>{})},145000);
    try{
      const page=await browser.newPage({viewport:{width:390,height:844}});
      page.setDefaultTimeout(4000);
      await page.route("**/*",route=>route.abort());
      const errors:string[]=[];
      page.on("pageerror",e=>errors.push(e.message));
      await page.setContent('<!doctype html><html lang="en"><body><div id="root" class="admin-body staff-app"></div></body></html>');
      await page.addStyleTag({content:css+
        ':root{--font-manrope: system-ui; --font-cormorant: Georgia;scroll-behavior:auto !important}' +
        (icon?'.admin-body.staff-app .admin-mark {background-image:url(data:image/svg+xml;base64,'+icon+')}':'')});
      // Offline layout check uses explicit system fallbacks, not the production font response.
      await page.evaluate(()=>document.fonts.ready.then(()=>true));
      await page.addScriptTag({content:bundle.outputFiles[0].text});
      assert.equal(await page.evaluate(()=>window.showPane("today","sales_rep")),"restricted");
      assert.equal(await page.evaluate(()=>window.showPane("groups","sales_rep")),"restricted");
      const check=async(name:string,width:number)=>{
        const diff=await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth);
        assert.ok(diff<=1,name+" at "+width+" overflow "+diff);
        if([320,360,390,430,768,1280,1440,1920].includes(width)){
          await page.screenshot({path:dir+"/"+name+"-"+width+".png",fullPage:true});
          if(name==="today") await page.screenshot({path:dir+"/first-"+width+".png"});
        }
      };
      for(const [width,height] of [[320,568],[360,640],[375,667],[390,844],[414,896],[430,932],[768,1024],[1024,768],[1280,720],[1440,900],[1920,1080]]){
        await page.setViewportSize({width,height});
        const fit=async (name:string,selector:string)=>{
          if(selector.includes("growth-editor")){
            await page.waitForFunction(()=>{
              const fields=document.querySelector("details[open] .growth-editor [data-current='yes']");
              return fields && fields.contains(document.activeElement);
            });
            // A closed details panel can retain a suspended animation in WebKit.
            // Wait for the visible step only, under the ordinary locator timeout.
            await page.waitForFunction(()=>{
              const active=document.querySelector("details[open] .growth-editor [data-current='yes']");
              return active && active.getBoundingClientRect().height>0 && getComputedStyle(active).opacity==="1";
            },undefined,{timeout:4000});
          }
          const box=await page.locator(selector).first().evaluate(el=>{
            if(!el.classList.contains("growth-editor"))el.scrollIntoView({block:"center",behavior:"instant"});
            return Math.ceil(el.getBoundingClientRect().height);
          });
          console.log("Growth step",engine.name(),width,height,name,box);
          assert.ok(box<=height-(width<500?115:80),name+" height "+box+" on "+width+"x"+height);
          if(selector.includes("growth-editor")&&width<760){
            const visible=await page.locator(selector).first().evaluate(form=>{
              const top=document.querySelector(".admin-bar")!.getBoundingClientRect().bottom;
              const bottom=document.querySelector(".admin-nav")!.getBoundingClientRect().top;
              const heading=form.querySelector("h3")!.getBoundingClientRect().top;
              const buttons=[...form.querySelectorAll(".growth-controls button")].map(el=>el.getBoundingClientRect().bottom);
              return {top,bottom,heading,buttons};
            });
            assert.ok(visible.heading>=visible.top && visible.buttons.length>0 &&
              visible.buttons.every(y=>y<=visible.bottom),
              name+" overlaps navigation at "+width+"x"+height+" "+JSON.stringify(visible));
          }
          if(width===320||width===390) await page.screenshot({path:dir+"/step-"+name+"-"+width+".png"});
        };
        for(const tab of ["today","plan","placements","results","groups","outcome"]){
          assert.equal(await page.evaluate(t=>window.showPane(t),tab),"ok");
          await page.waitForFunction(()=>window.scrollY===0);
          await check(tab,width);
          if(tab==="today"){
            assert.equal(await page.getByText("Check HubSpot dates").getAttribute("href"),"/admin/growth?check=crm");
          }
          if(tab!=="outcome"){
            assert.equal(await page.locator(".app-tab").count(),5);
            assert.equal(await page.locator(".app-tab[aria-current=page]").count(),1);
          }
          if(tab==="groups"){
            await page.getByRole("button",{name:"Your approval"}).click();
            const draft=page.locator(".fg details").filter({hasText:"Needs your approval"});
            await draft.locator("summary").click();
            assert.equal(await draft.locator("blockquote").innerText(),"Sample reply");
            assert.equal(await page.locator(".fg form").count(),0);
            await page.locator(".fg input[type=search]").fill("No ads");
            await page.getByText("1 of 1 groups").waitFor();
            await check("groups-open",width);
          }
          if(tab==="plan"){
            const first=page.locator("details.growth-row").first();
            await first.locator("summary").click();
            await first.locator('[name=progress]').fill("3");
            await fit("weekly","details[open] form");
            await check("edit-week",width);
            await first.locator("button").click();
            await page.waitForFunction(()=>window.saved?.item==="agents"&&window.saved?.progress==="3");
            await page.evaluate(()=>{window.saved=null});
          }
          if(tab==="placements"){
            const add=page.locator("details").filter({hasText:"Add a placement"}).first();
            await add.locator("summary").first().click();
            const next=add.getByRole("button",{name:"Next",exact:true});
            await fit("opening","details[open] .growth-editor");
            assert.equal(await next.isDisabled(),true);
            await add.locator('[name=label]').fill("Local project");
            await add.locator('[name=code]').fill("bad code");
            await add.locator('[name=label]').focus();
            assert.equal(await next.isDisabled(),true);
            await add.getByText("Use letters, numbers, _ or a hyphen.").waitFor();
            await fit("invalid","details[open] .growth-editor");
            await add.locator('[name=code]').fill("YS-002");
            assert.equal(await add.locator('[name=code]').evaluate(el=>el.checkValidity()),true);
            await fit("location","details[open] .growth-editor");
            await check("add-placement",width);
            assert.equal(await next.isEnabled(),true);
            await next.click();
            await add.locator('[name=source]').waitFor({state:"visible"});
            await fit("destination","details[open] .growth-editor");
            // A generic unclassed admin button would put the dark Review text on charcoal.
            const reviewStyle=await add.getByRole("button",{name:"Review answers"}).evaluate(el=>{
              const style=getComputedStyle(el);
              return [style.color,style.backgroundColor];
            });
            assert.deepEqual(reviewStyle,["rgb(41, 62, 53)","rgb(255, 255, 255)"]);
            await add.getByRole("button",{name:"Back"}).click();
            assert.equal(await add.locator('[name=code]').inputValue(),"YS-002");
            await next.click();
            await add.locator('[name=source]').selectOption("jobsite");
            await next.click();
            await add.locator('[name=active]').waitFor({state:"visible"});
            await fit("schedule","details[open] .growth-editor");
            if(width===320){
              await add.locator('[name=active]').selectOption("yes");
              await add.locator('[name=started]').focus();
              assert.equal(await next.isDisabled(),true);
              await fit("missing-date","details[open] .growth-editor");
              await add.locator('[name=active]').selectOption("no");
            }
            await next.click();
            await add.getByRole("button",{name:"Edit location"}).waitFor();
            await fit("review","details[open] .growth-editor");
            await add.getByRole("button",{name:"Edit location"}).click();
            assert.equal(await add.locator('[name=code]').inputValue(),"YS-002");
            await add.locator('[name=label]').fill("Local project updated");
            await add.getByRole("button",{name:"Done",exact:true}).click();
            await add.locator(".growth-review").getByText("Local project updated",{exact:false}).first().waitFor();
            await add.getByRole("button",{name:"Save link"}).click();
            await page.waitForFunction(()=>window.saved?.kind==="placement"&&window.saved?.code==="YS-002"&&window.saved?.source==="jobsite");
            await add.locator('[name=code]').waitFor({state:"visible"});
            assert.equal(await add.locator('[name=code]').inputValue(),"");
            if(width===320||width===390){
              await add.locator('[name=label]').fill("Second project");
              await add.locator('[name=code]').fill("YS003");
              await next.click();
              await add.locator('[name=source]').selectOption("jobsite");
              await next.click();
              await next.click();
              await page.evaluate(()=>{window.simulateConflict=true});
              await add.getByRole("button",{name:"Save link"}).click();
              await add.locator('[role=alert]').waitFor();
              await add.getByRole("button",{name:"Edit location"}).focus();
              await fit("conflict","details[open] .growth-editor");
              assert.equal(await add.locator('[name=code]').inputValue(),"YS003");
              await page.evaluate(()=>{window.simulateConflict=false});
              await add.getByRole("button",{name:"Save link"}).click();
              await add.locator('[name=code]').waitFor({state:"visible"});
              assert.equal(await page.evaluate(()=>window.saved?.code),"YS003");
            }
            await page.evaluate(()=>{window.saved=null});
          }
          if(tab==="results"){
            const cost=page.locator("details.growth-row").filter({hasText:"YS001"}).first();
            await cost.locator("summary").click();
            assert.match(await cost.innerText(),/17\.50/);
            await fit("cost","details[open] form");
            await check("edit-cost",width);
          }
          if(tab==="outcome"){
            await page.locator("[name=outcome]").selectOption("No Answer");
            assert.equal(await page.locator("[name=stage]").inputValue(),"Estimate Sent");
            assert.equal(await page.locator("[name=nextActionAt]").inputValue(),"");
            await page.locator("[name=outcome]").selectOption("Appointment Scheduled");
            assert.ok(await page.locator("[name=appointmentAt]").isVisible());
            await fit("appointment","form.lead-form");
            await check("appointment",width);
            await page.locator("details.app-details summary").click();
            await page.locator('[name=nextAction]').fill("Confirm time");
            assert.equal(await page.locator('[name=nextAction]').inputValue(),"Confirm time");
            await page.getByRole("button",{name:"Done",exact:true}).waitFor();
            await fit("notes","form.lead-form");
            await page.getByRole("button",{name:"Done",exact:true}).click();
            await page.locator('[name=appointmentAt]').waitFor({state:"visible"});
            assert.equal(await page.locator('[name=nextAction]').inputValue(),"Confirm time");
          }
        }
      }
      assert.deepEqual(errors,[]);
    }finally{clearTimeout(shutdown);await browser.close()}
  });
}
