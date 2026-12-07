"use client";
import {P5AddressInput} from './P5AddressInput';
import {P5IntakeReview,P5IntakeReceipt} from './P5IntakeReview';
import {publicProjectMode,intakeSite,routeIntake,intakeRoutingContext,INTAKE_COPY,INTAKE_SITES,type SupportingService} from '../lib/p5/intakePolicy';
import {incomingTransfer,clearIncomingTransfer,persistOutgoingTransfer,outgoingTransfer,recoverOutgoingTransfer,clearOutgoingTransfer,newTransferSeed,browserTransferProof,openTransferredProject,acceptTransferredDraft,persistTransferredDraft,type BrowserTransferView,type BrowserTransferProof} from '../lib/p5/intakeTransferBrowser';
import {reconcileQuestionMemory,recordQuestion,answerState,mergeQuestionMemory,type QuestionState} from '../lib/p5/intakeQuestionMemory';
import {intakeQuestions} from '../lib/p5/intakeQuestions';
import {captureAttribution} from "../lib/p5/browserAttribution";
import {emptyIntakeDetails,intakeContact,IntakeContactError,type IntakeContactField,requireIntakeReceipt,intakeReviewFingerprint,intakeScopeReviewed,type IntakeReceipt} from '../lib/p5/intakeContract';
import {INTAKE_STATUS_POLL_MS,intakeDeliverySettled} from '../lib/p5/intakeDisplay';
import {applyIntakeReload,intakeReloadScreen} from '../lib/p5/intakeReload';
import {estimateDeliveryStates,DELIVERY_LABEL} from '../lib/p5/deliveryPresentation.ts';
import {P5EstimatorNavigation} from './P5EstimatorNavigation';
import {P5ExitOffer,type ExitOfferHandle} from './P5ExitOffer';
import {CLIENT_BUDGET_MS,CLIENT_BACKGROUND_BUDGET_MS,ProcessingDeadlineError,remainingBudget,withinDeadline,fetchWithinDeadline,isProcessingDeadline} from '@/lib/p5/processingBudget';
import {completeSubmission} from '@/lib/p5/submitProgress';
import P5EstimateDetails from './P5EstimateDetails';
import P5ReviewRequest from './P5ReviewRequest';
import P5ProcessingStatus,{type WaitChoice} from './P5ProcessingStatus';
import {analysisMessage,projectMaterials,type ProcessingStatus} from '@/lib/p5/processingStatus';
import {customerChoiceLabel,selectCustomerAnswer,contextualCustomerAnswer,exactCustomerChoice,customerQuestionKey} from '@/lib/p5/customerAnswers';
import {useCallback,useEffect,useId,useLayoutEffect,useMemo,useRef,useState} from 'react';
import {ESTIMATOR_BRAND as brand} from '@/lib/p5/brand';
import {phoneHref} from '@/lib/p5/phoneHref';
import {estimatorTheme,estimatorThemeStyle} from '@/lib/p5/theme';
import {SCOPE_FIELDS,SCOPE_FILE_LIMIT,SCOPE_MAX_PAGES,SCOPE_BATCH_LIMIT,SCOPE_FILE_COUNT,SCOPE_UPLOAD_HELP,type ScopeField,type ScopeAnswers,type ScopeUpload} from '@/lib/p5/scope';
import {questionContext,scopeFieldApplies} from '@/lib/p5/dynamicQuestions';
import {sameAnswer,deriveScopeAnswers,finishOptionsForService,questionForField,scopeQuestionsForBrand as scopeQuestions,scopeAssumptions,validateScopeAnswer,type ScopeQuestion} from '@/lib/p5/adaptive';
import {draftHasUserContent,loadBrowserDraft,newBrowserDraft,persistBrowserDraft,draftHeaders,cacheFiles,loadCachedFiles,clearCachedFiles,requireDraftReceipt,archiveBrowserDraft,listBrowserDraftRecoveries,replaceBrowserDraft,restoreBrowserDraft,missingPendingFiles,DEVICE_CACHE_LIMIT,type BrowserDraft,type BrowserDraftRecovery,type TranscriptEntry,readJson,withTimeout} from '@/lib/p5/browserDraft';
import {mergeProjectSource,type ProjectSource} from '@/lib/p5/projectSource';
import {resumeWizardDraft} from '@/lib/p5/wizardResume';
import {snapshotProjectFile} from '@/lib/p5/fileSnapshot';
import {transferLargeFiles} from '@/lib/p5/resumableTransfer';
import {fileDigest} from '@/lib/p5/fileDigest';
import {transferProjectFiles} from '@/lib/p5/uploadTransfer';
import {unaskedQuestions} from '@/lib/p5/questionBudget';
import {customerPresentation,fieldCategory,HIDE_CUSTOMER_UNIT_RATES,priceText,priceLabel} from '@/lib/p5/presentation';
import styles from './P5Estimator.module.css';
import type {EstimateDocument} from '@/lib/p5/estimateDocument';
import {reportProgress,trackScopeEvent} from '@/lib/p5/progress';
import {trackGoogleAdsLeadConversion} from '@/lib/googleAdsConversion';
import {displayScopeText,refreshAnalyzedScope,replaceAnalyzedScope,replacesEntireScope,scopeFingerprint,scopeTextChanged,sourceSnapshot,sourceSnapshotsEqual} from '@/lib/p5/scopeReplacement';
import {ESTIMATOR_VERSION,estimatorRelease} from '@/lib/p5/version';
import type {SavedEstimatePreview} from '@/lib/p5/qaSavedEstimateView';
import {parseNumericAnswer} from '@/lib/p5/answerParsing';

const textAnswers=(a:ScopeAnswers)=>JSON.stringify(Object.entries(a).filter(([k,v])=>SCOPE_FIELDS[k as ScopeField].kind==='text'&&v?.trim()).sort(([a],[b])=>a.localeCompare(b)));
const labels:Record<string,string>={handyman:'Home repairs',re10:'Inspection and RE-10 repairs','cabinet-product':'Cabinets, supply only','cabinet-install':'Cabinet installation',kitchen:'Kitchen remodel',bathroom:'Bathroom remodel',remodel:'Other interior remodel','whole-home':'Whole-home remodel',addition:'Home addition',adu:'ADU','new-construction':'New home','change-order':'Change order',rush:'Rush work',refresh:'Essential','mid-range':'Signature','high-end':'Premium',luxury:'Luxury',standard:'Standard',priority:'Priority',emergency:'Emergency',complex:'Complex',yes:'Yes',no:'No'};
const readable=(field:ScopeField,value:string)=>field==='cabinetRoom'?value.replaceAll('-',' ').replace(/\b\w/g,letter=>letter.toUpperCase()):labels[value]||value.replaceAll('-',' ');
const brandId=brand.id as string;
const PDF_STATE_LABEL={available:'Available',preparing:'Preparing',downloaded:'Downloaded',failed:'Retry'} as const;
const SUGGESTIONS:Record<string,string[]>={
  construction:['I need pricing for a new build','I have plans I want you to review','Help me estimate an addition or ADU'],
  remodeling:['Help me price a remodel','I have plans I want you to review','Estimate this scope of work'],
  handyman:['Estimate my repair list','Review my inspection report and estimate the repairs','Upload a file and build an estimate'],
  cabinet:['Help me price new cabinets','I have drawings I want you to review','Estimate this scope of work'],
  p5:['Estimate my construction project','I have plans I want you to review','Help me price a remodel'],
  re10:['Upload my RE-10 and inspection pages','Review my inspection repair list','Send the RE-10 for a written quote'],
};
// The four tiers of the owner's master price book. The value 'refresh' is what the
// selector has always stored for the lowest tier; customers see it as Essential.
const FINISH_LEVELS:[string,string][]=[['refresh','Essential. Production-builder spec: stock cabinets, LVP or carpet, laminate or entry-level quartz, standard fixtures, vinyl windows, hollow-core doors.'],['mid-range','Signature. Semi-custom cabinets, quartz or granite, engineered hardwood, tiled showers, name-brand fixtures, solid-core doors. The most common choice.'],['high-end','Premium. Custom cabinets, quartzite or premium quartz, wide-plank white oak, frameless glass, designer fixtures, custom trim.'],['luxury','Luxury. Inset or European cabinetry, full-height slabs, custom millwork, pro or integrated appliances, luxury plumbing brands.']];
const composerPlaceholder='Describe your project in your own words, or attach plans, photos and documents.';
const AttachGlyph=()=><svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M21.4 11.05l-9.19 9.19a6 6 0 0 1-8.49-8.49l9.19-9.19a4 4 0 0 1 5.66 5.66l-9.2 9.19a2 2 0 0 1-2.83-2.83l8.49-8.48"/></svg>;
const MicGlyph=()=><svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><rect x="9" y="2" width="6" height="12" rx="3"/><path d="M5 10a7 7 0 0 0 14 0M12 17v5M8 22h8"/></svg>;
const FileGlyph=()=><svg aria-hidden="true" className={styles.chipIcon} width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6"/></svg>;
const accept='.pdf,.jpg,.jpeg,.png,.webp,.gif,.heic,.heif,.tif,.tiff,.avif,.txt,.csv,.json,.xlsx,.xls,.ods,.docx,.doc';
const STEP_LABELS=['Project','Details','Estimate'];
type Recognition={continuous:boolean;interimResults:boolean;lang:string;onresult:((event:any)=>void)|null;onerror:((event:any)=>void)|null;onend:(()=>void)|null;start:()=>void;stop:()=>void};
type Paused={kind:'analysis'|'pricing';processing:ProcessingStatus|null};
type MissingField={field:ScopeField;label:string};
const theme=estimatorTheme();
const EMAIL=/^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const newEntry=(role:TranscriptEntry['role'],text:string,extra:Partial<TranscriptEntry>={}):TranscriptEntry=>({id:`${Date.now().toString(36)}-${Math.random().toString(36).slice(2,8)}`,role,text,at:Date.now(),...extra});
function Message({role,children,last}:{role:'user'|'assistant';children:React.ReactNode;last?:boolean}){return <div className={styles.msg} data-role={role} data-last-user={last?'':undefined}><div className={styles.bubble}>{children}</div></div>;}

export interface P5EstimatorProps {defaultService?:string;entryLabel?:string;headingAs?:'h1'|'h2';projectSource?:ProjectSource;layout?:'page'|'embedded';onExit?:()=>void;savedPreview?:SavedEstimatePreview;}

