import { operationalMail } from "./mailDesign.ts";
import {query as liveQuery} from './database.ts';
import {ESTIMATOR_BRAND} from './brand.ts';
import {intakeSite,INTAKE_SITES} from './intakePolicy.ts';
import {intakeReference,type IntakeSnapshot} from './intakeContract.ts';
import {isSyntheticQaName} from './estimatorNotifications.ts';
import {deliveryReason} from './intakeDeliveryPolicy.ts';
import type {IntakeQuery} from './intakeStore.ts';

/** One internal alert when a real request's team email is still not sent. */
export const TEAM_STALL_AFTER_MS=10*60*1000;
export const TEAM_STALL_ALERT_TO='hello@p5homeco.com';

export interface TeamStallMessage {to:string;subject:string;text:string;html:string}

/** Internal only: name, contact, reference and site. No price, cost or scope text. */
export function teamStallMessage(snapshot:IntakeSnapshot,status:string,crm?:{status?:string;reason?:string}):TeamStallMessage|null{
 if(isSyntheticQaName(snapshot.contact?.name)||isSyntheticQaName((snapshot.scope?.answers as Record<string,unknown>|undefined)?.projectName))return null;
 const site=INTAKE_SITES[snapshot.currentSite];
 const ref=intakeReference(snapshot.projectId,snapshot.reference);
 const held=status==='unknown'||status==='failed';
 const crmBlocked=crm?.status==='blocked';
 const lines=[
  crmBlocked&&status==='accepted'
   ? 'The HubSpot lead was not created. This alert is sent once for this request. It is not posted again automatically.'
   : 'A project request team notification is not sent. This alert is sent once for this request.',
  '',
  `Name: ${snapshot.contact?.name||'Not provided'}`,
  `Email: ${snapshot.contact?.email||'Not provided'}`,
  `Phone: ${snapshot.contact?.phone||'Not provided'}`,
  `Reference: ${ref}`,
  `Site: ${site?.name||snapshot.currentSite}`,
  `Team notification: ${status}`,
 ];
 if(crmBlocked)lines.push(`CRM: blocked`, `Reason: ${deliveryReason(crm?.reason)||'The HubSpot post is blocked.'}`);
 lines.push('', held||crmBlocked
  ? 'Handle it from the saved request. It is not being sent again automatically.'
  : 'The team notification is still waiting after 10 minutes. Handle it from the saved request.');
 return {to:TEAM_STALL_ALERT_TO,subject:`Project request needs attention: ${ref}`,text:lines.join('\n'),
   html:operationalMail(`Project request needs attention: ${ref}`,lines.join('\n'),snapshot.contact)};
}

const CANDIDATES=`SELECT w.draft_id,w.work_key,w.payload AS job,s.payload->'snapshot' AS snapshot
 FROM p5_estimator_work w
 JOIN p5_estimator_drafts d ON d.id=w.draft_id
 JOIN p5_estimator_work s ON s.draft_id=w.draft_id AND s.work_key='intake-snapshot-v1:'||(w.payload->>'revision')
 WHERE w.work_key LIKE 'intake-delivery-v1:%' AND d.brand=$1 AND w.payload->'teamAlert' IS NULL
 AND (w.payload->'channels'->'team'->>'status' IN ('pending','blocked','unknown','failed')
  OR w.payload->'channels'->'crm'->>'status'='blocked')`;

export interface TeamStallDeps {
 query:IntakeQuery;
 site:string;
 now?:()=>number;
 send:(message:TeamStallMessage)=>Promise<string>;
}

/**
 * Never-attempted rows are sent by the delivery worker before this runs.
 * Unknown and failed rows are not sent again; they are listed here for a person.
 * A [QA] name is not alerted.
 */
export async function alertStalledTeamNotificationsWith(deps:TeamStallDeps):Promise<{alerted:number;skipped:number}>{
 const now=deps.now||Date.now;
 const rows=await deps.query(CANDIDATES,[deps.site]);
 let alerted=0,skipped=0;
 for(const row of rows){
  const job=row.job as {channels?:{team?:{status?:string};crm?:{status?:string;reason?:string}}};
  const snapshot=row.snapshot as IntakeSnapshot|undefined;
  const status=job?.channels?.team?.status||'';
  const crm=job?.channels?.crm;
  if(!snapshot)continue;
  const age=now()-Date.parse(snapshot.savedAt||'');
  const teamStalled=status==='unknown'||status==='failed'||((status==='pending'||status==='blocked')&&Number.isFinite(age)&&age>=TEAM_STALL_AFTER_MS);
  const crmBlocked=crm?.status==='blocked';
  if(!teamStalled&&!crmBlocked)continue;
  const draftId=String(row.draft_id),workKey=String(row.work_key);
  const claimed=await deps.query(`UPDATE p5_estimator_work SET payload=payload||jsonb_build_object('teamAlert',$3::jsonb),updated_at=now() WHERE draft_id=$1 AND work_key=$2 AND payload->'teamAlert' IS NULL RETURNING draft_id`,[draftId,workKey,JSON.stringify({state:'sending',at:new Date(now()).toISOString()})]);
  if(!claimed.length)continue;
  const message=teamStallMessage(snapshot,status,crm);
  if(!message){skipped++;await deps.query(`UPDATE p5_estimator_work SET payload=jsonb_set(payload,'{teamAlert,state}','"skipped"') WHERE draft_id=$1 AND work_key=$2`,[draftId,workKey]);continue;}
  try{
   await deps.send(message);
   alerted++;
   await deps.query(`UPDATE p5_estimator_work SET payload=jsonb_set(payload,'{teamAlert,state}','"sent"') WHERE draft_id=$1 AND work_key=$2`,[draftId,workKey]);
  }catch(error){
   console.error(`[p5-intake] team stall alert was not sent for ${draftId}: ${error instanceof Error?error.message:error}`);
   await deps.query(`UPDATE p5_estimator_work SET payload=payload-'teamAlert' WHERE draft_id=$1 AND work_key=$2`,[draftId,workKey]);
  }
 }
 return {alerted,skipped};
}

/** The scheduled driver calls this after the delivery pass. */
export async function alertStalledTeamNotifications(){
 const site=intakeSite(ESTIMATOR_BRAND.id);
 if(!site)return {alerted:0,skipped:0};
 return alertStalledTeamNotificationsWith({
  query:liveQuery,site,
  send:async message=>{
   const {sendEmail}=await import('./deliveryAdapter.ts');
   return sendEmail({to:message.to,subject:message.subject,text:message.text,html:message.html,attachments:[],key:`p5-intake-stall-${message.subject}`});
  },
 });
}
