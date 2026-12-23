import type {Metadata} from 'next';
import {selfCanonical} from './canonicalUrl.ts';
import {ESTIMATOR_BRAND as brand} from './p5/brand.ts';

/** Branded sharing previews are the owner's preference. Product/article schema
 * retains its real subject image. Neither favicon nor preview display is guaranteed. */
export const BRAND_PAGE_IMAGE=`https://${brand.domain}/brand/page-preview.png`;
export const BRAND_SEARCH_ICON=`https://${brand.domain}/brand/search-icon-96.png`;
/** absolute: the title is used as written, without " | <brand>" appended. */
type Copy={title:string;description:string;absolute?:true};
const COPY:Record<string,Record<string,Copy>>={
 construction:{
  '/':{title:'Custom Home Builder in Boise, ID',description:'Build a custom or semi-custom home in Boise and the Treasure Valley. Explore design-build services, build-on-your-lot options and clear project budgets.'},
  '/services':{title:'Home Building & Design-Build Services',description:'Explore custom homes, semi-custom homes, additions and build-on-your-lot services across Boise and the Treasure Valley. Plan your project with our team.'},
  '/about':{title:'About Our Boise Home Building Team',description:'Learn how Boise Construction Co plans and manages Treasure Valley home builds, from lot evaluation and design through permits, construction and handover.'},
  '/contact':{title:'Contact a Boise Home Builder',description:'Discuss your new home, building lot or addition with Boise Construction Co. Call our team or request project guidance for Boise and the Treasure Valley.'},
  '/resources':{title:'Home Building Worksheets & Guides',description:'Download home-building budget worksheets and lot evaluation checklists. Compare Ada and Canyon County permit steps before planning your Idaho build.'},
  '/blog':{title:'Idaho Home Building Advice & Guides',description:'Read practical Idaho home-building guides on budgets, land, permits, design choices and construction timelines from the Boise Construction Co team.'}},
 remodeling:{
  '/':{title:'Remodeling Contractor in Boise, ID',description:'Plan a kitchen, bathroom or whole-home remodel in Boise and the Treasure Valley. Explore design-build services, project scopes and budget guidance.'},
  '/services':{title:'Kitchen, Bath & Home Remodeling',description:'Explore kitchen, bathroom and whole-home remodeling, additions and ADUs in Boise and the Treasure Valley. See the scope of our design-build services.'},
  '/about':{title:'About Our Boise Remodeling Team',description:'Learn how Boise Remodeling Co plans and manages Treasure Valley renovations, including project scopes, design decisions, communication and construction.'},
  '/contact':{title:'Contact Our Boise Remodeling Team',description:'Discuss your kitchen, bathroom or whole-home renovation with Boise Remodeling Co. Call our team or request a consultation for your Treasure Valley project.'}},
 handyman:{
  '/':{title:'Handyman & Home Repairs in Boise, ID',description:'Get help with repairs, installations and home maintenance in Boise and the Treasure Valley. Describe your project or send a repair list for an estimate.'},
  '/services':{title:'Handyman Repair & Installation Services',description:'Explore drywall repair, painting, carpentry, mounting and maintenance services in Boise and the Treasure Valley. Send your repair list to our local team.'},
  '/about':{title:'About Our Boise Handyman Team',description:'Learn how Boise Handyman Co handles Treasure Valley home repairs and installations, with clear project scopes, scheduling and attention to small jobs.'},
  '/contact':{title:'Contact a Boise Handyman',description:'Contact Boise Handyman Co about your repair list, installation or maintenance project. Call our team or send your scope for a Treasure Valley estimate.'}},
 cabinet:{
  '/':{title:'Kitchen Cabinets & Vanities in Boise',description:'Explore kitchen cabinets, bathroom vanities and built-in storage for Boise and the Treasure Valley. Review finishes, design options and installation.'},
  '/about':{title:'About Our Boise Cabinet Team',description:'Learn how Boise Cabinet Co helps Treasure Valley homeowners and contractors with cabinet layouts, finish selections, supply and installation planning.'},
  '/contact':{title:'Contact Our Boise Cabinet Team',description:'Discuss cabinet layouts, finishes, supply or installation with Boise Cabinet Co. Call our team or request help with your Treasure Valley cabinet project.'},
  '/resources':{title:'Cabinet Planning Worksheets & Guides',description:'Plan your cabinetry with budget worksheets, kitchen and bath checklists, and local permit guidance from Boise Cabinet Co in Idaho’s Treasure Valley.'}},
 p5:{
  '/':{title:'P5 Home Co | Five Treasure Valley home companies',absolute:true,description:'Plan a new home, remodel, ADU, cabinet installation or repair in Boise and the Treasure Valley. Get an instant estimate from P5 Home Co or request a quote.'},
  '/about':{title:'About Nick Perkins and the P5 Companies',description:'Meet Nick Perkins, founder of P5 Home Co, and learn how the Treasure Valley teams coordinate construction, remodeling, cabinetry, repairs and ADUs.'},
  '/quote':{title:'Request a Home Project Quote in Boise',description:'Request a quote in Boise or the Treasure Valley for a new home, remodel, ADU, cabinets or repairs. Include your project details, plans or photos.'},
  '/sitemap':{title:'Site Map',description:'Find P5 Home Co services, ADU planning, instant estimates, project quotes, warranty help and contact information for our Treasure Valley teams.'}}
};
function titleText(meta:Metadata):string{
 const value=meta.title;
 return typeof value==='string'?value:value&&'absolute' in value?value.absolute||brand.name:value&&'default' in value?value.default||brand.name:brand.name;
}
function pagePath(meta:Metadata,hint?:string):string{
 const canonical=meta.alternates?.canonical;
 const value=typeof canonical==='string'?canonical:canonical instanceof URL?canonical.toString():canonical&&typeof canonical==='object'&&'url' in canonical?String(canonical.url):'';
 if(value){try{return new URL(value,`https://${brand.domain}`).pathname.replace(/\/$/,'')||'/';}catch{}}
 return hint&&!hint.includes('[')&&hint!=='__layout__'?(hint.replace(/\/$/,'')||'/'):'';
}
function withoutCampaignCanonical(meta:Metadata):Metadata{
 const canonical=meta.alternates?.canonical;
 if(typeof canonical!=='string'||!/[?&]utm_/i.test(canonical))return meta;
 return {...meta,alternates:{...meta.alternates,canonical:selfCanonical(canonical)}};
}
export function withBrandPageMetadata(input:Metadata,routeHint?:string):Metadata{
 const meta=withoutCampaignCanonical(input);
 const override=routeHint==='__layout__'?undefined:COPY[brand.id]?.[pagePath(meta,routeHint)];
 const original=titleText(meta);
 const title=override?(override.absolute?override.title:`${override.title} | ${brand.name}`):original.includes(brand.name)?original:`${original} | ${brand.name}`;
 const description=override?.description||meta.description||undefined;
 // Keep preview cards on the public page URL even for campaign and calculator variants.
 const stablePath=routeHint==="__layout__"?"":pagePath(meta,routeHint);
 const shareUrl=stablePath.startsWith("/")&&!stablePath.startsWith("//")&&!/[?#\\[\]]/.test(stablePath)
   ?new URL(stablePath, "https://"+brand.domain).href:undefined;
 const image={url:BRAND_PAGE_IMAGE,width:1200,height:630,alt:`${brand.name} brand seal`};
 const isAdu=stablePath==='/adu'||stablePath==='/quote/adu';
 const aduBase='https://'+brand.domain+'/brand/adu/';
 const originUrl='https://'+brand.domain+'/';
 const icons:Metadata['icons']=routeHint==='__layout__'?{
  icon:[
   {url:BRAND_SEARCH_ICON+'?v=p5-white-1',sizes:'96x96',type:'image/png'},
   {url:originUrl+'favicon-16x16.png?v=p5-white-1',sizes:'16x16',type:'image/png'},
   {url:originUrl+'favicon-32x32.png?v=p5-white-1',sizes:'32x32',type:'image/png'},
   {url:originUrl+'favicon.svg?v=p5-white-1',sizes:'any',type:'image/svg+xml'},
  ],
  apple:[{url:originUrl+'brand/search-icon-180.png?v=p5-white-1',sizes:'180x180',type:'image/png'}],
  shortcut:originUrl+'favicon.ico?v=p5-white-1',
  other:[{rel:'mask-icon',url:originUrl+'safari-pinned-tab.svg?v=p5-white-1',color:'#20231F'}],
 }:isAdu?{
  icon:[
   {url:aduBase+'favicon-96.png?v=p5-white-1',sizes:'96x96',type:'image/png'},
   {url:aduBase+'favicon-16.png?v=p5-white-1',sizes:'16x16',type:'image/png'},
   {url:aduBase+'favicon-32.png?v=p5-white-1',sizes:'32x32',type:'image/png'},
   {url:aduBase+'favicon.svg?v=p5-white-1',sizes:'any',type:'image/svg+xml'},
  ],
  apple:[{url:aduBase+'favicon-180.png?v=p5-white-1',sizes:'180x180',type:'image/png'}],
  shortcut:aduBase+'favicon.ico?v=p5-white-1',
  other:[{rel:'mask-icon',url:aduBase+'safari-pinned-tab.svg?v=p5-white-1',color:'#20231F'}],
 }:meta.icons;
 return {
  ...meta,
  ...(override?{title:{absolute:title},description}:{}),
  ...(icons?{icons}:{}),
  ...(isAdu?{manifest:aduBase+'site.webmanifest?v=p5-white-1'}:{}),
  openGraph:{...meta.openGraph,...(shareUrl?{url:shareUrl}:{}),title,description,siteName:brand.name,images:[image]},
  twitter:{...meta.twitter,card:'summary_large_image',title,description,images:[BRAND_PAGE_IMAGE]},
 } as Metadata;
}
