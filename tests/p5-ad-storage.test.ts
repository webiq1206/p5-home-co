import assert from "node:assert/strict";
import test from "node:test";
import {campaignStorageAllowed,captureAttribution,storedAttribution} from "../lib/p5/browserAttribution.ts";
import {collectAttribution,sourceFromAttribution} from "../lib/p5/leadAttribution.ts";
test("the estimator retains Meta evidence only after a decision and respects a later refusal",()=>{
 const data=new Map<string,string>();
 const storage={getItem:(k:string)=>data.get(k)??null,setItem:(k:string,v:string)=>data.set(k,v)};
 const w={location:new URL("https://example.com/quote?fbclid=fixture&email=bad%40example.com"),sessionStorage:storage,localStorage:storage,p5ConsentResolved:false,p5Consent:{ad_storage:"granted",ad_user_data:"granted"}};
 const originals=["window","document","sessionStorage"].map(k=>[k,Object.getOwnPropertyDescriptor(globalThis,k)] as const);
 try{
  Object.assign(globalThis,{window:w,document:{referrer:"",cookie:""},sessionStorage:storage});
  assert.deepEqual(captureAttribution(),{});assert.equal(data.size,0);
  w.p5ConsentResolved=true;
  const a=collectAttribution(captureAttribution());
  assert.equal(a?.fbclid,"fixture");assert.equal(a?.first_fbclid,"fixture");
  assert.equal(sourceFromAttribution(a),"Social Media");
  assert.equal(JSON.stringify(a).includes("email"),false);
  w.p5Consent.ad_storage="denied";assert.equal(campaignStorageAllowed(),false);
  assert.deepEqual(storedAttribution(),{});assert.deepEqual(captureAttribution(),{});
  w.p5Consent.ad_storage="granted";data.set("p5_analytics_disabled","1");assert.equal(campaignStorageAllowed(),false);
 }finally{for(const [k,d] of originals){if(d)Object.defineProperty(globalThis,k,d);else Reflect.deleteProperty(globalThis,k);}}
});
