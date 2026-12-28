import {chromium} from '@playwright/test';
import {writeFile,mkdir} from 'node:fs/promises';
import assert from 'node:assert/strict';
import {canonicalAuditRoute} from './seo-route-identity.mjs';
const base=process.env.P5_TEST_ORIGIN||'http://127.0.0.1:5000';const out='p5-mobile-seo-verification';await mkdir(out,{recursive:true});
if(!['localhost','127.0.0.1'].includes(new URL(base).hostname))throw new Error('Local production audit only');
const browser=await chromium.launch();const results={pages:[],mobile:[],errors:[],scope:'Built production app in Chromium emulation; not physical devices or a claim of live deployment.'};
const delay=ms=>new Promise(r=>setTimeout(r,ms));
const ctx=await browser.newContext({viewport:{width:390,height:844},hasTouch:true});const page=await ctx.newPage();page.setDefaultTimeout(15000);
await ctx.route('**/*',route=>{const url=new URL(route.request().url());return url.origin!==new URL(base).origin||url.pathname.startsWith('/api/')?route.abort():route.continue();});
const visible=locator=>locator.evaluateAll(els=>els.some(e=>{const s=getComputedStyle(e),r=e.getBoundingClientRect();return r.width>0&&r.height>0&&s.display!=='none'&&s.visibility!=='hidden'&&s.opacity!=='0';}));
try{
 for(const width of [320,390,768,1440]){
  await page.setViewportSize({width,height:width<768?844:1000});await page.goto(base,{waitUntil:'domcontentloaded'});await delay(1200);
  const bar=page.locator('[data-mobile-nav-bar]');
  const top=await page.evaluate(()=>({scrollY,overflow:document.documentElement.scrollWidth>innerWidth+1}));
  assert.ok(top.scrollY<=1,`Homepage jumped to ${top.scrollY}`);assert.equal(top.overflow,false,`Horizontal overflow at ${width}px`);
  assert.equal(await visible(bar),false,`Sticky CTA visible over hero at ${width}px`);
  await page.screenshot({path:`${out}/hero-${width}.png`});
  if(width<768){
   let shown=false;
   for(let y=400;y<10000;y+=350){await page.evaluate(y=>scrollTo({top:y,behavior:'instant'}),y);await delay(100);if(await visible(bar)){shown=true;break;}}
   assert.ok(shown,`Mobile CTA never appears after the hero at ${width}px`);
   const controls=await bar.locator('a,button').evaluateAll(els=>els.map(e=>({text:e.textContent?.trim(),href:e.getAttribute('href'),height:e.getBoundingClientRect().height})));
   assert.ok(controls.some(c=>c.href?.startsWith('tel:')&&c.text?.includes('Call')),'Missing labeled Call control');
   assert.ok(controls.every(c=>c.height>=44),'Mobile action too small');
   await page.screenshot({path:`${out}/actions-${width}.png`});
   await page.evaluate(()=>scrollTo({top:0,behavior:'instant'}));await delay(150);assert.equal(await visible(bar),false,'CTA stays visible after returning to hero');
   results.mobile.push({width,hiddenOverHero:true,visibleAfterHero:true,callLabeled:true});
  }
 }
 const requested=new Set();async function sitemap(url){if(requested.has(url))return [];requested.add(url);const r=await page.request.get(url);if(!r.ok())return [];const body=await r.text();const urls=[...body.matchAll(/<loc>(.*?)<\/loc>/g)].map(m=>m[1].replaceAll('&amp;','&'));if(body.includes('<sitemapindex'))return (await Promise.all(urls.map(u=>sitemap(base+new URL(u).pathname)))).flat();return urls;}
 const paths=[...new Set(['/',...(await sitemap(base+'/sitemap.xml')).map(u=>new URL(u).pathname)].map(p=>p.replace(/\/$/,'')||'/'))];
 const auditedRoutes=new Set();
 for(const route of paths){
  const response=await page.request.get(base+route);if(response.status()!==200){results.errors.push({route,status:response.status()});continue;}
  const resolvedRoute=canonicalAuditRoute(route,response.url(),base);
  if(resolvedRoute!==route){results.pages.push({route,redirectTo:resolvedRoute,status:response.status()});}
  if(auditedRoutes.has(resolvedRoute))continue;
  auditedRoutes.add(resolvedRoute);
  const html=await response.text();
  const meta=await page.evaluate(html=>{const doc=new DOMParser().parseFromString(html,'text/html');return {title:doc.querySelector('title')?.textContent||'',description:doc.querySelector('meta[name=description]')?.getAttribute('content')||'',canonical:doc.querySelector('link[rel=canonical]')?.getAttribute('href'),images:[...doc.querySelectorAll('meta[property="og:image"]')].map(e=>e.getAttribute('content')),twitter:doc.querySelector('meta[name="twitter:image"]')?.getAttribute('content'),robots:doc.querySelector('meta[name=robots]')?.getAttribute('content')||'',icon:doc.querySelector('link[rel=icon]')?.getAttribute('href')};},html);
  results.pages.push({route:resolvedRoute,...meta});
  if(route!==resolvedRoute)assert.equal(new URL(meta.canonical).pathname,resolvedRoute,'Redirect target canonical must match');
  assert.ok(meta.title,`Title missing on ${route}`);assert.ok(meta.description,`Description missing on ${route}`);
  assert.ok(meta.images.some(u=>u?.endsWith('/brand/page-preview.png')),`Approved brand preview missing on ${route}`);
  assert.ok(meta.twitter?.endsWith('/brand/page-preview.png'),`Twitter preview missing on ${route}`);
 }
 for(const field of ['title','description']){const used=new Map();for(const p of results.pages.filter(p=>!p.redirectTo&&!p.robots.includes('noindex'))){assert.ok(!used.has(p[field]),`Duplicate ${field}: ${p.route} and ${used.get(p[field])}`);used.set(p[field],p.route);}}
 for(const asset of ['/brand/page-preview.png','/brand/search-icon-96.png','/brand/search-icon-180.png'])assert.equal((await page.request.get(base+asset)).status(),200,`Missing image: ${asset}`);
 assert.deepEqual(results.errors,[],'All inventoried public routes must respond successfully');
 // Check the generated HTML, including the link between the site and page graphs.
 const aduHtml = await (await page.request.get(base+"/adu")).text();
 const aduGraph = [...aduHtml.matchAll(/<script\b[^>]*type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/gi)]
   .flatMap(([,body]) => JSON.parse(body)["@graph"] || []);
 const parent = aduGraph.find(n => n["@id"] === "https://p5homeco.com/#organization");
 const adu = parent?.subOrganization?.find(n => n.name === "Boise ADU Co");
 const planner = aduGraph.find(n => n["@id"] === "https://p5homeco.com/adu#webpage");
 assert.equal(adu?.url, "https://p5homeco.com/adu");
 assert.equal(adu["@id"], adu.url+"#organization");
 assert.equal(planner?.about?.["@id"], adu["@id"]);
 results.adu = {planner:planner.url, organization:adu["@id"], companyPage:adu.url};
 await checkPlanningLinks();
 results.completed=true;
 console.log(JSON.stringify({pages:results.pages.length,mobile:results.mobile,errors:results.errors}));
}finally{await writeFile(`${out}/verification.json`,JSON.stringify(results,null,2));await browser.close();}

