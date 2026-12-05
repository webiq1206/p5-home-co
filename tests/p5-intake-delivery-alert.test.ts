/** Guard: stalled team notifications alert once, and unknown or failed rows are not sent again. */
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {isolatedDatabase} from './fixtures/p5-pglite.ts';
import {intakeStore,deliveryKey,snapshotKey,type IntakeRow} from '../lib/p5/intakeStore.ts';
import {emptyIntakeDetails,type IntakeSnapshot} from '../lib/p5/intakeContract.ts';
import {routeIntake} from '../lib/p5/intakePolicy.ts';
import {alertStalledTeamNotificationsWith,TEAM_STALL_ALERT_TO,type TeamStallMessage} from '../lib/p5/intakeDeliveryAlert.ts';
import {intakeCustomerStatus,intakeDeliverySettled,INTAKE_STATUS_POLL_MS} from '../lib/p5/intakeDisplay.ts';

const read=(path:string)=>readFileSync(new URL(`../${path}`,import.meta.url),'utf8');
const id=(n:number)=>`${String(n).padStart(8,'0')}-1234-4234-8234-123456789abc`;
function request(n:number,contact:IntakeSnapshot['contact']):Omit<IntakeSnapshot,'savedAt'>{
 return {schema:1,projectId:`p5:${id(n)}`,originSite:'p5',currentSite:'p5',draftId:id(n),revision:1,contextVersion:0,
  contact,details:emptyIntakeDetails(),
  scope:{text:'A fictional kitchen project.',answers:{service:'kitchen'},extraction:null,uploads:[]},
  routing:routeIntake('p5','kitchen'),unresolved:[]};
}

test('a real request alerts once after 10 minutes, a [QA] name does not, and unknown is not resent',async()=>{
 const db=await isolatedDatabase();
 try{
  await db.exec(`CREATE TABLE p5_estimator_drafts(id uuid PRIMARY KEY,revision integer,brand text,status text);
   CREATE TABLE p5_estimator_work(draft_id uuid REFERENCES p5_estimator_drafts(id),work_key text,payload jsonb,lease_token text,lease_until timestamptz,updated_at timestamptz DEFAULT now(),PRIMARY KEY(draft_id,work_key));`);
  const query=async(sql:string,values:unknown[]=[])=>(await db.query<IntakeRow>(sql,values)).rows;
  const store=intakeStore(query,()=> '2099-01-02T12:00:00.000Z');
  const save=async(n:number,contact:IntakeSnapshot['contact'])=>{
   await query("INSERT INTO p5_estimator_drafts VALUES($1,1,'p5','draft')",[id(n)]);
   await store.save(request(n,contact));
  };
  await save(1,{name:'Dana Nelson',email:'dana@home.test',phone:'2085550100',preferredContact:'email'});
  await save(2,{name:'Recent Person',email:'recent@home.test',phone:'',preferredContact:'email'});
  await save(3,{name:'[QA] Acceptance',email:'qa@example.invalid',phone:'',preferredContact:'email'});
  await save(4,{name:'Lost Reply',email:'lost@home.test',phone:'2085550199',preferredContact:'email'});
  await query(`UPDATE p5_estimator_work SET payload=jsonb_set(payload,'{snapshot,savedAt}','"2099-01-02T11:00:00.000Z"') WHERE draft_id=$1 AND work_key=$2`,[id(1),snapshotKey(1)]);
  await query(`UPDATE p5_estimator_work SET payload=jsonb_set(payload,'{snapshot,savedAt}','"2099-01-02T11:00:00.000Z"') WHERE draft_id=$1 AND work_key=$2`,[id(3),snapshotKey(1)]);
  await query(`UPDATE p5_estimator_work SET payload=jsonb_set(payload,'{channels,team,status}','"unknown"') WHERE draft_id=$1 AND work_key=$2`,[id(4),deliveryKey(1)]);
  const sent:TeamStallMessage[]=[];
  const now=Date.parse('2099-01-02T12:00:00.000Z');
  const alert=()=>alertStalledTeamNotificationsWith({query,site:'p5',now:()=>now,send:async message=>{sent.push(message);return 'alert-1';}});
  const first=await alert();
  assert.equal(first.alerted,2);
  assert.equal(first.skipped,1);
  assert.deepEqual(sent.map(message=>message.to),[TEAM_STALL_ALERT_TO,TEAM_STALL_ALERT_TO]);
  const pending=sent.find(message=>message.text.includes('Dana Nelson'));
  const unknown=sent.find(message=>message.text.includes('Lost Reply'));
  assert.ok(pending&&unknown);
  for(const message of sent){
   assert.match(message.text,/Reference: /);
   assert.match(message.text,/Site: P5 Home Co/);
   assert.doesNotMatch(message.text,/\$\d|cost|price|margin|overhead/);
   assert.doesNotMatch(message.subject,/\$\d/);
  }
  assert.match(pending!.text,/Email: dana@home.test/);
  assert.match(pending!.text,/still waiting after 10 minutes/);
  assert.match(unknown!.text,/not being sent again automatically/);
  assert.equal((await query(`SELECT payload->'channels'->'team'->>'status' AS status FROM p5_estimator_work WHERE draft_id=$1 AND work_key=$2`,[id(4),deliveryKey(1)]))[0].status,'unknown');
  assert.equal(sent.some(message=>message.text.includes('[QA] Acceptance')),false);
  assert.equal(sent.some(message=>message.text.includes('Recent Person')),false);
  const again=await alert();
  assert.deepEqual(again,{alerted:0,skipped:0});
  assert.equal(sent.length,2);
 }finally{await db.close();}
});

