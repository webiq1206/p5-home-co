/** A submitted project request stays on its confirmation after a reload. No live form is posted. */
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {applyIntakeReload,intakeReloadScreen} from '../lib/p5/intakeReload.ts';
import {loadBrowserDraft,newBrowserDraft,persistBrowserDraft} from '../lib/p5/browserDraft.ts';
import {routeIntake} from '../lib/p5/intakePolicy.ts';
import type {IntakeReceipt} from '../lib/p5/intakeContract.ts';

const read=(path:string)=>readFileSync(new URL(`../${path}`,import.meta.url),'utf8');
const receipt:IntakeReceipt={
 accepted:true,projectId:'handyman:12345678-1234-4234-8234-123456789abc',reference:'P5-H-P4L5JPBE',revision:4,
 team:routeIntake('handyman','handyman'),unresolved:['Schedule not known yet.'],savedAt:'2099-01-02T12:00:00.000Z',
 delivery:{customer:'pending',team:'accepted',crm:'accepted'},
};

test('a dirty review step reloads as the submitted confirmation and cannot be sent again',()=>{
 const local={step:2,dirty:true,text:'Replace the hall light.'};
 assert.equal(intakeReloadScreen(null),'draft');
 assert.equal(intakeReloadScreen(receipt),'confirmation');
 const restored=applyIntakeReload(local,receipt);
 assert.equal(restored.step,3);
 assert.equal(restored.dirty,false);
 assert.equal(restored.text,local.text);
 assert.equal(applyIntakeReload(local,null),local);
});

test('reload keeps the saved confirmation instead of the review draft',()=>{
 const previous=Object.getOwnPropertyDescriptor(globalThis,'localStorage');
 const values=new Map<string,string>();
 Object.defineProperty(globalThis,'localStorage',{configurable:true,value:{getItem:(key:string)=>values.get(key)??null,setItem:(key:string,value:string)=>{values.set(key,value);}}});
 try{
  const reviewing={...newBrowserDraft('handyman'),text:'Replace the hall light.',answers:{service:'handyman' as const},step:2,dirty:true,revision:4,savedIntake:receipt,contact:{name:'Dana Nelson',email:'dana@home.test',phone:'2085550100'}};
  assert.ok(persistBrowserDraft(reviewing));
  const loadedReview=loadBrowserDraft('handyman');
  const screen=applyIntakeReload(loadedReview,loadedReview.savedIntake);
  assert.equal(screen.step,3);
  assert.equal(screen.dirty,false);
  assert.equal(screen.savedIntake?.reference,'P5-H-P4L5JPBE');
  assert.ok(persistBrowserDraft(screen));
  const reloaded=loadBrowserDraft('handyman');
  assert.equal(reloaded.step,3,'the confirmation step survives a reload');
  assert.equal(reloaded.dirty,false);
  assert.equal(intakeReloadScreen(reloaded.savedIntake),'confirmation');
 }finally{if(previous)Object.defineProperty(globalThis,'localStorage',previous);else Reflect.deleteProperty(globalThis,'localStorage');}
});

test('the page restores a receipt without requiring a clean draft and does not offer another send',()=>{
 const page=read('components/P5Estimator.tsx');
 assert.match(page,/intakeReloadScreen\(receipt\)/);
 assert.match(page,/applyIntakeReload/);
 assert.match(page,/watchIntakeReceipt\(confirmed,receipt\)/);
 assert.doesNotMatch(page,/Review saved details/);
 assert.match(page,/if\(intakeReceipt\|\|current\.current\?\.savedIntake\)/);
});