export function P5Estimator({defaultService='',entryLabel,headingAs='h1',projectSource,layout='embedded',onExit,savedPreview}:P5EstimatorProps){
  const readOnly=Boolean(savedPreview);
  const initialView=savedPreview?.view;
  const initialDraft:BrowserDraft|null=initialView?{id:initialView.id,key:'',revision:initialView.revision,text:'',answers:{service:initialView.document.service},extraction:null,contact:{name:'',email:'',phone:''},step:2,updatedAt:0,uploads:[],wizard:{skipped:[],resolutions:{}},dirty:false,transcript:[]}:null;
  const [draft,setDraft]=useState<BrowserDraft|null>(initialDraft);const current=useRef<BrowserDraft|null>(initialDraft);
  const intakePoll=useRef(0);
  const [files,setFiles]=useState<File[]>([]);const filesRef=useRef<File[]>([]);const fileInput=useRef<HTMLInputElement|null>(null);const composerRef=useRef<HTMLTextAreaElement|null>(null);
  // What the PDF card claims is what actually happened: nothing is called "Ready" before it exists.
  const [pdfState,setPdfState]=useState<'available'|'preparing'|'downloaded'|'failed'>('available');
  // Saved versions of this estimate and the plain-language change request for the next one.
  const [versions,setVersions]=useState<{revision:number;submittedAt:string|null;total:string;reference:string}[]>([]);
  const [reviseText,setReviseText]=useState('');
  const [busy,setBusy]=useState('');const busyRef=useRef(false);
  // Which operation is running, declared by its caller rather than guessed from the progress message.
  const [runKind,setRunKind]=useState<Paused['kind']|null>(null);const [error,setErrorText]=useState('');const [manualReviewAvailable,setManualReviewAvailable]=useState(false);const [warning,setWarning]=useState('');const [status,setStatus]=useState('');
  const setError=(message:string,manualReview=false)=>{setErrorText(message);setManualReviewAvailable(Boolean(message)&&manualReview);};
  const [uploadPercent,setUploadPercent]=useState<number|null>(null);const [preparingFiles,setPreparingFiles]=useState(!savedPreview);const [dragging,setDragging]=useState(false);
  const [processing,setProcessing]=useState<ProcessingStatus|null>(null);const lastProcessing=useRef<ProcessingStatus|null>(null);
  const [paused,setPaused]=useState<Paused|null>(null);const resuming=useRef(false);
  const [missingFields,setMissingFields]=useState<MissingField[]>([]);const [verificationItems,setVerificationItems]=useState<string[]>([]);
  const started=useRef(false);
  const [reply,setReply]=useState('');
  const [editText,setEditText]=useState('');const [addingDetails,setAddingDetails]=useState(false);
  const [recoveries,setRecoveries]=useState<BrowserDraftRecovery[]>([]);
  // Defense in depth: whatever a current or historical response carries, the page
  // only ever renders the allowlisted customer projection of it.
  const [rawResult,setResult]=useState<any>(initialView?.result||null);const [estimateDoc,setEstimateDoc]=useState<EstimateDocument|null>(initialView?.document||null);const result=useMemo(()=>rawResult?customerPresentation(rawResult,{hideUnitRates:HIDE_CUSTOMER_UNIT_RATES}):null,[rawResult]);const [delivery,setDelivery]=useState<any[]>(initialView?.delivery||[]);const deliveryChecks=useRef(0);const [confirmed,setConfirmed]=useState(false);
  const [intakeReceipt,setIntakeReceipt]=useState<IntakeReceipt|null>(null);
  const [transferView,setTransferView]=useState<BrowserTransferView|null>(null);
  const intakeMode=!readOnly&&!result&&publicProjectMode(brandId,draft?.answers.service)==='review';
  const [active,setActive]=useState<ScopeQuestion|null>(null);const [editField,setEditField]=useState<ScopeField|''>('');
  const [listening,setListening]=useState(false);const [speechAvailable,setSpeechAvailable]=useState(false);const recognition=useRef<Recognition|null>(null);
  const [expanded,setExpanded]=useState(false);const [topInset,setTopInset]=useState(0);const [bottomInset,setBottomInset]=useState(0);
  const queue=useRef<Promise<unknown>>(Promise.resolve());const mounted=useRef(false);const rootRef=useRef<HTMLDivElement>(null);const threadRef=useRef<HTMLDivElement>(null);const stageRef=useRef<HTMLElement|null>(null);const confirmationRef=useRef<HTMLInputElement>(null);const contactNameRef=useRef<HTMLInputElement>(null);const contactEmailRef=useRef<HTMLInputElement>(null);const contactPhoneRef=useRef<HTMLInputElement>(null);const contactPreferenceRef=useRef<HTMLSelectElement>(null);const id=useId();const Heading=headingAs;
  const pendingUserMessage=useRef<{text:string;files:string[];caption?:string}|null>(null);
  const [contactReached,setContactReached]=useState(false);
  const [restoringDraft,setRestoringDraft]=useState(false);
  const [draftConflict,setDraftConflict]=useState<BrowserDraft|null>(null);
  const [contactErrorFields,setContactErrorFields]=useState<IntakeContactField[]>([]);
  const [validationTarget,setValidationTarget]=useState<'confirmation'|'contact'|''>('');
  const frameActive=layout==='page'||expanded;
  const exitOffer=useRef<ExitOfferHandle|null>(null);
  const apply=useCallback((next:BrowserDraft)=>{if(readOnly)return;current.current=next;setDraft(next);if(!persistBrowserDraft(next))setStatus('Keep this page open. This browser cannot save your work on this device.');},[readOnly]);
  const change=(update:Partial<BrowserDraft>)=>{if(!current.current)return;apply({...current.current,...update,dirty:true,updatedAt:Date.now()});setConfirmed(false);};
  const changeContact=(key:keyof BrowserDraft['contact'],value:string)=>{const latest=current.current;if(latest)change({contact:{...latest.contact,[key]:value}});};
  const log=(...entries:TranscriptEntry[])=>{const d=current.current;if(!d||!entries.length)return;apply({...d,transcript:[...(d.transcript||[]),...entries],...(intakeMode?{dirty:true,updatedAt:Date.now()}: {})});};
  // Persist topic state independently of model wording and the legacy pricing wizard.
  const remember=(d:BrowserDraft,q?:ScopeQuestion,state:QuestionState='asked',value=''):BrowserDraft=>{
    if(!intakeMode)return d;
    const site=intakeSite(brandId)!;
    let questionMemory=reconcileQuestionMemory(d);
    if(q)questionMemory=recordQuestion(questionMemory,q,state,value,d.revision);
    if(JSON.stringify(questionMemory)===JSON.stringify(d.intake?.questionMemory)||!questionMemory.entries.length&&!d.intake)return d;
    return {...d,intake:{...emptyIntakeDetails(),projectId:`${site}:${d.id}`,originSite:site,currentSite:site,version:d.revision,contact:{...d.contact,preferredContact:'either'},...d.intake,questionMemory},dirty:true,updatedAt:Date.now()};
  };
  const questions=(d:BrowserDraft)=>intakeMode?intakeQuestions(d):unaskedQuestions(scopeQuestions(d.answers,d.extraction,d.conflicts||[],d.wizard?.skipped||[],d.pricedFields||[],d.text),d.transcript,d.pricedFields||[],d.pendingReply?.id);
  const resume=(d:BrowserDraft)=>{const next=questions(d)[0]||null;setActive(next);setReply(d.pendingReply?.id===customerQuestionKey(next)?d.pendingReply?.answer||'':'');apply(resumeWizardDraft(next&&intakeMode?{...remember(d,next),pendingReply:{id:customerQuestionKey(next)!,answer:d.pendingReply?.id===customerQuestionKey(next)?d.pendingReply?.answer||'':''}}:remember(d),Boolean(next)));};
  const engage=()=>{if(layout==='embedded'&&!expanded)setExpanded(true);};
  const scrollThread=(el:HTMLElement|null,block:'start'|'center'='start')=>{
    const thread=threadRef.current;if(!el||!frameActive)return;
    const reduced=typeof window.matchMedia==='function'&&window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const behavior:ScrollBehavior=reduced?'auto':'smooth';
    if(!thread||getComputedStyle(thread).overflowY==='visible'){if(frameActive)el.scrollIntoView({block:block==='start'?'start':'center',behavior});return;}
    const offset=el.getBoundingClientRect().top-thread.getBoundingClientRect().top+thread.scrollTop;
    const top=block==='start'?offset-8:offset-thread.clientHeight/2+el.offsetHeight/2;
    thread.scrollTo({top:Math.max(0,top),behavior});
  };
  const positionThread=useCallback((el:HTMLElement|null)=>{
    const thread=threadRef.current;if(!el||!frameActive)return;
    if(!thread||getComputedStyle(thread).overflowY==='visible'){if(frameActive)el.scrollIntoView({block:'start'});return;}
    thread.scrollTo({top:Math.max(0,el.getBoundingClientRect().top-thread.getBoundingClientRect().top+thread.scrollTop-8),behavior:'auto'});
  },[frameActive]);
  const showQuestions=(d:BrowserDraft)=>{setContactReached(false);const next=questions(d)[0]||null;setActive(next);if(!next){trackScopeEvent('repairsConfirmed',d.answers.service);trackScopeEvent('contactViewed',d.answers.service);}apply({...remember(d,next||undefined),step:next?1:2,...(next&&intakeMode?{pendingReply:{id:customerQuestionKey(next)!,answer:d.pendingReply?.id===customerQuestionKey(next)?d.pendingReply?.answer||'':''}}:{pendingReply:undefined})});setAddingDetails(false);setConfirmed(false);setMissingFields([]);setVerificationItems([]);};
  const answer=(key:ScopeField,value:string)=>{
    const d=current.current;if(!d)return;
    let answers={...d.answers,[key]:value};
    if((key==='length'||key==='width')&&d.answers.length&&d.answers.width&&d.answers.sqft===deriveScopeAnswers({...d.answers,sqft:''}).sqft)answers.sqft='';
    answers=deriveScopeAnswers(answers);
    change({answers,conflicts:(d.conflicts||[]).filter(c=>c.field!==key),wizard:{...d.wizard,skipped:(d.wizard?.skipped||[]).filter(k=>k!==key),resolutions:{...d.wizard?.resolutions,[key]:value}}});
  };
  const operationBudget=useRef<{deadline:number;controller:AbortController}|null>(null);
  const operationFetch=useCallback<typeof fetch>((input,init)=>{if(readOnly)return Promise.reject(new Error('This saved QA view is read-only.'));const budget=operationBudget.current;return fetchWithinDeadline(fetch,input,{...init,...(budget?{signal:budget.controller.signal}:{})},budget?.deadline||Date.now()+CLIENT_BUDGET_MS);},[readOnly]);
  useEffect(()=>{
    if(savedPreview){
      // Keyed read-only instances are initialized in memory, without device recovery.
      mounted.current=true;
      return()=>{mounted.current=false;};
    }
    captureAttribution();
    // An emailed estimate link (?estimate=<id>&t=<signed token>) is exchanged once for a key for this
    // device, saved like any draft, and the page reloads on a clean address; the saved estimate or its
    // live progress then loads through the normal restore below. A bad or expired link says so.
    {const params=new URLSearchParams(window.location.search);const linkId=params.get('estimate'),linkToken=params.get('t');
      if(linkId&&linkToken){
        const clean=new URL(window.location.href);clean.searchParams.delete('estimate');clean.searchParams.delete('t');
        void fetch('/api/p5-estimator/open',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({id:linkId,t:linkToken})}).then(r=>readJson(r).then(v=>({ok:r.ok,v}))).then(({ok,v})=>{
          if(!ok||!v?.key){window.history.replaceState(null,'',clean.toString());setError(v?.error||'This estimate link could not be opened. Contact us and we will send a new one.');return;}
          const base=loadBrowserDraft(defaultService,projectSource?.id);
          if(base.id!==v.id&&(base.revision>0||base.text.trim()))archiveBrowserDraft(base);
          persistBrowserDraft({...newBrowserDraft(String(v.service||defaultService)),namespace:base.namespace,id:v.id,key:v.key,revision:Number(v.revision)||1,text:String(v.text||''),answers:v.answers||{},contact:v.contact||{name:'',email:'',phone:''},step:2});
          window.location.replace(clean.toString());
        }).catch(()=>{window.history.replaceState(null,'',clean.toString());setError('This estimate link could not be opened right now. Check your connection and open it again.');});
        return;
      }}
    mounted.current=true;const loaded=loadBrowserDraft(defaultService,projectSource?.id);let d=projectSource&&!loaded.sourceDetached?mergeProjectSource(loaded,projectSource):loaded;
    try{d={...d,intakeTransfer:recoverOutgoingTransfer(d,intakeSite(brandId)||'p5')||undefined};}catch{setStatus('Outgoing transfer recovery needs attention. Keep this page open.');}
    const cachedReceipt=intakeMode&&intakeReloadScreen(d.savedIntake)==='confirmation'?d.savedIntake:undefined;
    if(intakeMode&&(d.revision>0||cachedReceipt))setRestoringDraft(true);
    if(cachedReceipt){
      const confirmed=applyIntakeReload({...d,savedIntake:cachedReceipt},cachedReceipt);
      apply(confirmed);setActive(null);setIntakeReceipt(cachedReceipt);void watchIntakeReceipt(confirmed,cachedReceipt);
    }else resume(d);
    try{
      const incoming=incomingTransfer(intakeSite(brandId)||'p5');
      if(incoming){setTransferView({role:'destination',state:'importing',proof:incoming,binding:incoming.binding});setPreparingFiles(false);return()=>{mounted.current=false;};}
    }catch{setStatus('Transfer recovery could not be read on this device. Keep the original project page open.');}
    if(d.intakeTransfer){
      setTransferView({role:'source',state:'recovering',proof:d.intakeTransfer.proof,binding:d.intakeTransfer.proof?.binding});setPreparingFiles(false);
      void fetch('/api/p5-estimator/intake-transfer/status',{headers:draftHeaders(d),cache:'no-store'}).then(r=>readJson(r).then(value=>{if(!r.ok)throw new Error(value.error);return value;})).then(value=>{
        if(!mounted.current)return;const saved=value.transfer;
        if(saved?.state==='cancelled'){
          clearOutgoingTransfer(d.id,saved.binding.transferId);window.location.reload();return;
        }
        const exact=saved?.binding?outgoingTransfer(d,intakeSite(brandId)||'p5',saved.binding.transferId):d.intakeTransfer;if(exact){d={...d,intakeTransfer:exact};apply(d);}
        setTransferView({role:'source',state:saved?.state||'recovering',binding:saved?.binding||exact?.proof?.binding,proof:exact?.proof});
      }).catch(()=>setError('The transfer status could not be checked. Your saved project and recovery details are retained. Retry when connected.'));
      return()=>{mounted.current=false;};
    }
    // A project carried over from a sister company arrives as a single-use code; claim it once and
    // start from it. The code is removed from the address bar so a refresh or a shared link never reuses it.
    const carriedCode=new URLSearchParams(window.location.search).get('continue');
    if(carriedCode){
      const url=new URL(window.location.href);url.searchParams.delete('continue');window.history.replaceState(null,'',url.toString());
      void fetch('/api/p5-estimator/handoff',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({action:'claim',code:carriedCode})}).then(r=>r.json()).then((carried:{text?:string;answers?:Record<string,string>;fromName?:string;requiredFiles?:Array<{name:string;size:number}>;error?:string})=>{
        if(!mounted.current)return;
        if(carried.error||!current.current){setWarning(carried.error||'');return;}
        const answers=Object.fromEntries(Object.entries(carried.answers||{}).filter(([key])=>Object.hasOwn(SCOPE_FIELDS,key)));
        if((current.current.text.trim()||current.current.revision>0||current.current.pendingFiles?.length||current.current.uploads?.length)&&!archiveBrowserDraft(current.current))throw new Error('Your existing project could not be backed up. Keep both project tabs open and retry.');
        const next={...newBrowserDraft(defaultService),namespace:current.current.namespace,text:carried.text||'',answers,pendingFiles:carried.requiredFiles||[]};
        if(!persistBrowserDraft(next))throw new Error('This browser could not save the transferred project. Return to the original site and retry.');
        filesRef.current=[];setFiles([]);apply(next);setPreparingFiles(false);setConfirmed(false);
        setStatus(`Your project details were carried over from ${carried.fromName||'another P5 company'}.${next.pendingFiles.length?' Reattach the listed original files before continuing.':''}`);
      }).catch(()=>{setError('Your project transfer could not be opened. Return to the original site and retry; your original project remains saved.');});
    }setRecoveries(listBrowserDraftRecoveries(d.namespace));setWarning(d.analysisWarning||d.extraction?.reviewNotes.find(n=>n.startsWith("Your files are saved, but"))||"");
    setSpeechAvailable(Boolean((window as any).SpeechRecognition||(window as any).webkitSpeechRecognition));
    // The composer stays locked until device recovery settles, so a reload can
    // never send a project while files chosen earlier are silently missing.
    setPreparingFiles(true);
    withTimeout(loadCachedFiles(d.id),15000,'File recovery did not respond. Reload or select your original files again before continuing.').then(f=>{if(mounted.current&&current.current?.id===d.id){filesRef.current=f;setFiles(f);requireRecoveredFiles();}}).catch(error=>{if(mounted.current&&current.current?.id===d.id)setError(error instanceof Error?error.message:'File recovery is unavailable. Select your original files again before continuing; your saved answers are retained.');}).finally(()=>{if(mounted.current&&current.current?.id===d.id)setPreparingFiles(false);});
    // A committed first save can lose its acknowledgement, leaving local revision zero.
    // Read before enabling another save, including that recoverable zero-revision state.
    if(d.revision>0||intakeMode){setRestoringDraft(true);withTimeout(fetch('/api/p5-estimator/draft',{headers:draftHeaders(d),cache:'no-store'}),15000,'Saved project recovery did not respond.').then(r=>r.ok?r.text().then(b=>{try{return JSON.parse(b);}catch{return null;}}):null).then(async data=>{
      if(!mounted.current||!data?.draft||current.current?.id!==d.id)return;
      checkOperation();const saved=requireDraftReceipt(data);setVersions(Array.isArray(data.versions)?data.versions:[]);
      if(['intake-transferring','intake-transferred','intake-importing'].includes(saved.status)){
        setTransferView({role:'source',state:'recovering'});setPreparingFiles(false);
        const response=await fetch('/api/p5-estimator/intake-transfer/status',{headers:draftHeaders(d),cache:'no-store'});const value=await readJson(response);
        if(value.transfer)setTransferView({role:'source',state:value.transfer.state,binding:value.transfer.binding});
        setStatus('This project has a transfer in progress. Resume on the browser where the transfer began. Its original details and files are retained.');return;
      }
      if(intakeMode){
        const response=await fetch('/api/p5-estimator/intake',{headers:draftHeaders(d),cache:'no-store'});
        const value=response.ok?await readJson(response):null;
        let receipt:IntakeReceipt|null=null;try{if(value?.receipt)receipt=requireIntakeReceipt(value.receipt);}catch{receipt=null;}
        // A saved request stays on its confirmation, even when this device still has the review step or unsaved edits.
        if(intakeReloadScreen(receipt)==='confirmation'&&receipt){
          const confirmed=applyIntakeReload({...d,...saved,key:d.key,transcript:saved.intake?.transcript||d.transcript,savedIntake:receipt} as BrowserDraft,receipt);
          apply(confirmed);setActive(null);setIntakeReceipt(receipt);void watchIntakeReceipt(confirmed,receipt);return;
        }
      }
      if(current.current.revision>saved.revision)return;
      if(saved.status==='submitted'){
        if(!sourceSnapshotsEqual(sourceSnapshot(d),sourceSnapshot(current.current as BrowserDraft)))return;
        const response=await operationFetch('/api/p5-estimator/submit',{method:'POST',headers:{...draftHeaders(d),'Content-Type':'application/json'},body:JSON.stringify({revision:saved.revision})});const value=await readJson(response);
        if(value.result&&mounted.current){setResult(value.result);setEstimateDoc(value.document||null);setDelivery(value.delivery||[]);}return;
      }
      if(!sourceSnapshotsEqual(sourceSnapshot(d),sourceSnapshot(current.current as BrowserDraft)))return;
      // An estimate still being prepared on the server (the page was closed, or opened from the emailed
      // link): show its live progress; the existing pricing poll picks the job up where it is.
      if(!intakeMode&&data.submission?.state==='processing'&&saved.revision===d.revision){resume({...d,...saved,key:d.key,step:2,updatedAt:d.updatedAt,transcript:d.transcript} as BrowserDraft);setPaused({kind:'pricing',processing:null});setStatus('Your estimate is still being prepared. It will appear here when it is ready.');return;}
      if(intakeMode&&d.dirty&&saved.revision>d.revision&&!sourceSnapshotsEqual(sourceSnapshot(d),sourceSnapshot({...saved,text:String(saved.text||'')}))){
        setDraftConflict({...d,...saved,key:d.key,transcript:saved.intake?.transcript||[],step:0,dirty:false} as BrowserDraft);
        setError('The saved project has different details. Your local edits are retained. Open the saved version to review it; this device copy will remain in saved recovery.');return;
      }
      if(!d.dirty&&current.current.updatedAt===d.updatedAt&&saved.revision>=d.revision){const restored={...d,...saved,key:d.key,step:d.step,updatedAt:d.updatedAt,transcript:saved.intake?.transcript||d.transcript} as BrowserDraft;resume(restored);}
      else apply({...current.current,revision:saved.revision,uploads:saved.uploads,analyzedUploads:saved.analyzedUploads,extraction:current.current.extraction||saved.extraction||null});
    }).catch(()=>setStatus('Your saved answers are available on this device. Reconnect to save online.')).finally(()=>{if(mounted.current&&current.current?.id===d.id)setRestoringDraft(false);});}
    const preventFileNavigation=(event:DragEvent)=>{if(event.dataTransfer?.types.includes('Files'))event.preventDefault();};
    window.addEventListener("drop",preventFileNavigation);window.addEventListener("dragover",preventFileNavigation);
    return()=>{mounted.current=false;recognition.current?.stop();window.removeEventListener("drop",preventFileNavigation);window.removeEventListener("dragover",preventFileNavigation);};
  },[defaultService,projectSource?.id,savedPreview,apply,operationFetch]);
  useEffect(()=>{if(readOnly)return;if(projectSource&&current.current&&!current.current.sourceDetached){const next=mergeProjectSource(current.current,projectSource);if(next!==current.current){resume(next);setConfirmed(false);}}},[JSON.stringify(projectSource),readOnly]);
  useEffect(()=>{
    if(readOnly||!draft)return;
    const engaged=Boolean(draft.text||files.length||Object.keys(draft.answers).length);
    if(engaged&&!started.current){started.current=true;trackScopeEvent('started',draft.answers.service);}
    if(engaged)reportProgress(draft,result?'completed':'active');
  },[draft?.step,JSON.stringify(draft?.answers),Boolean(draft?.text),files.length,Boolean(result),readOnly]);
  useEffect(()=>{
    if(!frameActive)return;
    const html=document.documentElement;const body=document.body;
    const previous={html:html.style.overflow,body:body.style.overflow,scrollY:window.scrollY};
    html.style.overflow='hidden';body.style.overflow='hidden';body.dataset.p5EstimatorActive='true';
    const measure=()=>{
      let top=0;
      for(const el of Array.from(document.querySelectorAll<HTMLElement>('header, nav, [data-site-header], .site-header'))){
        if(rootRef.current&&(el===rootRef.current||rootRef.current.contains(el)))continue;
        const style=getComputedStyle(el);if(style.position!=='fixed'&&style.position!=='sticky')continue;
        if(style.display==='none'||style.visibility==='hidden')continue;
        const rect=el.getBoundingClientRect();
        if(rect.top>1||rect.height<=0||rect.height>220||rect.width<window.innerWidth*.6)continue;
        top=Math.max(top,rect.bottom);
      }
      setTopInset(Math.round(top));
      // A site footer line pinned to the foot of the screen (marked data-registration-footer) keeps its room under the dock.
      let bottom=0;
      const registration=document.querySelector<HTMLElement>('[data-registration-footer]');
      if(registration){
        const rect=registration.getBoundingClientRect();
        if(rect.height>0&&rect.bottom>=window.innerHeight-1)bottom=Math.max(bottom,Math.round(window.innerHeight-rect.top));
      }
      const vv=window.visualViewport;
      if(vv){const gap=window.innerHeight-(vv.height+vv.offsetTop);if(gap>40)bottom=Math.max(bottom,Math.round(gap));}
      setBottomInset(bottom);
    };
    // Marketing pages use smooth scrolling. Measure only after an immediate
    // reset, or a sticky site header can still be above the viewport and the
    // estimator's Back/Exit controls end up underneath it.
    window.scrollTo({top:0,left:0,behavior:'instant'});measure();
    const later=window.setTimeout(measure,250);
    window.addEventListener('resize',measure);window.addEventListener('scroll',measure,{passive:true});window.visualViewport?.addEventListener('resize',measure);window.visualViewport?.addEventListener('scroll',measure);
    return()=>{window.clearTimeout(later);window.removeEventListener('resize',measure);window.removeEventListener('scroll',measure);window.visualViewport?.removeEventListener('resize',measure);window.visualViewport?.removeEventListener('scroll',measure);html.style.overflow=previous.html;body.style.overflow=previous.body;delete body.dataset.p5EstimatorActive;if(layout==='embedded')rootRef.current?.scrollIntoView({block:'start'});};
  },[frameActive]);
  // When the on-screen keyboard changes the inset, keep the focused field in view.
  useEffect(()=>{
    if(!frameActive||bottomInset<=0)return;
    const focused=document.activeElement as HTMLElement|null;
    if(!focused||!rootRef.current?.contains(focused))return;
    const frame=requestAnimationFrame(()=>scrollThread(focused,'center'));
    return()=>cancelAnimationFrame(frame);
  },[bottomInset,frameActive]);
  const checkOperation=()=>{const budget=operationBudget.current;if(budget){if(budget.controller.signal.aborted)throw new ProcessingDeadlineError();remainingBudget(budget.deadline);}};
  const serialized=<T,>(operation:()=>Promise<T>):Promise<T>=>{const task=queue.current.catch(()=>undefined).then(operation);queue.current=task;return task;};
  async function adoptServerDraft(){
    if(readOnly)throw new Error('This saved QA view is read-only.');
    const d=current.current;if(!d)return false;
    try{
      const response=await operationFetch('/api/p5-estimator/draft',{headers:draftHeaders(d),cache:'no-store'});
      if(!response.ok)return false;
      const data=await readJson(response);const server=data?.draft;
      const local=current.current;
      if(!server||!Number.isInteger(server.revision)||!local||local.id!==d.id||server.revision===local.revision)return false;
      apply({...local,revision:server.revision,uploads:server.uploads||local.uploads,extraction:local.extraction||server.extraction||null,answers:{...(server.answers||{}),...local.answers},wizard:local.wizard||server.wizard,pricedFields:local.pricedFields||data.pricedFields||[]});
      return true;
    }catch{return false;}
  }
  async function save(reviewed=false,clarification?:{id:string;answer:string}){
    if(readOnly)throw new Error('This saved QA view is read-only.');
    const initiated=operationBudget.current;
    const d=current.current;if(!d)throw new Error('Your project is still loading.');
    const remembered=remember(d);
    const requestSource=sourceSnapshot(d);
    const put=(revision:number)=>operationFetch('/api/p5-estimator/draft',{method:'PUT',headers:{...draftHeaders(d),'Content-Type':'application/json'},body:JSON.stringify({text:d.text,answers:d.answers,contact:d.contact,revision,wizard:d.wizard,intake:{...(remembered.intake||emptyIntakeDetails()),attribution:remembered.intake?.attribution||captureAttribution(),transcript:d.transcript||[],desiredOutcome:d.answers.desiredOutcome||'',workContext:d.answers.workContext||'',budget:d.answers.budget||''},reviewed,clarification,scopeFingerprint:scopeFingerprint(d.text)})});
    let response=await put(d.revision);
    let data=await readJson(response);
    if(response.status===409&&intakeMode)throw new Error(data.error||'The saved project could not be updated. Your local edits are retained. Reload and review the saved project before sending.');
    if(response.status===409&&!clarification&&await adoptServerDraft()){const refreshed=current.current;if(refreshed&&refreshed.id===d.id){response=await put(refreshed.revision);data=await readJson(response);}}
    if(!response.ok)throw new Error(data.error||'Your project could not be saved. Please retry.');checkOperation();const saved=requireDraftReceipt(data);
    if(initiated&&initiated!==operationBudget.current)throw new ProcessingDeadlineError();
    if(current.current?.id!==d.id)return saved;
    if(!sourceSnapshotsEqual(requestSource,sourceSnapshot(current.current))){apply({...current.current,revision:saved.revision});return saved;}
    const unchanged=current.current.updatedAt===d.updatedAt;
    apply({...current.current,revision:saved.revision,extraction:saved.extraction,analyzedUploads:saved.analyzedUploads,uploads:saved.uploads,intake:{...(unchanged?saved.intake||current.current.intake:{...saved.intake,...current.current.intake}),questionMemory:mergeQuestionMemory(saved.intake?.questionMemory,current.current.intake?.questionMemory)},pricedFields:data.pricedFields||[],...(unchanged?{answers:saved.answers,wizard:saved.wizard,conflicts:[...(data.conflicts||[]),...(current.current.conflicts||[]).filter(c=>!data.conflicts?.some((v:any)=>v.field===c.field))],dirty:false,reviewedRevision:reviewed?saved.revision:undefined}:{})});
    return saved;
  }
  useEffect(()=>{
    if(readOnly||restoringDraft||draftConflict||!draft||transferView||draft.intakeTransfer||(!intakeMode&&!draft.contact.email)||busy||result||intakeReceipt||!draft.dirty||paused||!draftHasUserContent(draft))return;
    const timer=setTimeout(()=>{if(!busyRef.current)void serialized(()=>save()).then(()=>setStatus('Project saved.')).catch(()=>setStatus('Saved on this device. We will retry saving when connected.'));},1800);
    return()=>clearTimeout(timer);
  },[draft?.text,JSON.stringify(draft?.answers),JSON.stringify(draft?.contact),draft?.updatedAt,busy,Boolean(result),Boolean(intakeReceipt),Boolean(draft?.dirty),Boolean(paused),Boolean(transferView),readOnly,restoringDraft,Boolean(draftConflict)]);
  const preflightField=useRef<ScopeField|null>(null);
  async function run(label:string,operation:()=>Promise<void>,kind:Paused['kind']|null=null){
    if(readOnly||busyRef.current)return;busyRef.current=true;setBusy(label);setRunKind(kind);setProcessing(null);lastProcessing.current=null;setError('');setPaused(null);recognition.current?.stop();
    const budget={deadline:Date.now()+(kind?CLIENT_BACKGROUND_BUDGET_MS:CLIENT_BUDGET_MS),controller:new AbortController()};operationBudget.current=budget;
    try{await withinDeadline(()=>serialized(async()=>{checkOperation();await withinDeadline(operation,budget.deadline);checkOperation();}),budget.deadline);}
    catch(e){
      const userPaused=budget.controller.signal.aborted&&Date.now()<budget.deadline;
      if(userPaused)setStatus('Your progress is saved. Continue whenever you are ready.');
      else if(isProcessingDeadline(e)&&kind)setPaused({kind,processing:lastProcessing.current});
      else{
        const message=e instanceof Error?e.message:'';
        if(message==='p5-preflight'&&preflightField.current){const needed=preflightField.current;preflightField.current=null;jumpToField(needed);setStatus('One more detail is needed before I can prepare your estimate.');}
        else
        if(/review and confirm the extracted scope/i.test(message)){const d=current.current;if(d){apply({...d,step:2});setActive(null);}setError('Your project changed since it was confirmed. Check the summary below, confirm your details, then tap Get my estimate again.');}
        else setError(isProcessingDeadline(e)?'This is taking longer than expected. Your completed work is saved; continue to pick up where it stopped.':e instanceof TypeError?'The connection was interrupted. Your saved details are intact. Keep this tab open and retry.':message||'This step could not finish. Your work is still here.',kind==='pricing');
      }
    }
    finally{budget.controller.abort();if(operationBudget.current===budget)operationBudget.current=null;busyRef.current=false;setBusy('');setRunKind(null);setUploadPercent(null);setProcessing(null);}
  }
  useEffect(()=>{
    if(readOnly||!paused||busy||intakeMode&&paused.kind==='pricing')return;
    let cancelled=false;const kind=paused.kind;let inFlight=false;
    const tick=async()=>{const d=current.current;if(!d||cancelled||inFlight||busyRef.current)return;inFlight=true;try{await check(d);}finally{inFlight=false;}};
    const check=async(d:NonNullable<typeof current.current>)=>{
      try{
        if(kind==='pricing'){
          if(d.dirty){setPaused(null);apply({...d,step:2});setActive(null);setError('Your project changed while it was being priced. Check the summary, confirm your details, then tap Get my estimate again.');return;}
          const response=await fetch('/api/p5-estimator/submit',{method:'POST',headers:{...draftHeaders(d),'Content-Type':'application/json'},body:JSON.stringify({revision:d.revision,background:true,retry:false})});
          const data=await readJson(response);if(cancelled||busyRef.current)return;
          if(response.status===202&&data.pending){if(data.processing)setPaused(p=>p&&p.kind===kind?{...p,processing:data.processing}:p);return;}
          setPaused(null);
          if(!response.ok){if(data.pricingReviewRequired){setMissingFields(parseMissing(data.missingFields));setVerificationItems(parseItems(data.verificationItems));}setError(data.error||'Your estimate could not be completed. Your saved work is intact; please retry.',true);return;}
          if(data.result){setResult(data.result);setEstimateDoc(data.document||null);setDelivery(data.delivery||[]);if(data.result?.range)trackScopeEvent('estimateGenerated',d.answers.service);setStatus('');}
        }else{
          const form=new FormData();form.set('text',d.text);form.set('scopeFingerprint',scopeFingerprint(d.text));form.set('revision',String(d.revision));form.set('resumable','true');form.set('background','true');form.set('retry','false');
          const response=await fetch('/api/p5-estimator/scope',{method:'POST',headers:draftHeaders(d),body:form});
          const data=await readJson(response);if(cancelled||busyRef.current)return;
          if(data.pending){if(Number.isInteger(data.draftRevision)&&data.draftRevision!==d.revision)apply({...d,revision:data.draftRevision});if(data.processing)setPaused(p=>p&&p.kind===kind?{...p,processing:data.processing}:p);return;}
          if(response.status===409){await adoptServerDraft();return;}
          setPaused(null);
          if(!response.ok){setError(data.error||'Your files could not be processed. They are still here. Please retry.');return;}
          resuming.current=true;void begin();
        }
      }catch{}
    };
    const timer=setInterval(()=>{void tick();},4000);void tick();
    return()=>{cancelled=true;clearInterval(timer);};
  },[paused?.kind,busy,readOnly,apply]);
  const parseMissing=(value:unknown):MissingField[]=>Array.isArray(value)?value.filter((f:any)=>f&&typeof f.field==='string'&&Object.hasOwn(SCOPE_FIELDS,f.field)).map((f:any)=>({field:f.field as ScopeField,label:String(f.label||SCOPE_FIELDS[f.field as ScopeField].label)})):[];
  const parseItems=(value:unknown):string[]=>Array.isArray(value)?value.filter((item):item is string=>typeof item==='string'&&item.trim().length>0).slice(0,8):[];
  const track=(detail:ProcessingStatus|null|undefined)=>{if(detail){lastProcessing.current=detail;setProcessing(detail);}};
  async function ensureSourcePhoto(){
    const url=projectSource&&!current.current?.sourceDetached?projectSource.imageUrl:undefined;if(!url||current.current?.sourceImageUrl===url)return;
    const parsed=new URL(url,window.location.origin);
    if(parsed.origin!==window.location.origin&&!url.startsWith('data:image/')&&!url.startsWith('blob:'))throw new Error('The design photo cannot be imported from this address. Please add it using Add files.');
    const response=await operationFetch(url,{signal:AbortSignal.timeout(30000)});if(!response.ok)throw new Error('Your design photo could not be read. Please retry or add the photo using Add files.');
    const blob=await response.blob();const ext:Record<string,string>={'image/jpeg':'jpg','image/png':'png','image/webp':'webp','image/gif':'gif','image/heic':'heic','image/heif':'heif'};
    if(!ext[blob.type]||blob.size>SCOPE_FILE_LIMIT)throw new Error('Use Add files to provide a supported design photo up to 250 MiB.');
    const digest=(await fileDigest(blob,operationBudget.current?.controller.signal)).slice(0,16);
    const name=`design-photo-${digest}.${ext[blob.type]}`;
    if(!filesRef.current.some(f=>f.name===name)&&!current.current?.uploads?.some(f=>f.name===name)){
      await addFiles([new File([blob],name,{type:blob.type,lastModified:0})]);
      if(!filesRef.current.some(f=>f.name===name))throw new Error('The design photo was not added. Check the file limits and retry.');
    }
  }
  async function saveMaterials(){
    requireRecoveredFiles();await ensureSourcePhoto();
    const message=pendingUserMessage.current;pendingUserMessage.current=null;
    if(message&&(message.text.trim()||message.files.length))log(newEntry('user',message.text,{files:message.files,kind:'scope',caption:message.caption}));
    setBusy('Saving your project...');if(current.current?.dirty||!current.current?.revision)await save();const d=current.current!;const pending=[...filesRef.current];
    const expectedSource=sourceSnapshot(d);
    const requireCurrentSource=()=>{if(!mounted.current||current.current?.id!==d.id||!sourceSnapshotsEqual(expectedSource,sourceSnapshot(current.current)))throw new Error('Your project changed while it was being read. Your files are retained. Refresh before continuing so newer details are not overwritten.');};
    if(pending.length){
      setBusy('Uploading your files...');setUploadPercent(0);
      const large=pending.some(f=>f.size>10*1024*1024)||pending.reduce((n,f)=>n+f.size,0)>22*1024*1024;
      let uploaded:unknown;
      if(large)uploaded=await transferLargeFiles(pending,draftHeaders(d),setUploadPercent,operationFetch,operationBudget.current?.controller.signal);
      else{const upload=new FormData();upload.set('analyze','false');for(const f of pending)upload.append('files',new Blob([await f.arrayBuffer()],{type:f.type}),f.name);uploaded=await transferProjectFiles(upload,draftHeaders(d),setUploadPercent,operationBudget.current?.controller.signal,operationBudget.current?.deadline);}
      checkOperation();const receipt=requireDraftReceipt(uploaded);
      if(!sourceSnapshotsEqual(sourceSnapshot(d),sourceSnapshot(receipt as BrowserDraft)))throw new Error('Your project changed while files were uploading. Your files are retained. Refresh before continuing so newer details are not overwritten.');
      requireCurrentSource();
      for(const f of pending){const digest=await fileDigest(f,operationBudget.current?.controller.signal);if(!receipt.uploads.some(stored=>stored.sha256===digest&&stored.size===f.size))throw new Error(`${f.name}: upload was not confirmed. Please retry.`);}
      apply({...current.current!,uploads:receipt.uploads,revision:receipt.revision,pendingFiles:[]});filesRef.current=[];setFiles([]);await clearCachedFiles(d.id).catch(()=>undefined);setUploadPercent(null);setStatus('Files uploaded and saved.');
    }
    return {d,pending,requireCurrentSource};
  }
  async function analyze(){
    const initiated=operationBudget.current;
    const checkAnalysis=()=>{if(initiated&&initiated!==operationBudget.current)throw new ProcessingDeadlineError();checkOperation();};
    const {d,pending,requireCurrentSource}=await saveMaterials();
    setBusy(analysisMessage(Boolean(current.current!.uploads?.length)));const form=new FormData();form.set('text',d.text);form.set('scopeFingerprint',scopeFingerprint(d.text));form.set('revision',String(current.current!.revision));form.set('resumable','true');form.set('background','true');form.set('retry',resuming.current?'false':'true');resuming.current=false;
    let data:any;let conflicts=0;
    do{
      requireCurrentSource();
      const response=await operationFetch('/api/p5-estimator/scope',{method:'POST',headers:draftHeaders(d),body:form,signal:AbortSignal.timeout(200000)});data=await readJson(response);form.set('retry','false');
      if(response.status===409&&conflicts<3&&await adoptServerDraft()){conflicts++;form.set('revision',String(current.current!.revision));data={pending:true};continue;}
      if(!response.ok){
        const message=String(data.error||analysisMessage(Boolean(current.current!.uploads?.length),'error'));
        // A read that stopped short keeps its finished pages; the visitor resumes it with the retry control
        // instead of meeting a dead-end error that only says "use Retry" (live 23-page plan set, 2026-09-25).
        if(/\bUse Retry to resume\b|\bResume the check to continue\b/i.test(message)){apply({...current.current!,step:0,analysisWarning:message});setWarning(message);setStatus('');filesRef.current=[];setFiles([]);trackScopeEvent('analysisFailed',current.current!.answers.service);return;}
        throw new Error(message);
      }
      requireCurrentSource();
      if(data.pending){if(Number.isInteger(data.draftRevision)){apply({...current.current!,revision:data.draftRevision});form.set('revision',String(data.draftRevision));}setBusy(data.progress||'Reading your project...');track(data.processing);await new Promise(r=>setTimeout(r,1000));}
    }while(data.pending);
    checkOperation();const saved=requireDraftReceipt(data);requireCurrentSource();checkAnalysis();
    const next={...current.current!,...saved,key:d.key,step:1,updatedAt:Date.now(),dirty:false,conflicts:data.conflicts||[],pricedFields:data.pricedFields||[],analysisWarning:data.warning||"",sourceImageUrl:current.current?.sourceDetached?undefined:projectSource?.imageUrl,analyzedText:d.text,analyzedAnswers:textAnswers(saved.answers),transcript:current.current!.transcript} as BrowserDraft;
    apply(next);setWarning(data.warning||'');if(pending.length)trackScopeEvent(d.uploads?.length?'additionalDocuments':'documentUploaded',saved.answers.service);trackScopeEvent(data.warning?'analysisFailed':'analysisCompleted',saved.answers.service);filesRef.current=[];setFiles([]);
    if(next.uploads?.length)try{await clearCachedFiles(d.id);}catch{setStatus('Files are uploaded. Local file cleanup will retry later.');}
    const remaining=questions(next);const captured=Object.keys(next.answers).filter(k=>k!=='estimatingInstructions'&&next.answers[k as ScopeField]?.trim()).length;const read=next.uploads?.length||0;
    const ack=intakeMode?[`Your project description and ${read?`${read} saved ${read===1?'file':'files'}`:'project details'} are ready for review.`,data.warning?'Some material could not be fully read. Your saved files remain available to the team.':remaining.length?'A few relevant details will help the team understand the scope. You can leave unknown details open.':'Review the summary and add your contact details.'].join(' '):[`Thanks. I read ${read?`${read} ${read===1?'file':'files'} and `:''}your description and saved ${captured} project ${captured===1?'detail':'details'}.`,data.warning?(read?'Some files still need review; see the note below.':'I could not finish reading your description; your text is saved. See the note below.'):remaining.length?`I have ${remaining.length===1?'one quick question':`${remaining.length} quick questions`} before your estimate.`:'That is everything I need. Review your project below, then add where to send your estimate.'].join(' ');
    log(newEntry('assistant',ack,{kind:'ack'}));setStatus('');showQuestions(current.current!);
  }
  const needsAnalysis=()=>{const d=current.current;return Boolean(d&&(d.analysisWarning||!d.sourceDetached&&projectSource?.imageUrl&&d.sourceImageUrl!==projectSource.imageUrl||filesRef.current.length||d.text.trim()&&d.text!==d.analyzedText||textAnswers(d.answers)!=='[]'&&textAnswers(d.answers)!==d.analyzedAnswers));};
  useEffect(()=>{
    if(readOnly||!result||!delivery.length||!delivery.some(d=>d.status==='pending'||d.status==='retry'||d.status==='sending')||deliveryChecks.current>=10)return;
    const d=current.current;if(!d)return;let cancelled=false;
    const timer=setTimeout(async()=>{deliveryChecks.current+=1;try{const response=await fetch('/api/p5-estimator/submit',{method:'POST',headers:{...draftHeaders(d),'Content-Type':'application/json'},body:JSON.stringify({revision:d.revision})});const value=await readJson(response);if(!cancelled&&mounted.current&&Array.isArray(value.delivery)&&value.delivery.length)setDelivery(value.delivery);}catch{}},6000);
    return()=>{cancelled=true;clearTimeout(timer);};
  },[result,delivery,readOnly]);
  useEffect(()=>{const el=composerRef.current;if(!el)return;el.style.height='auto';el.style.height=Math.min(el.scrollHeight,220)+'px';},[draft?.text,draft?.answers.estimatingInstructions,draft?.step,reply,editText,addingDetails]);
  /** Files chosen before a reload that this device could not give back. */
  function requireRecoveredFiles(){
    const missing=missingPendingFiles(current.current||{},filesRef.current);
    if(missing.length)throw new Error(`Select the original files again before continuing: ${missing.map(f=>f.name).join(', ')}. Your answers and server upload progress are retained; matching uploaded segments will resume.`);
  }
  const begin=()=>run('Reading your project...',async()=>{
    requireRecoveredFiles();
    if(!current.current?.text.trim()&&!filesRef.current.length&&!current.current?.uploads?.length&&!Object.values(current.current?.answers||{}).some(v=>v?.trim())){pendingUserMessage.current=null;setError('Describe your project or add a file to continue.');return;}
    if(needsAnalysis()||(current.current?.uploads?.length&&!current.current.extraction))await analyze();else{pendingUserMessage.current=null;await save();showQuestions(current.current!);}
  },'analysis');
  async function addFiles(selected:FileList|File[]|null){
    if(readOnly||!selected||!current.current||busyRef.current||preparingFiles)return;
    const incoming=Array.from(selected);const next=[...filesRef.current];
    for(const f of incoming){if(!accept.split(',').includes('.'+f.name.split('.').pop()?.toLowerCase())){setError(`${f.name}: use a supported document or photo format.`);return;}if(!next.some(v=>v.name===f.name&&v.size===f.size&&v.lastModified===f.lastModified))next.push(f);}
    const uploaded=current.current.uploads||[];
    if(next.length+uploaded.length>SCOPE_FILE_COUNT||next.some(f=>!f.size||f.size>SCOPE_FILE_LIMIT)||next.reduce((n,f)=>n+f.size,0)+uploaded.reduce((n,f)=>n+f.size,0)>SCOPE_BATCH_LIMIT){setError(SCOPE_UPLOAD_HELP);return;}
    let copied:File[];setPreparingFiles(true);
    try{copied=[];for(const file of next)copied.push(filesRef.current.includes(file)||file.size>10*1024*1024?file:await snapshotProjectFile(file));}catch(error){setPreparingFiles(false);setError(error instanceof Error?error.message:'The selected file could not be read. Please select it again.');return;}
    filesRef.current=copied;setFiles(copied);setError('');setConfirmed(false);
    apply({...current.current,pendingFiles:[...(current.current.pendingFiles||[]).filter(expected=>!copied.some(file=>file.name===expected.name&&file.size===expected.size)),...copied.map(({name,size})=>({name,size}))]});
    // cacheFiles owns the device budget: selections above it stay in this tab and
    // pendingFiles names them, so a reload asks for the originals instead of losing them.
    try{await withTimeout(cacheFiles(current.current.id,copied),60000,'Device storage did not respond.');requireRecoveredFiles();setStatus('Files saved on this device. Send your message to upload and read them with your project details.');}catch(error){const message=error instanceof Error?error.message:'';if(missingPendingFiles(current.current,copied).length)setError(message);setStatus(copied.reduce((n,f)=>n+f.size,0)>DEVICE_CACHE_LIMIT?'Files are ready in this tab. Large files stay in this tab until upload; keep it open, or after a reload reselect the original files to resume saved server segments.':`Files remain in this tab. Device storage may be full or unavailable. Keep this tab open until upload completes; after a reload, reselect the original files to resume saved server segments. ${message}`);}finally{setPreparingFiles(false);}
  }
  function speak(){
    if(readOnly)return;
    if(listening){recognition.current?.stop();return;}
    const Constructor=(window as any).SpeechRecognition||(window as any).webkitSpeechRecognition;if(!Constructor)return;
    const r:Recognition=new Constructor();recognition.current=r;r.continuous=true;r.interimResults=false;r.lang='en-US';
    r.onresult=(event:any)=>{let text='';for(let i=event.resultIndex;i<event.results.length;i++)if(event.results[i].isFinal)text+=event.results[i][0].transcript+' ';if(text.trim()){const d=current.current;if(!d)return;if(composerMode==='project')changeProjectText(`${displayScopeText(d.text,d.answers.estimatingInstructions)} ${text}`.trim());else if(composerMode==='edit')setEditText(v=>`${v} ${text}`.trim());else setComposerValue(`${current.current?.pendingReply?.answer??reply} ${text}`.trim());}};
    r.onerror=()=>{setListening(false);setError("Microphone input is unavailable. You can type, upload, or use your keyboard's dictation button.");};r.onend=()=>setListening(false);
    try{setListening(true);setError('');r.start();}catch{setListening(false);setError('The microphone could not start. You can still type or add files.');}
  }
  const logExchange=(question:ScopeQuestion,answerText:string)=>{
    if(intakeMode&&current.current)apply({...remember(current.current,question,answerState(answerText),answerText),pendingReply:undefined});
    log(newEntry('assistant',question.reason,{kind:'question',label:question.label}),newEntry('user',answerText,{kind:'answer'}));
  };
  async function advance({skip=false,clarification}:{skip?:boolean;clarification?:string}={}){
    if(!current.current)return;
    if(intakeMode&&active){
      // Intake preserves free-form decisions for the team. No model call is
      // needed merely to acknowledge an answer, decline, or unknown detail.
      if(skip){const d=current.current;change({wizard:{...d.wizard,resolutions:d.wizard?.resolutions||{},skipped:[...new Set([...(d.wizard?.skipped||[]),active.field])]}});}
      if(active.instructionId&&!skip){const d=current.current;change({answers:{...d.answers,estimatingInstructions:[d.answers.estimatingInstructions,`Question: ${active.reason}\nAnswer: ${clarification??reply}`].filter(Boolean).join('\n\n')}});}
      await run('Saving your answer...',async()=>{await save();setReply('');apply({...current.current!,pendingReply:undefined});showQuestions(current.current!);});return;
    }
    if(active?.instructionId){const text=(clarification??reply).trim();if(!text){setError('Add an answer or select an option.');return;}const payload={id:active.instructionId,answer:text};await run('Saving your answer...',async()=>{await save(false,payload);const saved=current.current!;apply({...saved,analyzedAnswers:textAnswers(saved.answers),pendingReply:undefined});setReply('');showQuestions(current.current!);});return;}
    if(active?.conflict&&!current.current.wizard?.resolutions[active.field]){setError('Choose the detail to use, or enter a correction.');return;}
    if(active){const value=current.current.answers[active.field]||'';const issue=validateScopeAnswer(active.field,value);if(!skip&&(issue||!value.trim())){setError(issue||'Add this detail, or choose Not sure yet.');return;}if(skip){if(active.field==='service'||active.conflict)return;const d=current.current;change({wizard:{...d.wizard,resolutions:d.wizard?.resolutions||{},skipped:[...new Set([...(d.wizard?.skipped||[]),active.field])]}});}}
    await run('Saving your answer...',async()=>{await save();const saved=current.current!;apply({...saved,analyzedAnswers:textAnswers(saved.answers),pendingReply:undefined});setReply('');showQuestions(current.current!);});
  }
  const optionLabel=(value:string)=>active?.instructionId?customerChoiceLabel(value):readable(active!.field,value);
  const evidenceForChoice=(value:string)=>active?.choiceEvidence?.filter(item=>sameAnswer(active.field,item.value,value))||[];
  const choose=(value:string)=>{
    if(!active||busyRef.current||preparingFiles||readOnly)return;
    engage();setError('');
    const label=optionLabel(value),text=selectCustomerAnswer(label,reply,(active.values||[]).map(optionLabel));
    setReply(text);change({pendingReply:{id:customerQuestionKey(active)!,answer:text}});
    // A complete single choice uses the same validation and save path as Send.
    // Typed context and pending attachments still need explicit confirmation.
    if(text===label&&!filesRef.current.length&&!missingPendingFiles(current.current||{},filesRef.current).length){sentMessageRef.current=true;send(text);}
    else composerRef.current?.focus();
  };
  const skipQuestion=()=>{if(!active||busyRef.current)return;engage();logExchange(active,'Not sure yet');void advance({skip:true});};
  const jumpToField=(field:ScopeField)=>{const d=current.current;if(!d)return;engage();change({wizard:{...d.wizard,resolutions:d.wizard?.resolutions||{},skipped:(d.wizard?.skipped||[]).filter(k=>k!==field)}});setActive(questionForField(field,d.answers));setMissingFields([]);setVerificationItems([]);setError('');setAddingDetails(false);apply({...current.current!,step:1});};
  /** A failed transfer leaves the complete source project available to retry. */
  async function carryProject(fallback:string){
    if(readOnly)return;
    const d=current.current;if(!d)return;
    const requiredFiles=[...(d.uploads||[]),...(d.pendingFiles||[]),...filesRef.current].map(({name,size})=>({name,size}));
    try{
      const response=await fetch('/api/p5-estimator/handoff',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({action:'send',service:d.answers.service,text:d.text||'',answers:d.answers||{},requiredFiles:requiredFiles.filter((f,i,all)=>all.findIndex(v=>v.name===f.name&&v.size===f.size)===i)})});
      const sent=response.ok?await response.json() as {url?:string;carried?:boolean}:null;
      if(!sent?.carried||!sent.url||new URL(sent.url).origin!==new URL(fallback).origin)throw new Error('transfer-incomplete');
      window.location.assign(sent.url);
    }catch{setError('Your project could not be transferred completely. Your text and files remain here. Please retry.');}
  }
  /** Reopen this saved estimate as its next version with the customer's change request (estimateRevisions.ts). */
  async function reviseEstimate(){
    const d=current.current;if(!d)return;const change=reviseText.trim();
    if(!change){setError('Tell us what to change, for example "Remove painting" or "Use upgraded cabinets".');return;}
    await run('Opening your estimate for changes...',async()=>{
      const response=await operationFetch('/api/p5-estimator/revise',{method:'POST',headers:{...draftHeaders(d),'Content-Type':'application/json'},body:JSON.stringify({change})});
      const value=await readJson(response);if(!response.ok)throw new Error(value.error||'Your estimate could not be reopened. It is still saved; please retry.');
      setVersions(v=>[{revision:Number(value.previous),submittedAt:null,total:estimateDoc?.total?.amount||'',reference:estimateDoc?.reference||''},...v.filter(x=>x.revision!==Number(value.previous))]);
      setResult(null);setEstimateDoc(null);setDelivery([]);setReviseText('');setConfirmed(false);setMissingFields([]);setVerificationItems([]);
      const revised=(replacesEntireScope(change)?replaceAnalyzedScope:refreshAnalyzedScope)(d,String(value.text||d.text));
      apply({...revised,revision:Number(value.revision),step:0,dirty:false,reviewedRevision:undefined});
      setStatus(`Version ${value.revision} is open with your change. Add anything else or attach revised files, then continue. Your earlier estimate is saved.`);
    });
  }
  async function downloadVersionPdf(revision:number){
    const d=current.current;if(!d)return;
    await run('Preparing your PDF...',async()=>{const response=await operationFetch(`/api/p5-estimator/pdf?version=${revision}`,{headers:draftHeaders(d)});if(!response.ok)throw new Error('That version could not be downloaded. Please retry.');
      const url=URL.createObjectURL(await response.blob());const link=document.createElement('a');link.href=url;link.download=`${brand.id}-estimate-version-${revision}.pdf`;link.hidden=true;document.body.appendChild(link);try{link.click();}finally{link.remove();setTimeout(()=>URL.revokeObjectURL(url),60000);}});
  }
  async function downloadPdf(){
    if(savedPreview){
      if(busyRef.current)return;busyRef.current=true;setPdfState('preparing');setError('');
      try{
        const blob=await savedPreview.downloadPdf();
        if(!blob.size||!blob.type.toLowerCase().includes('application/pdf'))throw new Error('The saved PDF could not be verified. Reload this saved estimate and try again.');
        if(!mounted.current)return;
        const url=URL.createObjectURL(blob),link=document.createElement('a');link.href=url;link.download=`${brand.id}-estimate.pdf`;link.hidden=true;document.body.appendChild(link);
        try{link.click();setPdfState('downloaded');}finally{link.remove();setTimeout(()=>URL.revokeObjectURL(url),60000);}
      }catch(error){if(mounted.current){setPdfState('failed');setError(error instanceof Error?error.message:'The saved PDF could not be downloaded.');}}
      finally{busyRef.current=false;}
      return;
    }
    let saved=false;setPdfState('preparing');await run('Preparing your PDF...',async()=>{const response=await operationFetch('/api/p5-estimator/pdf',{headers:draftHeaders(current.current!)});if(!response.ok)throw new Error('The PDF could not be downloaded. Your submission is saved; please retry.');const blob=await response.blob();if(!blob.size||!blob.type.toLowerCase().includes('application/pdf'))throw new Error('The PDF is not ready. Your estimate is saved; please retry.');const url=URL.createObjectURL(blob);const link=document.createElement('a');link.href=url;link.download=`${brand.id}-estimate.pdf`;link.hidden=true;document.body.appendChild(link);try{link.click();saved=true;}finally{link.remove();setTimeout(()=>URL.revokeObjectURL(url),60000);}});setPdfState(saved?'downloaded':'failed');}
  const focusCorrection=(element:HTMLElement|null)=>{
    if(!element)return;
    // The invalid field already exists. Focus it before returning from submit:
    // deferred focus can steal the next field's input event and mix contact values.
    element.focus({preventScroll:true});
    requestAnimationFrame(()=>{if(document.activeElement===element)scrollThread(element,'center');});
  };
  const updateIntake=(patch:Partial<NonNullable<BrowserDraft['intake']>>)=>{const d=current.current;if(!d)return;const site=intakeSite(brandId)||'p5';change({intake:{...emptyIntakeDetails(),projectId:`${site}:${d.id}`,originSite:site,currentSite:site,version:d.revision,contact:{...d.contact,preferredContact:'either'},...d.intake,...patch}});};
  async function transferRequest(action:string,body:unknown,credentialDraft:Pick<BrowserDraft,'id'|'key'>){
    const response=await operationFetch(`/api/p5-estimator/intake-transfer/${action}`,{method:'POST',headers:{...draftHeaders(credentialDraft as BrowserDraft),'Content-Type':'application/json'},body:JSON.stringify(body)});
    const value=await readJson(response);if(!response.ok)throw new Error(value.error||'The transfer could not be completed. Its saved work is retained.');return value;
  }
  async function prepareTransferProof():Promise<BrowserTransferProof>{
    const d=current.current,seed=d?.intakeTransfer?.seed;if(!d||!seed)throw new Error('Resume from the browser where this project transfer began. The original is retained.');
    const value=await transferRequest('prepare',seed,d),proof=browserTransferProof({binding:value.binding,destinationKey:seed.destinationKey,grant:seed.grant});
    if(proof.binding.sourceDraftId!==d.id||proof.binding.sourceRevision!==seed.revision||proof.binding.transferId!==seed.transferId||proof.binding.destinationDraftId!==seed.destinationDraftId)throw new Error('The transfer identity could not be confirmed. Keep this page open and retry.');
    const next={...d,intakeTransfer:{seed,proof}};persistOutgoingTransfer(next,intakeSite(brandId)||'p5');if(!persistBrowserDraft(next))throw new Error('Keep this page open. Transfer recovery could not be saved on this device; your original project is retained.');
    apply(next);setTransferView({role:'source',state:value.state,proof,binding:proof.binding});return proof;
  }
  async function startIntakeTransfer(){
    await run('Saving your project for transfer...',async()=>{
      await saveMaterials();const d=current.current!;
      if(!intakeScopeReviewed(d))throw new Error('Your saved files or scope changed. Check the current whole project type, supporting work and exclusions before continuing.');
      const next={...d,intakeTransfer:{seed:newTransferSeed(d)}};
      // The retry identity and both credentials must survive a lost prepare response.
      persistOutgoingTransfer(next,intakeSite(brandId)||'p5');
      if(!persistBrowserDraft(next))throw new Error('This browser cannot save transfer recovery. Keep your project here and retry when device storage is available.');
      apply(next);setTransferView({role:'source',state:'recovering'});
      openTransferredProject(await prepareTransferProof());
    });
  }
  async function resumeIntakeTransfer(){
    const view=transferView;if(!view)return;
    await run(view.role==='destination'?'Copying your saved project and files...':'Resuming your project transfer...',async()=>{
      if(view.role==='source'){
        const d=current.current!;const response=await operationFetch('/api/p5-estimator/intake-transfer/status',{headers:draftHeaders(d),cache:'no-store'});const value=await readJson(response);
        if(!response.ok)throw new Error(value.error||'The source transfer status could not be checked.');
        const source=value.transfer;if(source?.state==='cancelled'){setTransferView({...view,state:'cancelled'});throw new Error('This transfer was cancelled. Keep the project here before starting a new transfer.');}
        const exact=source?.binding?outgoingTransfer(d,intakeSite(brandId)||'p5',source.binding.transferId):d.intakeTransfer;
        if(exact)apply({...d,intakeTransfer:exact});
        const proof=exact?.proof||await prepareTransferProof();
        if(source?.state!=='acknowledged')await transferRequest('renew',{binding:proof.binding},current.current!);
        openTransferredProject(proof);return;
      }
      const proof=view.proof;if(!proof)throw new Error('Resume from the original project to recover this transfer.');
      for(let count=0;count<=SCOPE_FILE_COUNT;count++){
        checkOperation();const value=await transferRequest('next',proof,{id:proof.binding.destinationDraftId,key:proof.destinationKey});
        if(value.state==='ready'){
          const prior=current.current!,next=acceptTransferredDraft(value,proof,prior);persistTransferredDraft(next,prior);
          clearIncomingTransfer(proof);
          // Re-enter authenticated restoration, including any already accepted intake
          // receipt or historical estimate. A replay must not display a new submission.
          window.location.reload();return;
        }
        if(value.state!=='importing')throw new Error('The transfer progress could not be confirmed. Retry to resume the saved files.');
        setBusy(`Copying saved files: ${Number(value.copiedFiles)||0} of ${Number(value.totalFiles)||0} complete.`);
      }
      throw new Error('Your copied files are retained. Continue to finish verifying the project transfer.');
    });
  }
  async function cancelIntakeTransfer(){
    const view=transferView,d=current.current;if(!view||view.role!=='source'||!d)return;
    await run('Checking whether copying has begun...',async()=>{
      const seed=d.intakeTransfer?.seed,binding=view.binding;
      const transferId=binding?.transferId||seed?.transferId;
      if(!transferId)throw new Error('The transfer identity is unavailable. Keep this page open and reload its saved status.');
      const result=binding?await transferRequest('cancel',{binding},d):await transferRequest('abandon',{transferId,revision:seed!.revision},d);
      if(result.cancelled!==true)throw new Error('Cancellation could not be confirmed. The saved recovery is retained.');
      clearOutgoingTransfer(d.id,transferId);window.location.reload();
    });
  }
  const manualIntakeReview=()=>run('Saving your project for review...',async()=>{
    engage();
    setContactReached(false);
    if(!current.current?.text.trim()&&!filesRef.current.length&&!current.current?.uploads?.length&&!Object.values(current.current?.answers||{}).some(v=>v?.trim()))throw new Error('Describe your project or add a file to continue.');
    apply({...remember(current.current!,{field:'otherDetails',label:'Project review',reason:'Review with the details I have',semanticId:'intake-review'},'answered','Continue with saved materials'),pendingReply:undefined});
    await saveMaterials();setActive(null);apply({...current.current!,step:2});setConfirmed(false);setError('');setStatus('Your saved details are ready to review. Unknown details can stay open.');
  });
  async function watchIntakeReceipt(saved:BrowserDraft,receipt:IntakeReceipt){
    const token=++intakePoll.current;const started=Date.now();let latest=receipt;
    while(Date.now()-started<INTAKE_STATUS_POLL_MS*15&&intakePoll.current===token&&!intakeDeliverySettled(latest.delivery)){
      await new Promise(resolve=>setTimeout(resolve,2000));
      if(intakePoll.current!==token||current.current?.id!==saved.id)return;
      try{
        const response=await fetch('/api/p5-estimator/intake',{headers:draftHeaders(saved),cache:'no-store'});
        if(!response.ok)continue;
        const value=await readJson(response);
        if(!value.receipt)continue;
        const next=requireIntakeReceipt(value.receipt);
        if(next.revision!==saved.revision)return;
        latest=next;if(intakePoll.current===token)setIntakeReceipt(next);
      }catch{/* The last receipt stays on screen. The next poll tries again. */}
    }
  }
  async function submitIntake(){
    if(intakeReceipt||current.current?.savedIntake){if(current.current?.savedIntake)setIntakeReceipt(current.current.savedIntake);return;}
    if(!contactReached){continueToContact();return;}
    const d=current.current;if(!d)return;
    try{intakeContact({...d.contact,preferredContact:d.intake?.contact.preferredContact||'either'});}catch(error){setValidationTarget('contact');setError(error instanceof Error?error.message:'Check your contact details.');const fields=error instanceof IntakeContactError?error.fields:['name' as const];setContactErrorFields(fields);focusCorrection({name:contactNameRef,email:contactEmailRef,phone:contactPhoneRef,preferredContact:contactPreferenceRef}[fields[0]].current);return;}
    // Sending the visible review is the explicit confirmation. Keep the exact
    // scope fingerprint and server revision checks, without duplicate checkboxes.
    // An unchanged retry must retain its revision so the immutable receipt and
    // delivery job are reused if the first submission reply was lost.
    const reviewedFingerprint=intakeReviewFingerprint(d);
    if(d.intake?.reviewedScopeFingerprint!==reviewedFingerprint)updateIntake({reviewedScopeFingerprint:reviewedFingerprint});
    const routing=routeIntake(intakeSite(brandId)||'p5',d.answers.service||'',d.intake?.supportingServices,intakeRoutingContext(d));
    if(routing.handoff){await startIntakeTransfer();return;}
    await run('Saving your project request...',async()=>{
      await saveMaterials();const latest=current.current!;
      const response=await operationFetch('/api/p5-estimator/intake',{method:'POST',headers:{...draftHeaders(latest),'Content-Type':'application/json'},body:JSON.stringify({revision:latest.revision,confirmed:true})});
      const value=await readJson(response);if(!response.ok)throw new Error(value.error||'Your request was not confirmed. Your work is retained; please retry.');
      const receipt=requireIntakeReceipt(value);if(receipt.revision!==latest.revision)throw new Error('The saved request version could not be confirmed. Retry to check the same request.');
      const confirmed=applyIntakeReload({...latest,savedIntake:receipt},receipt);
      apply(confirmed);setIntakeReceipt(receipt);setStatus('');trackGoogleAdsLeadConversion({service:latest.answers.service},`intake:${receipt.projectId}`,{accepted:receipt.accepted===true});
      void watchIntakeReceipt(confirmed,receipt);
    });
  }
  async function submit(event:React.FormEvent){
    event.preventDefault();if(readOnly||busyRef.current)return;if(draft?.step!==2){await begin();return;}
    if(intakeMode){await submitIntake();return;}
    try{requireRecoveredFiles();}catch(error){setError(error instanceof Error?error.message:'Reselect your original files before continuing.');return;}
    if(current.current?.analysisWarning&&!filesRef.current.length&&(current.current.text||'')===(current.current.analyzedText||'')){setError('Some of your files could not be read, so they cannot be priced yet. Use Retry document reading, or remove the file to price the rest of your project.');return;}
    if(needsAnalysis()){await begin();return;}
    const d=current.current!;
    if(questions(d).length){showQuestions(d);return;}
    for(const [key,value]of Object.entries(d.answers)){const issue=validateScopeAnswer(key as ScopeField,value!);if(issue){setEditField(key as ScopeField);setError(`${SCOPE_FIELDS[key as ScopeField].label}: ${issue}`);requestAnimationFrame(()=>document.getElementById(`${id}-${key}`)?.focus());return;}}
    const invalidName=d.contact.name.trim().length<2;const invalidEmail=Boolean(d.contact.email.trim())&&!EMAIL.test(d.contact.email);
    if(invalidName||invalidEmail){setValidationTarget('contact');setError(invalidName&&invalidEmail?'Enter your name, and check the email address or leave it blank.':invalidName?'Enter your name to see your estimate.':'Check the email address, or leave it blank to see your estimate here.');focusCorrection(invalidName?contactNameRef.current:contactEmailRef.current);return;}
    if(!confirmed){setValidationTarget('confirmation');setError('Please confirm your project details before continuing.');focusCorrection(confirmationRef.current);return;}
    engage();
    await run('Preparing your estimate...',async()=>{
      trackScopeEvent('contactSubmitted',d.answers.service);const budget=operationBudget.current!;const saved=await save(true);
      const checkSubmission=()=>{if(operationBudget.current!==budget)throw new ProcessingDeadlineError();checkOperation();};
      let retry=!resuming.current;resuming.current=false;let data:any;
      try{data=await completeSubmission(()=>{checkSubmission();const shouldRetry=retry;retry=false;return operationFetch('/api/p5-estimator/submit',{method:'POST',headers:{...draftHeaders(current.current!),'Content-Type':'application/json'},body:JSON.stringify({revision:saved.revision,background:true,retry:shouldRetry})});},(message,detail)=>{checkSubmission();setBusy(message);track(detail);},undefined,budget.deadline);}
      catch(failure){const details=(failure as any)?.details;
        // A quantity needed before pricing can start opens its own question straight away.
        if(details?.preflight){const needed=parseMissing(details.missingFields);if(needed.length){preflightField.current=needed[0].field;throw new Error('p5-preflight');}}
        if(details?.pricingReviewRequired){setMissingFields(parseMissing(details.missingFields));setVerificationItems(parseItems(details.verificationItems));throw new Error(details.error||'A few more details are needed before pricing.');}throw failure;}
      checkSubmission();setResult(data.result);setEstimateDoc(data.document||null);setDelivery(data.delivery||[]);trackGoogleAdsLeadConversion({service:d.answers.service},`estimator:${d.id}`,{accepted:data.accepted===true});if(data.result?.range)trackScopeEvent('estimateGenerated',d.answers.service);if(data.delivery?.some((v:any)=>v.channel==='customer'&&v.status==='sent'))trackScopeEvent('estimateEmailed',d.answers.service);setStatus('');
    },'pricing');
  }
  const continuePaused=()=>{const kind=paused?.kind;setPaused(null);resuming.current=true;if(kind==='pricing'){const form=document.getElementById(`${id}-form`) as HTMLFormElement|null;if(form)form.requestSubmit();else void begin();}else void begin();};
  const changeProjectText=(text:string)=>{const d=current.current;if(!d)return;if(!scopeTextChanged(displayScopeText(d.text,d.answers.estimatingInstructions),text)){change({text,answers:{...d.answers,estimatingInstructions:''}});return;}change({...refreshAnalyzedScope(d,text),text,pendingReply:undefined});setReply('');setActive(null);setWarning('');setRecoveries(listBrowserDraftRecoveries(d.namespace));};
  const switchProject=async(recovery?:BrowserDraftRecovery,routeService='')=>{
    if(readOnly||busyRef.current||preparingFiles||!current.current)return;const d=current.current;
    if(!window.confirm(recovery?'Restore this saved project? Your current project will be kept in recovery.':'Start a new project with no previous answers or files? Your current project and files will be kept in recovery.'))return;
    engage();await run('Preserving your project...',async()=>{
      if(filesRef.current.length)await cacheFiles(d.id,filesRef.current);const archived=replaceBrowserDraft(d,'');let next=recovery?restoreBrowserDraft(recovery):archived.draft;if(!next)throw new Error('This saved project could not be restored. Your current project is unchanged.');if(!recovery&&routeService)next={...next,answers:{service:routeService}};
      // Legacy design recoveries predate namespaced storage. The recovery list
      // already identity-filters them; bind the restored copy to this route so
      // the next autosave cannot leak it back into the generic estimator key.
      next={...next,namespace:d.namespace};const pending=recovery?await loadCachedFiles(next.id):[];
      if(recovery&&next.revision>0){
        const response=await operationFetch('/api/p5-estimator/draft',{headers:draftHeaders(next),cache:'no-store'});if(!response.ok)throw new Error('The saved project could not be checked. Keep this page open and retry.');const saved=requireDraftReceipt(await readJson(response));if(saved.status==='submitted')throw new Error('This project was already submitted and cannot be edited. Its recovery is retained; start a new project instead.');
        if(scopeTextChanged(saved.text,next.text)){next={...refreshAnalyzedScope(next,next.text),revision:saved.revision,uploads:saved.uploads,dirty:true};}
        else{if(next.dirty){const serverSnapshot={...next,...saved,key:next.key,namespace:next.namespace,dirty:false} as BrowserDraft;if(!archiveBrowserDraft(serverSnapshot))throw new Error('The newer server version could not be backed up. Neither version has been changed.');if(JSON.stringify((next.uploads||[]).map(f=>f.sha256).sort())!==JSON.stringify(saved.uploads.map((f:ScopeUpload)=>f.sha256).sort()))throw new Error('The saved project has a different file set. Both versions are retained in recovery; review them before replacing the project.');next={...next,revision:saved.revision,uploads:saved.uploads,extraction:saved.extraction,step:0,dirty:true};}else next={...next,...saved,key:next.key,namespace:next.namespace,step:0,dirty:false,transcript:next.transcript} as BrowserDraft;}
      }
      filesRef.current=pending;setFiles(pending);intakePoll.current++;setIntakeReceipt(null);setResult(null);setEstimateDoc(null);setDelivery([]);setError('');setWarning('');setConfirmed(false);setReply('');setAddingDetails(false);setMissingFields([]);setVerificationItems([]);started.current=false;resume(next);setRecoveries(listBrowserDraftRecoveries(next.namespace));setStatus(recovery?'Saved project restored. Review it before continuing.':'New project started. Previous answers and uploaded files are not included.');
    });
  };
  const stage=result||intakeReceipt?3:draft?.step??0;
  const composerMode:'project'|'answer'|'edit'=stage===0?'project':stage===1?'answer':'edit';
  const composerText=draft?displayScopeText(draft.text,draft.answers.estimatingInstructions):'';
  const composerValue=composerMode==='project'?composerText:composerMode==='answer'?reply:editText;
  const setComposerValue=(value:string)=>{if(composerMode==='project')changeProjectText(value);else if(composerMode==='answer'){setReply(value);if(active)change({pendingReply:{id:customerQuestionKey(active)!,answer:value}});}else setEditText(value);};
  const addToProject=(text:string)=>{const d=current.current!;const combined=`${displayScopeText(d.text,d.answers.estimatingInstructions)}\n\n${text}`.trim();changeProjectText(combined);setReply('');pendingUserMessage.current={text,files:filesRef.current.map(f=>f.name),caption:'Added to your project'};void begin();};
  const send=(selectedAnswer?:string)=>{
    const d=current.current;if(!d||busyRef.current||preparingFiles)return;engage();setError('');
    if(composerMode==='answer'&&active){
      if(active.handoff)return;
      const text=(selectedAnswer??reply).trim();if(!text){if(filesRef.current.length){addToProject('');return;}setError('Type an answer, choose an option, or tap Not sure yet.');return;}
      if(intakeMode&&answerState(text)!=='answered'){logExchange(active,text);void advance({skip:true});return;}
      if(filesRef.current.length){if(intakeMode)logExchange(active,text);addToProject(contextualCustomerAnswer(active.reason,text));return;}
      if(active.instructionId){const canonical=active.values?.find(value=>customerChoiceLabel(value)===text)||text;logExchange(active,text);void advance({clarification:canonical});return;}
      const definition=SCOPE_FIELDS[active.field];
      if(definition.kind==='choice'){const match=exactCustomerChoice(text,active.values||[],value=>readable(active.field,value));if(match){answer(active.field,match);logExchange(active,readable(active.field,match));void advance();return;}if(intakeMode)logExchange(active,text);addToProject(contextualCustomerAnswer(active.reason,text));return;}
      if(definition.kind==='number'){const issue=validateScopeAnswer(active.field,text);if(!issue){answer(active.field,text);logExchange(active,text);void advance();return;}
        const parsed=parseNumericAnswer(active.field,text);
        if(parsed&&'value' in parsed&&!validateScopeAnswer(active.field,parsed.value)){answer(active.field,parsed.value);if(parsed.note){const kept=current.current?.answers.otherDetails||'';if(!kept.includes(parsed.note))answer('otherDetails',[kept,`${SCOPE_FIELDS[active.field].label}: ${parsed.note}`].filter(Boolean).join(String.fromCharCode(10)));}logExchange(active,text);setReply('');void advance();return;}
        // Several numbers may describe distinct roles, such as installed versus purchased area.
        // Preserve the full answer for scope analysis instead of rejecting it in the composer.
        if(intakeMode)logExchange(active,text);addToProject(contextualCustomerAnswer(active.reason,text));return;}
      if(active.conflict&&active.values?.length){answer(active.field,text);logExchange(active,text);void advance();return;}answer(active.field,text);logExchange(active,text);void advance();return;
    }
    if(composerMode==='edit'){const text=editText.trim();if(text&&scopeTextChanged(composerText,text)){changeProjectText(text);pendingUserMessage.current={text,files:filesRef.current.map(f=>f.name),caption:'Updated project'};}else pendingUserMessage.current=filesRef.current.length?{text:'',files:filesRef.current.map(f=>f.name),caption:'Added files'}:null;setAddingDetails(false);void begin();return;}
    const hasScope=(d.transcript||[]).some(e=>e.kind==='scope');pendingUserMessage.current={text:displayScopeText(d.text,d.answers.estimatingInstructions),files:[...(d.uploads||[]).map(f=>f.name),...filesRef.current.map(f=>f.name)],caption:hasScope?'Updated project':undefined};void begin();
  };
  const composerKey=(event:React.KeyboardEvent<HTMLTextAreaElement>)=>{if(event.key!=='Enter'||event.shiftKey||event.nativeEvent.isComposing||event.nativeEvent.keyCode===229)return;if(typeof window.matchMedia==='function'&&!window.matchMedia('(hover: hover) and (pointer: fine)').matches)return;event.preventDefault();if(canSend){sentMessageRef.current=true;send();}};
  // A new question can concern the same field. Its wording and choices are
  // part of the view identity, so it must still be brought into view.
  // Restoring a draft also prepares its next question while the project
  // composer is open. Clearing that hidden question on the first edit is not
  // a stage transition and must not move focus out of the textarea.
  const stageQuestion=stage===1?active:null;
  const stageKey=draft?JSON.stringify([stage,customerQuestionKey(stageQuestion),stageQuestion?.reason,stageQuestion?.detail,stageQuestion?.values,stageQuestion?.choiceEvidence,result?'result':'',expanded]):'';
  const lastStage=useRef('');const working=Boolean(busy)||preparingFiles;
  useLayoutEffect(()=>{
    if(!frameActive||!draft||!stageKey||working||stageKey===lastStage.current)return;lastStage.current=stageKey;
    const position=(focus:boolean)=>{const target=stageRef.current;if(target){positionThread(target);if(focus)(target.querySelector('[data-stage-heading]') as HTMLElement|null)?.focus({preventScroll:true});}else threadRef.current?.scrollTo({top:0});};
    // Focus before paint only. A second focus on the next frame can steal a
    // newly focused input while WebKit is delivering its input event.
    position(true);const frame=requestAnimationFrame(()=>position(false));
    return()=>cancelAnimationFrame(frame);
  },[stageKey,working,Boolean(draft),frameActive]);
  useEffect(()=>{
    const thread=threadRef.current;
    if(!thread||!frameActive||stage!==1||working||typeof ResizeObserver==='undefined')return;
    let height=thread.clientHeight,frame=0;
    const observer=new ResizeObserver(()=>{
      const nextHeight=thread.clientHeight;if(nextHeight===height)return;height=nextHeight;
      cancelAnimationFrame(frame);
      frame=requestAnimationFrame(()=>{
        // Keep typing focus intact. When the keyboard closes, restore the
        // current question and choices to the newly available conversation area.
        if(document.activeElement!==composerRef.current)positionThread(stageRef.current);
      });
    });
    observer.observe(thread);
    return()=>{observer.disconnect();cancelAnimationFrame(frame);};
  },[stageKey,stage,working,frameActive,positionThread]);
  const sentMessageRef=useRef(false);
  useEffect(()=>{if(!busy||!sentMessageRef.current)return;sentMessageRef.current=false;requestAnimationFrame(()=>{const last=threadRef.current?.querySelector<HTMLElement>('[data-last-user]');if(last)scrollThread(last,'start');});},[busy]);
  useEffect(()=>{if(error&&!missingFields.length){if(validationTarget==='contact'&&contactErrorFields.length&&[contactNameRef,contactEmailRef,contactPhoneRef,contactPreferenceRef].some(ref=>ref.current===document.activeElement))return;const el=threadRef.current?.querySelector<HTMLElement>('[role=alert]');if(el)requestAnimationFrame(()=>scrollThread(el,'center'));}},[error]);
  useEffect(()=>{if(addingDetails){setEditText(composerText);requestAnimationFrame(()=>composerRef.current?.focus());}},[addingDetails]);
  if(!draft)return <div ref={rootRef} className={styles.root} data-p5-estimator data-theme={theme.mode} data-layout={layout} style={estimatorThemeStyle(theme) as React.CSSProperties}><P5EstimatorNavigation brandName={brand.name} stepLabel="Loading your project" showBack={false} frameActive={layout==='page'} embedded={layout==='embedded'} onBack={()=>{}} onExit={onExit}/><div className={styles.loading} role="status">Loading your project...</div></div>;
  if(transferView){
    const destination=transferView.binding?.destinationSite,target=destination?INTAKE_SITES[destination].name:'the receiving team';
    const sourceCanCancel=transferView.role==='source'&&['recovering','freezing','prepared','cancelled'].includes(transferView.state);
    return <div ref={rootRef} className={styles.root} data-p5-estimator data-theme={theme.mode} data-layout={layout} data-expanded="true" style={estimatorThemeStyle(theme) as React.CSSProperties}><div className={styles.app}>
      <P5EstimatorNavigation brandName={brand.name} stepLabel="Project transfer" showBack={false} frameActive embedded={layout==='embedded'} onBack={()=>{}} onExit={onExit} disabled={Boolean(busy)}/>
      <div ref={threadRef} className={styles.thread}><div className={styles.threadInner}><section className={styles.card} aria-label="Saved project transfer"><h2>{transferView.role==='destination'?'Continue your saved project':`Continue with ${target}`}</h2><p>{transferView.role==='destination'?'Your conversation, contact details and original files are being carried here. Any other project saved on this device will be kept in project recovery.':'Your original project and files are retained. Continue with the receiving team using the same saved project. The original stays protected while copying is in progress.'}</p>
      {status&&<p role="status">{status}</p>}{busy&&<p role="status">{busy}</p>}{error&&<p role="alert">{error}</p>}
      <div className={styles.actions}><button type="button" className={styles.primary} disabled={Boolean(busy)||transferView.role==='source'&&!draft.intakeTransfer&&!transferView.proof} onClick={()=>void resumeIntakeTransfer()}>{transferView.role==='destination'?'Continue copying and review':`Continue with ${target}`}</button>{sourceCanCancel&&<button type="button" className={styles.secondary} disabled={Boolean(busy)} onClick={()=>void cancelIntakeTransfer()}>Keep the project here</button>}</div></section></div></div>
    </div></div>;
  }
  const attachedProjectSource=projectSource&&!draft.sourceDetached?projectSource:undefined;
  const known=Object.keys(draft.answers).filter(k=>k!=='estimatingInstructions'&&draft.answers[k as ScopeField]?.trim()) as ScopeField[];
  const knownGroups=[...new Set(known.map(fieldCategory))].map(title=>({title,fields:known.filter(k=>fieldCategory(k)===title)}));
  const uploadedCount=draft.uploads?.length||0;const missingFiles=preparingFiles?[]:missingPendingFiles(draft,files);
  const hasEmail=Boolean(draft.contact.email.trim());
  const intakeRouting=routeIntake(intakeSite(brandId)||'p5',draft.answers.service||'',draft.intake?.supportingServices,intakeRoutingContext(draft));
  let intakeContactIssue:IntakeContactError|null=null;
  try{intakeContact({...draft.contact,preferredContact:draft.intake?.contact.preferredContact||'either'});}catch(error){if(error instanceof IntakeContactError)intakeContactIssue=error;}
  const continueToContact=()=>{const field=intakeContactIssue?.fields[0]||'name';setContactReached(true);if(intakeContactIssue){setValidationTarget('contact');setContactErrorFields(intakeContactIssue.fields);setError(intakeContactIssue.message);}focusCorrection({name:contactNameRef,email:contactEmailRef,phone:contactPhoneRef,preferredContact:contactPreferenceRef}[field].current);};
  const contactReady=draft.contact.name.trim().length>=2&&(!hasEmail||EMAIL.test(draft.contact.email));
  const submitErrorId=`${id}-submit-error`;const formId=`${id}-form`;
  const transcript=draft.transcript||[];const hasProgress=transcript.length>0||draft.step>0||Boolean(result)||uploadedCount>0;
  const locked=Boolean(busy)||preparingFiles||restoringDraft||Boolean(draftConflict)||readOnly&&pdfState==='preparing';
  const canSend=!locked&&(composerMode==='project'?Boolean(composerText.trim()||files.length||uploadedCount||attachedProjectSource):composerMode==='answer'?Boolean(reply.trim()||files.length):Boolean(editText.trim()||files.length));
  // Back from review intentionally opens the project composer. When the saved
  // analysis still matches, the customer returns to it without re-reading the
  // same scope or attaching the same files again; an edited description is
  // analyzed again. Intake mode keeps its own "Review with the details I have" action.
  const canContinueSaved=!intakeMode&&stage===0&&hasProgress;
  const continueSaved=()=>{if(!current.current)return;if(needsAnalysis())void begin();else showQuestions(current.current);};
  const customerDelivery=delivery.find(d=>d.channel==='customer');
  const {staffState,customerState}=estimateDeliveryStates(delivery,hasEmail);
  const deliveryState=readOnly&&delivery.some(row=>row.channel==='suppressed'&&row.status==='suppressed')?'suppressed':customerState;
  const assumptions=scopeAssumptions(draft.answers,draft.wizard?.skipped,draft.extraction,draft.text);const lastUserIndex=transcript.map(e=>e.role).lastIndexOf('user');
  const exit=()=>{if(layout==='embedded'){setExpanded(false);return;}if(onExit){onExit();return;}window.location.assign('/');};
  const back=()=>{const d=current.current;if(!d||busyRef.current)return;setError('');setMissingFields([]);setVerificationItems([]);if(d.step===2){const remaining=questions(d);if(remaining.length){setActive(remaining[0]);apply({...d,step:1});}else apply({...d,step:0});}else if(d.step===1){setActive(null);apply({...d,step:0});}};
  const field=(key:ScopeField)=>{const definition=SCOPE_FIELDS[key];const value=draft?.answers[key]||'';const fieldId=`${id}-${key}`;const options=definition.kind==='choice'?(key==='finish'?finishOptionsForService(draft?.answers.service):definition.options.filter(v=>key!=='service'||(brand.services as readonly string[]).includes(v))):[];return intakeMode&&['address','location'].includes(key)?<P5AddressInput key={key} id={fieldId} value={value} onChange={value=>answer(key,value)}/>:<div key={key} className={styles.field}><label htmlFor={fieldId}>{definition.label}</label>{definition.kind==='choice'?<select id={fieldId} value={value} onChange={e=>answer(key,e.target.value)}><option value="">Choose an answer</option>{options.map(v=><option key={v} value={v}>{readable(key,v)}</option>)}</select>:definition.kind==='number'?<input id={fieldId} inputMode="decimal" value={value} onChange={e=>answer(key,e.target.value)} placeholder="Approximate is fine"/>:<textarea id={fieldId} rows={3} value={value} onChange={e=>answer(key,e.target.value)} />}</div>;};
  const composer=<div className={styles.composer} data-clarity-mask="true" data-dragging={dragging} onDragEnter={e=>{e.preventDefault();setDragging(true);}} onDragOver={e=>e.preventDefault()} onDragLeave={e=>{if(!e.currentTarget.contains(e.relatedTarget as Node|null))setDragging(false);}} onDrop={e=>{e.preventDefault();setDragging(false);void addFiles(e.dataTransfer.files);}}>
    <label htmlFor={`${id}-scope`} className={styles.srOnly}>{composerMode==='answer'?'Your answer':'Tell us about your project'}</label>
    {Boolean(files.length||missingFiles.length||(composerMode!=='answer'&&uploadedCount))&&<ul className={styles.chips} aria-label="Project files">{composerMode!=='answer'&&draft.uploads?.map(f=><li key={f.id} className={styles.chip}><FileGlyph/><span className={styles.chipText}><span>{f.name}</span><small>Saved</small></span></li>)}{files.map((f,i)=><li key={`${f.name}-${i}`} className={styles.chip}><FileGlyph/><span className={styles.chipText}><span>{f.name}</span><small>Ready</small></span><button type="button" disabled={locked} className={styles.chipRemove} aria-label={`Remove ${f.name}`} onClick={async()=>{const next=filesRef.current.filter((_,index)=>i!==index);filesRef.current=next;setFiles(next);if(current.current)apply({...current.current,pendingFiles:(current.current.pendingFiles||[]).filter(file=>file.name!==f.name||file.size!==f.size)});try{await cacheFiles(draft.id,next);}catch{setStatus('File removed from this session. Local storage could not be updated.');}}}><span aria-hidden="true">×</span></button></li>)}{missingFiles.map((f,i)=><li key={`missing-${f.name}-${i}`} className={styles.chip} data-missing><FileGlyph/><span className={styles.chipText}><span>{f.name}</span><small>Select again</small></span><button type="button" disabled={locked} className={styles.chipRemove} aria-label={`Remove ${f.name}`} onClick={()=>{if(!current.current)return;apply({...current.current,pendingFiles:(current.current.pendingFiles||[]).filter(file=>file.name!==f.name||file.size!==f.size)});setError('');}}><span aria-hidden="true">×</span></button></li>)}</ul>}
    {intakeMode&&composerMode==='answer'&&active&&['location','address'].includes(active.field)?<P5AddressInput id={`${id}-scope`} value={composerValue} onChange={setComposerValue} disabled={locked}/>:<textarea ref={composerRef} id={`${id}-scope`} className={styles.composerText} rows={composerMode==='answer'?1:2} value={composerValue} onChange={e=>setComposerValue(e.target.value)} onKeyDown={composerKey} onPaste={e=>{if(locked||!e.clipboardData.files.length)return;const pasted=Array.from(e.clipboardData.files);if(!e.clipboardData.getData('text/plain'))e.preventDefault();void addFiles(pasted);}} disabled={locked} placeholder={composerMode==='answer'?'Type your answer':composerMode==='edit'?'Edit your project description or add details':composerPlaceholder}/>}
    <div className={styles.composerBar}><div className={styles.composerTools}><button type="button" className={styles.iconBtn} aria-label="Attach files" title="Attach plans, photos, estimates or documents" disabled={locked} onClick={()=>fileInput.current?.click()}><AttachGlyph/></button><input ref={fileInput} id={`${id}-files`} className={styles.srOnly} type="file" accept={accept} multiple tabIndex={-1} aria-label="Upload project files" onChange={e=>{const input=e.currentTarget;const selected=Array.from(input.files||[]);void addFiles(selected).then(()=>{input.value='';});}}/>{speechAvailable&&<button type="button" className={styles.iconBtn} data-listening={listening} aria-pressed={listening} aria-label={listening?'Stop listening':'Talk instead'} title={listening?'Stop listening':'Talk instead'} disabled={locked} onClick={speak}><MicGlyph/></button>}<span className={styles.composerHint}>{dragging?'Drop files to add them':preparingFiles?'Preparing files on this device':locked?'Working on your project':'Type, talk, or attach files'}</span></div><button type="button" className={styles.send} aria-label={composerMode==='answer'?'Send answer':'Send message'} title={composerMode==='answer'?'Send answer':'Send message'} onClick={()=>{sentMessageRef.current=true;send();}} disabled={!canSend}><span>Send</span><span aria-hidden="true">↑</span></button></div>
  </div>;
  const knownDetails=known.length>0&&<div><p className={styles.sectionLabel} style={{marginTop:0}}>Your project details</p>{knownGroups.map(group=><details key={group.title} className={styles.accordion} open={group.fields.includes(editField as ScopeField)}><summary><span className={styles.accordionTitle}>{group.title}</span><span className={styles.accordionMeta}>{group.fields.length} {group.fields.length===1?'detail':'details'}</span></summary><div className={styles.accordionBody}><dl className={styles.rows}>{group.fields.map(k=><div key={k}><dt>{SCOPE_FIELDS[k].label}</dt><dd>{editField===k?<div>{field(k)}<button type="button" className={styles.secondary} onClick={()=>{const issue=validateScopeAnswer(k,draft.answers[k]||'');if(issue){setError(issue);return;}setEditField('');setError('');log(newEntry('user',`Changed ${SCOPE_FIELDS[k].label.toLowerCase()} to ${readable(k,draft.answers[k]||'')}`,{kind:'note'}));}}>Done</button></div>:readable(k,draft.answers[k]!)}</dd>{editField!==k&&<button type="button" className={styles.iconButton} aria-label={`Edit ${SCOPE_FIELDS[k].label}`} onClick={()=>setEditField(k)}>Edit</button>}</div>)}</dl></div></details>)}</div>;
  // What the customer actually provided decides the stage wording (photos, plans, specifications, or
  // only a description); the running operation decides whether this is reading or pricing.
  const materials=projectMaterials([...(draft.uploads||[]).map(u=>({name:u.name,type:u.type})),...files.map(f=>({name:f.name,type:f.type})),...(attachedProjectSource?.imageUrl?[{name:'photo.jpg',type:'image/jpeg'}]:[])],draft.text);
  // The running operation declares its own kind. It used to be recognised by comparing `busy` against
  // two exact strings, but `busy` is replaced by whatever the server last reported ("Recovering an
  // interrupted step", "Your scope is queued for pricing"), so the match almost always failed and the
  // customer lost both the ETA and the stay-or-email choice for the whole wait (live 2026-09-23).
  const operationKind=runKind||undefined;
  const waitChoice:WaitChoice|null={email:draft.contact.email||'',onEmail:async(email:string)=>{
    if(readOnly)throw new Error('This saved QA view is read-only.');
    const d=current.current;if(!d)return 'Your project is not saved yet.';
    try{const response=await fetch('/api/p5-estimator/submit',{method:'POST',headers:{...draftHeaders(d),'Content-Type':'application/json'},body:JSON.stringify({revision:d.revision,background:true,notify:true,notifyEmail:email,notifyOnly:true})});
      const data=await readJson(response);if(!response.ok)return data.error||'That did not save. Please try again.';
      if(!d.contact.email)apply({...d,contact:{...d.contact,email}});return null;}
    catch{return 'You appear to be offline. Your estimate keeps going; try again when you reconnect.';}
  }};
  // The waiting surface while a background job runs: the same honest progress card (stage named for the
  // materials, live ETA) and the same stay-or-email choice the customer sees during the first wait.
  const pausedCard=paused&&<section className={styles.notice} role="status" aria-live="polite"><P5ProcessingStatus message={paused.processing?.message||(paused.kind==='analysis'?'Reviewing your project...':'Preparing your estimate...')} processing={paused.processing} uploadPercent={null} hasAttachments={Boolean(draft.uploads?.length||files.length)} materials={materials} kind={paused.kind} waitChoice={paused.kind==='pricing'?waitChoice:null}/><div className={styles.actions}><button type="button" className={styles.primary} onClick={continuePaused}>Keep going</button><button type="button" className={styles.ghost} onClick={()=>setPaused(null)}>Come back later</button></div></section>;
  const conflictRecovery=draftConflict&&<button type="button" className={styles.secondary} onClick={()=>{const local=current.current;if(!local||!archiveBrowserDraft(local)){setError('This device could not preserve your local edits. Keep this page open.');return;}const saved=draftConflict;setDraftConflict(null);setRecoveries(listBrowserDraftRecoveries(local.namespace));resume(saved);setError('');setStatus('Saved project opened. Your earlier device copy is in saved recovery.');}}>Open saved version and keep my edits</button>;
  const questionAlert=error&&<div id={submitErrorId} className={styles.alert} role="alert" aria-live="assertive"><p>{error}</p></div>;
  const alertCard=error&&<div id={submitErrorId} className={styles.alert} role="alert" aria-live="assertive">{missingFields.length>0||verificationItems.length>0?<><h3>{missingFields.length>0?'A few more details are needed':'A few items to confirm'}</h3><p>{error}</p>{verificationItems.length>0&&<ul>{verificationItems.map(item=><li key={item}>{item}</li>)}</ul>}{missingFields.length>0&&<ul className={styles.missingList}>{missingFields.map(m=><li key={m.field}><button type="button" className={styles.secondary} onClick={()=>jumpToField(m.field)}><span>{m.label}</span><span aria-hidden="true">→</span></button></li>)}</ul>}</>:<p>{error}</p>}{!intakeMode&&manualReviewAvailable&&!busy&&draft.revision>0&&<P5ReviewRequest draft={draft} manual/>}</div>;
  const warningCard=warning&&!busy&&<div className={styles.notice}><p>{warning}</p><div className={styles.actions}><button type="button" className={styles.secondary} onClick={()=>{engage();void run(analysisMessage(Boolean(draft.uploads?.length),'retry'),analyze,'analysis');}}>{draft.uploads?.length?'Retry document reading':'Retry scope review'}</button></div></div>;
  const intro=stage===0&&!working&&<Message role="assistant"><div className={styles.stageHeading} ref={el=>{stageRef.current=el;}}><Heading tabIndex={-1} data-stage-heading className={styles.title}>{intakeMode?INTAKE_COPY.heading:attachedProjectSource?'Your design is ready to estimate':hasProgress?'Your project estimate':'Let’s estimate your project'}</Heading><p className={styles.lead}>{intakeMode?INTAKE_COPY.introduction:attachedProjectSource?'Your design selections are included. Add anything else, then send it.':'Describe your project or upload your plans, photos or scope of work. Review the details before sending them to the team. Additional information or a site visit may be needed before an estimate is confirmed.'}</p></div>{attachedProjectSource&&knownDetails}{!hasProgress&&!composerText.trim()&&!files.length&&<div className={styles.suggestions} aria-label="Example projects">{(defaultService==='re10'?SUGGESTIONS.re10:SUGGESTIONS[brandId]||SUGGESTIONS.p5).map(text=><button key={text} type="button" className={styles.suggestion} disabled={locked} onClick={()=>{if(busyRef.current||preparingFiles||readOnly)return;changeProjectText(text);sentMessageRef.current=true;send();}}>{text}</button>)}</div>}{recoveries.length>0&&!hasProgress&&<details className={styles.accordion}><summary><span className={styles.accordionTitle}>Saved project recovery</span><span className={styles.accordionMeta}>{recoveries.length}</span></summary><div className={styles.accordionBody}><ul className={styles.bullets} style={{listStyle:'none',paddingLeft:0}}>{recoveries.map(recovery=><li key={recovery.key}><button type="button" className={styles.secondary} onClick={()=>void switchProject(recovery)}>Restore {recovery.draft.text.slice(0,65)||'untitled project'}</button><details><summary className={styles.hint}>View saved details</summary><p style={{whiteSpace:'pre-wrap'}}>{displayScopeText(recovery.draft.text,recovery.draft.answers.estimatingInstructions)}</p><dl className={styles.rows}>{Object.entries(recovery.draft.answers).filter(([key])=>key!=='estimatingInstructions').map(([key,value])=><div key={key}><dt>{SCOPE_FIELDS[key as ScopeField]?.label||key}</dt><dd>{value}</dd></div>)}</dl>{recovery.draft.uploads?.map(file=><p key={file.id} className={styles.hint}>{file.name}</p>)}</details></li>)}</ul></div></details>}</Message>;
  const history=transcript.map((entry,index)=><Message key={entry.id} role={entry.role} last={index===lastUserIndex}>{entry.role==='assistant'&&entry.kind==='question'&&entry.label&&<p className={styles.eyebrow}>{entry.label}</p>}{entry.caption&&<p className={styles.eyebrow} style={{color:'inherit',opacity:.7}}>{entry.caption}</p>}{entry.text&&(entry.text.length>500?<details className={styles.accordion}><summary><span className={styles.accordionTitle}>View full message</span></summary><div className={styles.accordionBody}><p className={styles.msgText}>{entry.text}</p></div></details>:<p className={styles.msgText}>{entry.text}</p>)}{entry.files&&entry.files.length>0&&<ul className={styles.files} aria-label="Attached files">{entry.files.map((name,i)=><li key={name+i}><FileGlyph/>{name}</li>)}</ul>}{entry.kind==='ack'&&draft.step===1&&index===transcript.length-1&&known.length>0&&<details className={styles.accordion}><summary><span className={styles.accordionTitle}>What I captured so far</span><span className={styles.accordionMeta}>{known.length} {known.length===1?'detail':'details'}</span></summary><div className={styles.accordionBody}><dl className={styles.rows}>{known.map(k=><div key={k}><dt>{SCOPE_FIELDS[k].label}</dt><dd>{readable(k,draft.answers[k]!)}</dd></div>)}</dl></div></details>}</Message>);
  const questionStage=!result&&!intakeReceipt&&draft.step===1&&!busy&&!preparingFiles&&<Message role="assistant">{!active&&warningCard}{active?<section key={active.instructionId||active.field} ref={el=>{stageRef.current=el;}} className={styles.question} aria-label="Project question"><p className={styles.eyebrow}>{active.label}</p><h2 tabIndex={-1} data-stage-heading>{active.reason}</h2>{active.detail&&((active.handoff||active.conflict)?<p className={styles.hint}>{active.detail}</p>:<details className={styles.context}><summary className={styles.hint}>Why we ask</summary><p className={styles.hint}>{active.detail}</p></details>)}{active.handoff&&<div className={styles.actions}><a className={styles.primary} href={active.handoff.url} onClick={e=>{e.preventDefault();void carryProject(active.handoff!.url);}}>{active.handoff.label}</a></div>}{warningCard}{active.values?.length?<div className={styles.choices} role="group" aria-label="Suggested answers">{active.values.map(value=><button type="button" className={styles.choice} key={value} disabled={locked} onClick={()=>choose(value)} aria-pressed={reply===optionLabel(value)||reply.startsWith(optionLabel(value)+'\n')}><span>{optionLabel(value)}{active.conflict&&<small className={styles.choiceEvidence}>{evidenceForChoice(value).map((item,index)=><span key={index}><b>{item.source}</b>: {item.quote}</span>)}{!evidenceForChoice(value).length&&<span>Source detail unavailable. You can explain the correct scope in your answer.</span>}</small>}</span></button>)}</div>:null}{questionAlert}{!active.handoff&&<div className={styles.questionActions}>{(intakeMode||active.field!=='service'&&!active.conflict&&!active.instructionId)&&<button type="button" className={styles.secondary} onClick={skipQuestion}>Not sure yet</button>}<span className={styles.hint}>{active.values?.length?'Choose an option to continue, or type your own answer and send. If you add text or files, review them and send.':'Type your answer below and send it.'}</span></div>}</section>:<div ref={el=>{stageRef.current=el;}} className={styles.card}><h3 tabIndex={-1} data-stage-heading>Your details are complete.</h3><p className={styles.hint}>Review your project and add where to send your estimate.</p><div className={styles.actions}><button className={styles.primary} type="button" onClick={()=>{engage();showQuestions(current.current!);}}>Review your project <span aria-hidden="true">→</span></button></div></div>}</Message>;
  const finishChoices=FINISH_LEVELS.filter(([value])=>finishOptionsForService(draft.answers.service).includes(value));
  const reviewStage=draft.step===2&&!result&&!intakeReceipt&&!busy&&!preparingFiles&&(intakeMode?<Message role="assistant"><P5IntakeReview draft={draft} brandId={brandId} id={id} onContact={(field,value)=>{changeContact(field,value);setContactErrorFields([]);setError('');}} onPreference={preferredContact=>{updateIntake({contact:{...draft.contact,preferredContact}});setContactErrorFields([]);setError('');}} onAnswer={answer} onText={value=>{changeProjectText(value);if(current.current)apply({...current.current,step:2});}} onSupporting={value=>updateIntake({supportingServices:value as SupportingService[]})} details={knownDetails} error={alertCard} headingRef={el=>{stageRef.current=el;}} contactNameRef={contactNameRef} contactEmailRef={contactEmailRef} contactPhoneRef={contactPhoneRef} contactPreferenceRef={contactPreferenceRef} contactErrorFields={error&&validationTarget==='contact'?contactErrorFields:[]} contactErrorId={submitErrorId} onContactFocus={()=>setContactReached(true)}/></Message>:<Message role="assistant">
    <div className={styles.stageHeading} ref={el=>{stageRef.current=el;}}><h2 tabIndex={-1} data-stage-heading>Review your project</h2><p className={styles.lead}>Check the work below and make any changes before continuing. Additional details or a site visit may be needed to confirm your estimate.</p></div>
    <section className={styles.projectOverview} aria-label="Project overview"><dl className={styles.summaryRows}><div><dt>Project</dt><dd>{draft.answers.service?readable('service',draft.answers.service):'Not set'}</dd></div>{draft.answers.location&&<div><dt>Location</dt><dd>{draft.answers.location}</dd></div>}{draft.answers.sqft&&<div><dt>Area</dt><dd>{Number(draft.answers.sqft.replaceAll(',','')).toLocaleString('en-US')} sq ft</dd></div>}{draft.answers.finish&&<div><dt>Finish</dt><dd>{readable('finish',draft.answers.finish)}</dd></div>}<div><dt>Files</dt><dd>{uploadedCount?`${uploadedCount} uploaded`:'None'}</dd></div></dl>{draft.extraction?.summary&&<p className={styles.hint} style={{marginTop:12}}>{draft.extraction.summary.slice(0,280)}{draft.extraction.summary.length>280?'…':''}</p>}</section>
    {scopeFieldApplies('finish',questionContext(draft.answers,draft.extraction,draft.text))&&<details className={styles.accordion} open={false}><summary><span className={styles.accordionTitle}>Finish level</span><span className={styles.badge} data-kind={draft.answers.finish?'included':'assumption'}>{draft.answers.finish?readable('finish',draft.answers.finish):'Choose one'}</span></summary><div className={styles.accordionBody}><p className={styles.hint} style={{marginBottom:12}}>Finish level changes material pricing across the estimate.</p><div className={styles.choices} role="group" aria-label="Finish level">{finishChoices.map(([value,detail])=><button type="button" key={value} className={styles.choice} aria-pressed={draft.answers.finish===value} onClick={()=>{if(draft.answers.finish===value)return;answer('finish',value);log(newEntry('user',`Finish level: ${readable('finish',value)}`,{kind:'note'}));}}><span><strong>{readable('finish',value)}</strong><br/><small className={styles.hint}>{detail}</small></span></button>)}</div></div></details>}
    {warningCard}
    {(draft.extraction?.instructions||draft.extraction?.documentCoverage)&&<div><P5EstimateDetails result={{instructions:draft.extraction.instructions,documentCoverage:draft.extraction.documentCoverage}} openFirst={false} showGlance={false}/></div>}
    {assumptions.length>0&&<details className={styles.accordion}><summary><span className={styles.accordionTitle}>Assumptions and details to confirm</span><span className={styles.accordionMeta}>{assumptions.length} to review</span></summary><div className={styles.accordionBody}><ul className={styles.bullets}>{assumptions.map(note=><li key={note}>{note}</li>)}</ul></div></details>}
    {known.length>0&&<details className={styles.editDetails}><summary>Edit project details <span>{known.length} saved</span></summary><div>{knownDetails}</div></details>}
    <div className={styles.card} id={`${id}-contact`}><div className={styles.cardHead}><h3>Who is this estimate for?</h3></div><p className={styles.hint} style={{marginBottom:12}}>Your estimate opens here. Add an email if you would like a copy and a link to return.</p><div className={styles.contactGrid}>{([['name','Your name','text'],['email','Email','email'],['phone','Phone','tel']] as const).map(([key,label,type])=><label className={styles.field} key={key} htmlFor={`${id}-contact-${key}`}><span>{label} {key!=='name'?<span className={styles.optional}>(optional)</span>:null}</span><input id={`${id}-contact-${key}`} ref={key==='name'?contactNameRef:key==='email'?contactEmailRef:undefined} type={type} autoComplete={key} required={key==='name'} aria-invalid={validationTarget==='contact'&&key!=='phone'&&(key==='name'?draft.contact.name.trim().length<2:Boolean(draft.contact.email.trim())&&!EMAIL.test(draft.contact.email))?true:undefined} aria-describedby={validationTarget==='contact'&&key!=='phone'?submitErrorId:undefined} value={draft.contact[key]} onChange={e=>{changeContact(key,e.target.value);if(validationTarget==='contact')setValidationTarget('');}} maxLength={key==='name'?120:key==='email'?200:40}/></label>)}</div><label className={styles.check} data-invalid={validationTarget==='confirmation'&&!confirmed?true:undefined}><input ref={confirmationRef} type="checkbox" required checked={confirmed} aria-invalid={validationTarget==='confirmation'&&!confirmed?true:undefined} aria-describedby={validationTarget==='confirmation'?submitErrorId:undefined} onChange={e=>{setConfirmed(e.target.checked);if(e.target.checked){setValidationTarget('');setError('');}}}/><span>These details reflect my project. I understand this is a preliminary estimate, subject to confirmed scope, selections and site conditions.</span></label></div>
    {alertCard}<p className={styles.hint}>Need to change something? Use <b>Add or edit details</b> below to update your description or attach more files. Your answers are kept.</p>
  </Message>);
  const intakeResultStage=intakeReceipt&&<Message role="assistant"><P5IntakeReceipt receipt={intakeReceipt} headingRef={el=>{stageRef.current=el;}}/>{alertCard}</Message>;
  // The result screen shows the same estimate document as the PDF and email (reference, date, finish,
  // total and next steps come from the server's saved estimate, never recomputed here).
  const doc=estimateDoc;
  const resultStage=result&&<Message role="assistant"><div className={styles.stageHeading} ref={el=>{stageRef.current=el;}}>{doc&&<p className={styles.eyebrow}>Preliminary online estimate</p>}<h2 tabIndex={-1} data-stage-heading>{doc?.title||'Your project estimate'}</h2><p className={styles.lead}>{doc?.projectName||'Your planning range and project scope are organized below.'}</p>{doc&&<p className={styles.hint}>Estimate {doc.reference}{doc.issuedLabel?` | Prepared ${doc.issuedLabel}`:''}</p>}</div><div className={styles.rangeCard}><p className={styles.eyebrow}>{doc?.total?.label||priceLabel(result.range)}</p><h2>{doc?.total?.amount||(result.range?priceText(result.range):"Your scope is ready for pricing review")}</h2>{doc?.partialNote?<p><strong>{doc.partialNote}</strong></p>:<p>{result.message}</p>}</div>{doc&&<div className={styles.finishCard}><p className={styles.eyebrow}>{doc.finish.heading}</p><p className={styles.finishName}>{doc.finish.name}</p><p>{doc.finish.detail}</p><p className={styles.hint}>{doc.finish.basis}</p></div>}<p className={styles.delivery} role="status" data-state={deliveryState}>{deliveryState==='notRequested'?'Your estimate is saved here. You can download your PDF below.':deliveryState==='suppressed'?'This test estimate is saved. Automatic notifications were not sent.':deliveryState==='sent'?`Your estimate was sent to ${draft.contact.email}. Your project record is saved.`:deliveryState==='review'?'Your estimate is saved. The email could not be delivered automatically, so the team will check it and follow up. You do not need to submit again.':customerDelivery?`Your estimate is saved. We are sending a copy to ${draft.contact.email}.`:'Your estimate is saved. We are sending a copy to your email.'}</p><ul className={styles.deliveryList} aria-label="Delivery status"><li data-state="sent">Estimate saved<span>Saved</span></li><li data-state={deliveryState}>Email to you<span>{DELIVERY_LABEL[deliveryState]}</span></li><li data-state={staffState}>Team notification<span>{DELIVERY_LABEL[staffState]}</span></li></ul><details className={styles.accordion} open aria-label="Estimate PDF attachment"><summary><span className={styles.accordionTitle}>Your estimate PDF</span><span className={styles.badge} data-kind={pdfState==='failed'?'excluded':'included'}>{PDF_STATE_LABEL[pdfState]}</span></summary><div className={styles.accordionBody}><p className={styles.hint} style={{marginBottom:12}}>Your branded PDF includes the planning range, scope, inclusions, exclusions, allowances and assumptions shown here.</p><button type="button" className={styles.secondary} onClick={downloadPdf} disabled={locked}><FileGlyph/> Download estimate PDF</button></div></details><P5EstimateDetails result={result} openFirst={false}/>{doc?<section className={styles.nextSteps} aria-label="Next steps"><h3>Next steps</h3><ol>{doc.nextSteps.map(([title,body])=><li key={title}><strong>{title}</strong><span>{body}</span></li>)}</ol>{!readOnly&&<div id="p5-project-review" className={styles.reviewCard}><P5ReviewRequest draft={draft}/><p><a href={doc.review.mailto}>{doc.review.email}</a> | <a href={doc.review.tel}>{doc.review.phone}</a></p></div>}</section>:<details className={styles.accordion}><summary><span className={styles.accordionTitle}>Recommended next step</span></summary><div className={styles.accordionBody}><p>{result.nextStep}</p></div></details>}<p className={styles.disclaimer}>{doc?<><strong>{doc.notice.lead}</strong> {doc.notice.text}</>:result.disclaimer}</p>{!readOnly&&<section className={styles.reviseCard} aria-labelledby={`${id}-revise`}><h3 id={`${id}-revise`}>Change this estimate</h3><p className={styles.hint}>Describe the change in your own words, for example &ldquo;Remove painting&rdquo;, &ldquo;Use upgraded cabinets&rdquo; or &ldquo;Update this using the revised plans&rdquo;. We keep this version and prepare an updated one; you can attach revised files next.</p><label className={styles.field} htmlFor={`${id}-revise-text`}><span>What would you like to change?</span><textarea id={`${id}-revise-text`} rows={3} maxLength={2000} value={reviseText} onChange={e=>setReviseText(e.target.value)}/></label><div className={styles.actions}><button type="button" className={styles.primary} disabled={Boolean(busy)} onClick={()=>void reviseEstimate()}>Update my estimate</button></div>{versions.length>0&&<div className={styles.versionList}><p className={styles.eyebrow}>Earlier versions</p><ul>{versions.map(v=><li key={v.revision}><span>Version {v.revision}{v.total?` · ${v.total}`:''}{v.submittedAt?` · ${new Date(v.submittedAt).toLocaleDateString()}`:''}</span><button type="button" className={styles.ghost} onClick={()=>void downloadVersionPdf(v.revision)}>PDF</button></li>)}</ul></div>}</section>}{alertCard}</Message>;
  // Mounted for as long as the operation runs, not for as long as `busy` happens to hold a sentence.
  // The server's progress message goes briefly empty between steps, and the card was mounted on it:
  // it vanished and came back, and because it holds the stay-or-email choice, that reset the choice,
  // the address the customer had typed and the elapsed timer (owner report 2026-09-23, "disappears
  // too quickly"). Keeping one instance mounted keeps the customer's own input alive.
  const processingStage=(busy||preparingFiles||runKind)&&<Message role="assistant">{preparingFiles?<section className={styles.processing} role="status" aria-live="polite"><h2>Preparing your saved project on this device</h2><p>Loading or saving text and attachments in this browser.</p></section>:<P5ProcessingStatus hasAttachments={Boolean(draft.uploads?.length||files.length||attachedProjectSource?.imageUrl)} message={busy||(runKind==='pricing'?'Preparing your estimate...':'Reviewing your project...')} processing={processing} uploadPercent={uploadPercent} materials={materials} kind={operationKind} waitChoice={operationKind==='pricing'?waitChoice:null} onPause={busy?()=>operationBudget.current?.controller.abort(new ProcessingDeadlineError()):undefined}/>}</Message>;
  const stepLabel=intakeReceipt?'Request saved':result?'Estimate ready':`Step ${draft.step+1} of 3 · ${intakeMode&&draft.step===2?'Review':STEP_LABELS[draft.step]}`;const showBack=!intakeReceipt&&!result&&!busy&&draft.step>0;const collapsedWithProgress=layout==='embedded'&&!expanded&&hasProgress;
  const dock=readOnly?<div className={styles.dockBar}><button type="button" className={styles.secondary} disabled={locked} onClick={()=>savedPreview?.restore()}>Reload saved estimate</button><a className={styles.secondary} href="/admin/p5-estimators/qa-recovery?case=case-1">Return to QA</a></div>:locked&&stage!==2&&stage!==3?<div className={styles.dockHint} role="status">{preparingFiles?'Preparing saved text and files on this device.':'Working on your project. Your progress is saved.'}</div>
    :intakeReceipt?<div className={styles.dockBar}><a className={styles.secondary} href={phoneHref(brand.phone)}>Call {brand.phone}</a></div>:stage===3?<div className={styles.dockBar}><a className={styles.primary} href="#p5-project-review" onClick={()=>trackScopeEvent("onsiteRequested",draft.answers.service)}>{estimateDoc?estimateDoc.review.label:'Schedule a consultation'}</a><a className={styles.secondary} href={phoneHref(brand.phone)}>Call {brand.phone}</a></div>
    :stage===2?<>{addingDetails&&composer}<div className={styles.dockBar} data-final-action><button type={intakeMode&&(!contactReached||intakeContactIssue)?"button":"submit"} onClick={intakeMode&&(!contactReached||intakeContactIssue)?event=>{event.preventDefault();continueToContact();}:undefined} form={formId} className={styles.primary} disabled={locked} aria-describedby={error?submitErrorId:undefined}>{intakeMode?(busy?'Saving your request…':!contactReached||intakeContactIssue?'Continue to contact details':intakeRouting.handoff?`Continue with ${intakeRouting.teamName}`:INTAKE_COPY.submit):busy?'Preparing your estimate…':'Get my estimate'}</button></div><div className={styles.dockRow}><span className={styles.dockHint}>{intakeMode?'Review your details and choose how the team should contact you.':contactReady?(confirmed?(hasEmail?'Your estimate opens right here and is emailed to you.':'Your estimate opens right here. You can download a PDF when it is ready.'):'Confirm your project details above, then get your estimate.'):'Add your name above. Email is optional; check it or leave it blank.'}</span><button type="button" className={styles.ghost} disabled={locked} onClick={()=>setAddingDetails(v=>!v)} aria-expanded={addingDetails}>{addingDetails?'Cancel editing':'Add or edit details'}</button></div></>
    :stage===1&&active?.handoff?<div className={styles.dockBar}><a className={styles.primary} href={active.handoff.url} onClick={e=>{e.preventDefault();void carryProject(active.handoff!.url);}}>{active.handoff.label}</a></div>
    :canContinueSaved?<>{composer}<div className={styles.dockBar}><button type="button" className={styles.primary} disabled={locked} onClick={continueSaved}>Continue</button></div><p className={styles.dockHint}>Your reviewed project is saved. Edit the description above to update it, or continue where you left off.</p></>
    // What the customer can attach is already said by the field's own placeholder and the attach
    // button. The only thing this line adds is that written limits are obeyed, so that is all it says
    // now: on a phone the old sentence ran to three lines of text the customer had just read.
    :<>{composer}{intakeMode&&stage<2&&<button type="button" className={styles.secondary} disabled={locked} onClick={()=>void manualIntakeReview()}>Review with the details I have</button>}{stage===0&&<p className={styles.dockHint}>Tell us what work you want included and what should stay unchanged.</p>}</>;
  return <div ref={rootRef} role="region" aria-label="Project estimator" className={styles.root} data-p5-estimator onDragOver={readOnly?event=>event.preventDefault():undefined} onDrop={readOnly?event=>event.preventDefault():undefined} data-qa-saved-preview={readOnly?'true':undefined} data-version={ESTIMATOR_VERSION} data-release={estimatorRelease().sha.slice(0,12)} data-theme={theme.mode} data-layout={layout} data-expanded={frameActive?'true':undefined} data-step={stage} aria-busy={Boolean(busy)} style={{...(estimatorThemeStyle(theme) as React.CSSProperties),'--p5-top':`${topInset}px`,'--p5-bottom':`${bottomInset}px`} as React.CSSProperties}>
    <form id={formId} className={styles.app} data-clarity-mask="true" onSubmit={submit} noValidate>
      <P5EstimatorNavigation brandName={brand.name} stepLabel={stepLabel} showBack={showBack} frameActive={frameActive} embedded={layout==='embedded'} onBack={back} backLabel={draft.step===2&&questions(draft).length?"Back to project questions":"Back to project description"} onExit={event=>{if(exitOffer.current)exitOffer.current.requestExit(exit,event.currentTarget);else exit();}} onNewProject={!readOnly&&hasProgress?()=>void switchProject():undefined} disabled={locked}/>
      {savedPreview&&<div className={styles.savedPreviewBanner}><p className={styles.notice} role="note">Synthetic QA · {savedPreview.view.label} · revision {savedPreview.view.revision}. Read-only saved result and PDF.</p></div>}
      {!readOnly&&!intakeReceipt&&!result&&<div className={styles.contactShortcut}><span>Skip the questions. Request a call.</span><button type="button" className={styles.secondary} disabled={locked} onClick={event=>exitOffer.current?.requestContact(event.currentTarget)}>Just contact me</button></div>}
      {!result&&!intakeReceipt&&<div className={styles.rail} aria-hidden="true">{STEP_LABELS.map((label,index)=><span key={label} data-state={index===draft.step?'current':index<draft.step?'done':'upcoming'}/>)}</div>}
      <p className={styles.srOnly} aria-live="polite">{stepLabel}</p>
      <div ref={threadRef} className={styles.thread} data-p5-thread><div className={styles.threadInner}>{entryLabel&&<p className={styles.notice} role="note">You selected {entryLabel} in the company finder. Review your project description and project type before sending; saved work is retained.</p>}{defaultService&&<p className={styles.notice} role="note">This page is for {readable('service',defaultService)}.{draft.answers.service!==defaultService&&draftHasUserContent(draft)?<> You are continuing your saved {draft.answers.service?readable('service',draft.answers.service):'unclassified'} project. Your current project will be kept in saved recovery if you start a separate request. <button type="button" className={styles.secondary} disabled={locked} onClick={()=>void switchProject(undefined,defaultService)}>Start a separate request</button></>:<> Your request starts with this project type; you can review and change it before sending.</>}</p>}{conflictRecovery}{collapsedWithProgress?<Message role="assistant"><div className={styles.stageHeading}><Heading tabIndex={-1} className={styles.title}>{result?'Your estimate is ready':'Continue your estimate'}</Heading><p className={styles.lead}>{result?'Your planning range and project summary are saved on this device.':`Your project is saved on this device: ${known.length} ${known.length===1?'detail':'details'}${uploadedCount?` and ${uploadedCount} ${uploadedCount===1?'file':'files'}`:''}. ${stepLabel}.`}</p></div><div className={styles.actions}><button type="button" className={styles.primary} onClick={()=>setExpanded(true)}>{result?'Open my estimate':'Continue'} <span aria-hidden="true">→</span></button></div></Message>:<>{intro}{history}{stage===0&&!busy&&!preparingFiles&&<>{pausedCard&&<Message role="assistant">{pausedCard}</Message>}{(warning||error)&&<Message role="assistant">{warningCard}{alertCard}</Message>}</>}{questionStage}{reviewStage}{intakeResultStage}{resultStage}{processingStage}{paused&&stage!==0&&!busy&&<Message role="assistant">{pausedCard}</Message>}{status&&!busy&&!preparingFiles&&!error&&<p className={styles.status} role="status">{status}</p>}</>}</div></div>
      {!collapsedWithProgress&&<div className={styles.dock}><div className={styles.dockInner}>{dock}</div></div>}
    </form>
    {!readOnly&&!intakeReceipt&&!result&&<P5ExitOffer ref={exitOffer} enabled={frameActive&&!busy} engaged={hasProgress||Boolean(draft.text.trim())||files.length>0} onLeave={exit} draft={draft}/>}
  </div>;
}