// Verify real editorial anchors in an offline local build. Never follow an external link.
async function checkPlanningLinks() {
  const origin = new URL(base).origin;
  if (!['127.0.0.1', 'localhost'].includes(new URL(base).hostname)) throw Error('Local build required');
  const checks = [
    ["/about", {"href": "/adu", "label": "ADU layouts and conversion options"}],
    ["/", {"href": "https://boisehandyman.co/re-10-repairs-boise", "label": "how to prepare an RE-10 repair list"}],
    ["/", {"href": "/warranty", "label": "workmanship coverage and project support"}]
  ];
  const sizes = [[320,568],[360,640],[390,844],[430,932],[768,1024],[1024,768],[1280,720],[1440,900],[1920,1080]];
  const local = await browser.newContext({ serviceWorkers: 'block', reducedMotion: 'reduce' });
  await local.route('**/*', route => {
    const req = route.request(), url = new URL(req.url());
    return url.origin === origin && !url.pathname.startsWith('/api/') && req.method() === 'GET'
      ? route.continue() : route.abort();
  });
  const tab = await local.newPage();
  const rows = [];
  try {
    for (const [index, [path, { href, label }]] of checks.entries()) {
      const source = new URL(path, origin);
      assert.equal(source.origin, origin);
      await tab.setViewportSize({width:390,height:844});
      const res = await tab.goto(source.href, {waitUntil:'load'});
      assert.equal(res?.status(), 200, path);
      const link = tab.locator('a[href=' + JSON.stringify(href) + ']').filter({hasText:label}).first();
      await link.waitFor({state:'attached',timeout:7500});
      assert.equal((await link.textContent()).trim(), label, path);
      await link.evaluate(el => { for(let p=el.parentElement;p;p=p.parentElement) if(p.tagName==='DETAILS') p.open=true; });
      for (const [width,height] of sizes) {
        const file = 'reading-' + index + '-' + width;
        await tab.setViewportSize({width,height});
        await tab.evaluate(() => document.fonts.ready.then(() => true));
        if ((width===390 || width===1440) && checks.findIndex(([p]) => p.split('/')[1]===path.split('/')[1]) === index) {
          await tab.evaluate(() => window.scrollTo({top:0,behavior:'instant'}));
          await tab.screenshot({path:out+'/'+file+'-top.jpg',quality:58,animations:'disabled'});
          await tab.screenshot({path:out+'/'+file+'-page.jpg',quality:55,fullPage:true,animations:'disabled'});
        }
        await link.evaluate(el => el.scrollIntoView({block:'center',behavior:'instant'}));
        await link.focus();
        await link.click({trial:true, timeout:5000});
        const state = await link.evaluate(el => {
          const s=getComputedStyle(el), fragments=[...el.getClientRects()];
          return {family:s.fontFamily,size:s.fontSize,decoration:s.textDecorationLine,
            focus:document.activeElement===el,fragments:fragments.length,
            fits:fragments.every(r=>r.left>=-1&&r.right<=innerWidth+1),
            overflow:document.documentElement.scrollWidth>innerWidth+1};
        });
        const block = link.locator('xpath=ancestor::*[self::p or self::li or self::div][1]');
        await block.screenshot({path:out+'/'+file+'.jpg',quality:84,animations:'disabled'});
        rows.push({path,href,label,width,height,file,...state});
        assert.ok(state.focus && state.fragments && state.fits, path+' at '+width);
      }
    }
  } finally {
    await writeFile(out+'/planning-links.json', JSON.stringify(rows,null,2));
    await local.close();
  }
}