test('an old blocked HubSpot post is listed once and is not sent again',async()=>{
 const db=await isolatedDatabase();
 try{
  await db.exec(`CREATE TABLE p5_estimator_drafts(id uuid PRIMARY KEY,revision integer,brand text,status text);
   CREATE TABLE p5_estimator_work(draft_id uuid REFERENCES p5_estimator_drafts(id),work_key text,payload jsonb,lease_token text,lease_until timestamptz,updated_at timestamptz DEFAULT now(),PRIMARY KEY(draft_id,work_key));`);
  const query=async(sql:string,values:unknown[]=[])=>(await db.query<IntakeRow>(sql,values)).rows;
  const store=intakeStore(query,()=> '2026-10-09T15:00:00.000Z');
  await query("INSERT INTO p5_estimator_drafts VALUES($1,1,'p5','draft')",[id(8)]);
  await store.save(request(8,{name:'October Customer',email:'oct@home.test',phone:'2085550108',preferredContact:'email'}));
  await query(`UPDATE p5_estimator_work SET payload=jsonb_set(jsonb_set(payload,'{channels,team,status}','"accepted"'),'{channels,crm}','{"status":"blocked","reason":"crm-before-cutoff","attempts":0}'::jsonb) WHERE draft_id=$1 AND work_key=$2`,[id(8),deliveryKey(1)]);
  const sent:TeamStallMessage[]=[];
  const alert=()=>alertStalledTeamNotificationsWith({query,site:'p5',now:()=>Date.parse('2026-12-05T12:00:00.000Z'),send:async message=>{sent.push(message);return 'alert-crm';}});
  assert.equal((await alert()).alerted,1);
  assert.equal(sent.length,1);
  assert.equal(sent[0].to,'hello@p5homeco.com');
  assert.notEqual(sent[0].to,'oct@home.test');
  assert.doesNotMatch(sent[0].text,/mailto:oct@home\.test/);
  assert.match(sent[0].text,/October Customer/);
  assert.match(sent[0].text,/18 November 2026/);
  assert.match(sent[0].text,/not posted again automatically|not being sent again automatically/);
  assert.doesNotMatch(sent[0].text,/\$\d|cost|price|margin/);
  assert.equal((await query(`SELECT payload->'channels'->'crm'->>'status' AS status FROM p5_estimator_work WHERE draft_id=$1 AND work_key=$2`,[id(8),deliveryKey(1)]))[0].status,'blocked');
  assert.equal((await alert()).alerted,0);
  assert.equal(sent.length,1,'a second pass does not send another alert or a customer email');
 }finally{await db.close();}
});

test('the customer sees sending, sent, a skipped test email, or a follow-up',()=>{
 assert.equal(intakeCustomerStatus('pending'),'Sending');
 assert.equal(intakeCustomerStatus('accepted'),'Sent');
 assert.equal(intakeCustomerStatus('suppressed'),'Test delivery suppressed');
 assert.equal(intakeCustomerStatus('unknown'),'We will follow up');
 assert.equal(intakeCustomerStatus('failed'),'We will follow up');
 assert.equal(intakeDeliverySettled({customer:'accepted',team:'pending'}),false);
 assert.equal(intakeDeliverySettled({customer:'suppressed',team:'accepted'}),true);
 assert.equal(INTAKE_STATUS_POLL_MS,60_000);
 const page=read('components/P5Estimator.tsx');
 assert.match(page,/watchIntakeReceipt/);
 assert.match(page,/INTAKE_STATUS_POLL_MS\s*\*\s*15/);
 assert.match(page,/intakeDeliverySettled/);
 const endpoint=read('lib/p5/intakeEndpoint.ts');
 assert.match(endpoint,/deliverSavedIntake/);
 assert.doesNotMatch(endpoint,/kickDriver\(/);
});

test('the scheduled delivery route is the workflow every 5 minutes',()=>{
 const workflow=read('.github/workflows/p5-estimator-recovery.yml');
 const route=read('app/api/cron/p5-estimator-delivery/route.ts');
 const cron=read('lib/p5/adminEndpoint.ts');
 const driver=read('lib/p5/driveEndpoint.ts');
 assert.match(workflow,/cron: '\*\/5 \* \* \* \*'/);
 assert.match(workflow,/\/api\/cron\/p5-estimator-delivery/);
 assert.match(workflow,/P5_ESTIMATOR_RECOVERY_ENABLED/);
 assert.match(route,/runDeliveryCron as POST/);
 assert.match(cron,/export async function runDeliveryCron/);
 assert.match(cron,/runEstimatorDriver/);
 assert.match(driver,/processIntakeDeliveries\(2\)/);
 assert.match(driver,/alertStalledTeamNotifications/);
});
