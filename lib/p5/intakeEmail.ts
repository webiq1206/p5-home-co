import { mailFrame, mailDetails, contactActions } from "./mailDesign.ts";
import {phoneHref as dialHref} from './phoneHref.ts';
import {BRAND_EMAIL} from './brandEmail.ts';
import {intakeContactLabel,intakeChoiceLabel,intakeSavedAt} from './intakeDisplay.ts';
import {ESTIMATOR_BRAND as brand} from './brand.ts';
import {INTAKE_SITES,INTAKE_RECIPIENTS} from './intakePolicy.ts';
import {intakeReference,type IntakeSnapshot} from './intakeContract.ts';
import {SCOPE_FIELDS} from './scope.ts';
import {isSyntheticQaName} from './estimatorNotifications.ts';

const escape=(v:unknown)=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]!));
export interface IntakeEmailFile {name:string;size:number;url?:string;attached?:boolean}
/** Only submitted fields and customer-visible conversation enter this projection.
 * Extraction, private notes, provider traces and internal costs never enter it. */
export function renderIntakeEmail(s:IntakeSnapshot,team:boolean,files:IntakeEmailFile[]){
 const site=INTAKE_SITES[s.currentSite],ref=intakeReference(s.projectId,s.reference),accent=brand.id===s.currentSite?brand.accent:'#D0B496';
 const rows=[['Name',s.contact.name],['Email',s.contact.email],['Phone',s.contact.phone],['Preferred contact',intakeContactLabel(s.contact.preferredContact)],['Primary team',s.routing.teamName],['Supporting work',s.routing.supportingServices.map(x=>x.replaceAll('-',' ')).join(', ')],['Submitted through',INTAKE_SITES[s.originSite].name]];
 const answers=Object.entries(s.scope.answers).filter(([,v])=>v?.trim()).map(([k,v])=>[Object.hasOwn(SCOPE_FIELDS,k)?SCOPE_FIELDS[k as keyof typeof SCOPE_FIELDS].label:k,Object.hasOwn(SCOPE_FIELDS,k)&&SCOPE_FIELDS[k as keyof typeof SCOPE_FIELDS].kind==='choice'?intakeChoiceLabel(k,v||''):v||'']);
 const details=[['Desired outcome',s.details.desiredOutcome],['Project context',s.details.workContext],['Budget',s.details.budget]].filter(([,v])=>v);
 const next='The team will review your scope and files before preparing an estimate. We will use your preferred contact method if more information or a site visit is needed. This is a project request, not a priced estimate.';
 const fileNote=files.length?'Every saved file is listed below. Attached originals are identified individually. Private download links expire after 14 days; keep them private. If a link expires, contact the team for help.':'No files were submitted.';
 const fileText=files.map(f=>`${f.name} (${f.size.toLocaleString('en-US')} bytes)${f.attached?': attached original':''}${f.url?`\nPrivate download: ${f.url}`:': saved with your request; delivery access is pending'}`).join('\n');
 const conversation=s.details.transcript.map(m=>`${m.role==='user'?(team?'Customer':'You'):'Project assistant'}${m.label?` · ${m.label}`:''}: ${m.text}${m.caption?`\n${m.caption}`:''}${m.files?.length?`\nFiles: ${m.files.join(', ')}`:''}`).join('\n\n');
 const qa=isSyntheticQaName(s.contact.name)||isSyntheticQaName((s.scope.answers as Record<string,unknown>|undefined)?.projectName);
 const title=team?`${qa?'[QA] ':''}New project request`:'Your project request has been received';
 const phone=brand.phone,phoneHref=dialHref(phone);
 // A site's own scheduling block (brandEmail.ts), for the customer's copy only.
 const schedule=team?null:BRAND_EMAIL.requestSchedule?.({accent})||null;
 const text=[site.name,title,`Request ${ref}`,`Received: ${intakeSavedAt(s.savedAt)}`,'','WHAT HAPPENS NEXT',next,...(schedule?.text?['',schedule.text]:[]),`Call ${phone}: ${phoneHref}`,'',...rows.map(([k,v])=>`${k}: ${v||'Not provided'}`),'','PROJECT SCOPE',s.scope.text||'See submitted answers and files.','',...answers.concat(details).map(([k,v])=>`${k}: ${v}`),'','FILES',fileNote,fileText,...(s.unresolved.length?['','DETAILS TO CONFIRM',...s.unresolved]:[]),...(conversation?['',team?'CUSTOMER SUBMITTED CONVERSATION':'YOUR SUBMITTED CONVERSATION',conversation]:[]),'',`Contact ${INTAKE_RECIPIENTS[s.currentSite]} about this request.`,...(!s.contact.email?['No customer confirmation email was requested; follow up using the supplied phone number.']:[])].join('\n');
 const paragraph=(v:string)=>`<p style="margin:0 0 16px;white-space:pre-wrap;overflow-wrap:anywhere">${escape(v)}</p>`;
 const heading=(v:string)=>`<h2 style="font-size:19px;margin:28px 0 12px;color:${brand.ink}">${escape(v)}</h2>`;
 const table=(items:string[][])=>items.length?mailDetails(items.map(([k,v])=>[k,v||'Not provided'])):'';
 const html=mailFrame({
   brand:site.name,label:`Request ${ref}`,title,
   content:`${paragraph(team?`${s.contact.name || 'Customer'} · ${intakeContactLabel(s.contact.preferredContact)}`:`Thank you${s.contact.name?`, ${s.contact.name}`:''}. Here is a copy of the project you sent us.`)}
   ${team?contactActions(s.contact):''}
   ${paragraph(`Received ${intakeSavedAt(s.savedAt)}`)}
   ${heading('What happens next')}${paragraph(next)}${schedule?.html||''}
   ${heading('Project at a glance')}${table(rows)}
   ${heading(team?'Project scope':'Your project scope')}${paragraph(s.scope.text||'See submitted answers and files.')}
   ${table(answers.concat(details))}
   ${heading(`Files (${files.length})`)}${paragraph(fileNote)}${files.map(f=>`<p style="padding:12px;background:#F7F5F3;overflow-wrap:anywhere"><strong>${escape(f.name)}</strong><br/>${f.size.toLocaleString('en-US')} bytes · ${f.attached?'Original attached':'Saved original'}${f.url&&/^https:\/\//i.test(f.url)?`<br/><a href="${escape(f.url)}" style="color:${brand.ink};text-decoration:underline">Download original privately</a>`:'<br/>Delivery access is pending.'}</p>`).join('')}${s.unresolved.length?heading('Details to confirm')+s.unresolved.map(paragraph).join(''):''}${conversation?heading(team?'Customer submitted conversation':'Your submitted conversation')+paragraph(conversation):''}${!s.contact.email?paragraph('Phone-only inquiry: no customer confirmation email was requested.'):''}
   ${heading('Contact '+site.name)}
   <a href="mailto:${INTAKE_RECIPIENTS[s.currentSite]}" style="color:${brand.ink}">${INTAKE_RECIPIENTS[s.currentSite]}</a>
   ${team?'':contactActions({phone,email:INTAKE_RECIPIENTS[s.currentSite]})}`,
 });
 return {text,html,subject:`${qa&&team?'[QA] ':''}${site.name}: ${team?'Project request':'Your project request'} ${ref}`};
}
