import {withQaWriteFence} from './qaOperationFence.ts';
import {hasIntakeTransferHold,TRANSFER_HOLD_MESSAGE} from './intakeTransferGuards.ts';
import {assertQaProvidersAllowed} from './qaProviderPolicy.ts';
import {ESTIMATOR_VERSION} from './version.ts';
import {MODEL_POLICY_VERSION,hasVerifiedAnalysis} from './modelPolicy.ts';
import {ANALYSIS_PASS_MS,BACKGROUND_JOB_LIMIT_MS,PRICING_PASS_MS,PROCESSING_PAUSED,ProcessingDeadlineError,remainingBudget,isProcessingDeadline} from './processingBudget.ts';
import {recordEvent,describeError} from './events.ts';
import {kickDriver} from './estimateDriver.ts';
import {isPricingPending} from './pricingProgress.ts';
import {createHash} from 'node:crypto';
import {isDeepStrictEqual} from 'node:util';
import {query} from './database.ts';
import {claimWork,writeWork,releaseWork,renewWork} from './workStore.ts';
import {DraftError,type Draft} from './store.ts';
import type {ScopeAnswers} from './scope.ts';
import type {EstimatorConfiguration} from './costBook.ts';
import type {ProcessingStatus} from './processingStatus.ts';
import {assertAnalysisMigrationSafe,assertProjectSourceCoverage,SOURCE_COVERAGE_REQUIRED} from './documentServiceClient.ts';

type Input={kind:'analysis';draft:Draft;text:string;answers:ScopeAnswers}|{kind:'pricing';draft:Draft;configuration:EstimatorConfiguration;pricingRelease?:string;pricingReleaseDigest?:string};
type PricingQueueBinding={signature:string;legacyDate?:string};
type PinnedRelease={version:string;digest:string};
type Job={input:Input;state:'queued'|'running'|'complete'|'failed';progress:string;attempts:number;result?:any;retryAt?:number;retryUnits?:boolean;createdAt:string;queuedAt?:string;processing?:ProcessingStatus;pricingQueue?:PricingQueueBinding};
type DrainResult={drained:boolean;timedOut:boolean;startedInFlight:number;remainingInFlight:number};
const runtime=globalThis as typeof globalThis & {
  p5JobTimer?:ReturnType<typeof setInterval>;
  p5JobsRunning?:boolean;
  p5JobRuns?:Map<string,Promise<void>>;
  p5JobQuiescing?:boolean;
  p5JobWakeQuiescence?:Set<()=>void>;
};
const JOBS_PER_PASS=6;
/** A pass holds its lease for this long and renews it while it runs. A lease
 * that stops renewing (the instance was paused or replaced) expires and
 * another request resumes the job from its saved stages. */
const JOB_LEASE_S=150;
const JOB_RENEW_MS=30_000;
/** How long one estimator request stays open driving a job before it replies.
 * Autoscale hosts allocate CPU while a request is in flight, so the poll
 * itself is what keeps a job moving; the reply returns early when the job
 * finishes or saves new progress. */
export const JOB_HOLD_MS=Number(process.env.P5_JOB_HOLD_MS||25_000);
const jobExpired=(job:Job)=>Date.now()-Date.parse(job.createdAt)>=BACKGROUND_JOB_LIMIT_MS;
const sleep=(ms:number)=>new Promise<void>(resolve=>{setTimeout(resolve,Math.max(0,ms));});
const runs=()=>runtime.p5JobRuns||(runtime.p5JobRuns=new Map());
/** Work keys are bound as scalar text values. Passing a JavaScript array through
 * the Drizzle SQL bridge can reach Postgres as one scalar and fail its text[]
 * parser before the completed analysis is returned to the browser. The first
 * key is the project's own checkpoint (it carries the combined status of a
 * mixed read); branch checkpoints are used only when it has no status yet. */
export function processingLookup(workKeys:string[]){
  if(!workKeys.length)throw new Error('processing-work-key-missing');
  const values=workKeys.length===1?[workKeys[0],workKeys[0]]:[...workKeys];
  return {
    statement:`SELECT payload->'processing' AS processing FROM p5_estimator_work WHERE draft_id=$1 AND work_key IN (${values.map((_,index)=>`$${index+2}`).join(',')}) AND payload->'processing' IS NOT NULL ORDER BY (work_key=$2) DESC,updated_at DESC LIMIT 1`,
    values,
  };
}
const isQuiescing=()=>runtime.p5JobQuiescing===true;
const waitForNextPass=(ms:number)=>new Promise<void>(resolve=>{
  if(isQuiescing()){resolve();return;}
  const wake=runtime.p5JobWakeQuiescence||(runtime.p5JobWakeQuiescence=new Set());
  let settled=false;
  const finish=()=>{if(settled)return;settled=true;clearTimeout(timer);wake.delete(finish);resolve();};
  const timer=setTimeout(finish,Math.max(0,ms));
  wake.add(finish);
});
const rejectQuiescedAdmission=()=>{
  if(isQuiescing())throw new DraftError('Estimator processing is temporarily draining for maintenance. Your saved work is preserved; please retry shortly.',503);
};
const analysisQueueIdentity=(input:Extract<Input,{kind:'analysis'}>)=>({engineVersion:11,kind:input.kind,id:input.draft.id,text:input.text,answers:input.answers,uploads:input.draft.uploads});
const pricingDraftIdentity=(draft:Draft)=>({draftId:draft.id,customerKey:`${draft.contact.email.trim().toLowerCase()}|${draft.contact.name.trim().toLowerCase()}`,revision:draft.revision});
const pricingQueueIdentity=(input:Extract<Input,{kind:'pricing'}>)=>({engineVersion:9,estimatorVersion:ESTIMATOR_VERSION,modelPolicy:MODEL_POLICY_VERSION,kind:input.kind,id:input.draft.id,reviewed:input.draft.reviewed,configuration:input.configuration});
const boundPricingQueueIdentity=(input:Extract<Input,{kind:'pricing'}>)=>({...pricingQueueIdentity(input),pricingIdentity:pricingDraftIdentity(input.draft)});
const backgroundKey=(identity:unknown)=>'background-v1-'+createHash('sha256').update(JSON.stringify(identity)).digest('hex');
function pricingQueueBinding(row:Record<string,unknown>,input:Extract<Input,{kind:'pricing'}>):PricingQueueBinding|null{
  const prior=row.payload as Job;
  if(prior?.input?.kind!=='pricing'||!isDeepStrictEqual(boundPricingQueueIdentity(prior.input),boundPricingQueueIdentity(input)))return null;
  if(prior.pricingQueue){
    try{
      const binding=prior.pricingQueue,saved=JSON.parse(binding.signature);
      if(!isDeepStrictEqual(saved,boundPricingQueueIdentity(input)))return null;
      const {pricingIdentity,...legacy}=saved;void pricingIdentity;
      if(binding.legacyDate!==undefined&&!/^\d{4}-\d{2}-\d{2}$/.test(binding.legacyDate))return null;
      const expected=binding.legacyDate===undefined?backgroundKey(saved):backgroundKey({...legacy,date:binding.legacyDate});
      return row.work_key===expected?binding:null;
    }catch{return null;}
  }
  const signature=JSON.stringify(boundPricingQueueIdentity(input));
  if(row.work_key===backgroundKey(boundPricingQueueIdentity(input)))return {signature};
  const started=new Date(prior.createdAt);if(!Number.isFinite(started.getTime()))return null;
  const legacyDate=started.toISOString().slice(0,10);
  return row.work_key===backgroundKey({...pricingQueueIdentity(input),date:legacyDate})?{signature,legacyDate}:null;
}
async function pricingQueueKey(input:Extract<Input,{kind:'pricing'}>,canonicalKey:string){
  // Keep a proven deployed queue in place, including its attempts and result.
  // Its saved server input must match the current revision/customer as well as
  // the entire scope/configuration. The old daily key alone did not bind them.
  const rows=await query("SELECT work_key,payload FROM p5_estimator_work WHERE draft_id=$1 AND work_key LIKE 'background-v1-%'",[input.draft.id]);
  const matches=rows.flatMap(row=>{const binding=pricingQueueBinding(row,input);return binding?[{row,binding}]:[];});
  if(matches.length>1)throw new DraftError('Multiple saved pricing ledgers match this revision. Pricing is paused for safe reconciliation; no saved work was changed.',409);
  const matched=matches[0];
  return {key:(matched?.row.work_key as string|undefined)||canonicalKey,binding:matched?.binding||{signature:JSON.stringify(boundPricingQueueIdentity(input))},needsBinding:!!matched&&!(matched.row.payload as Job).pricingQueue};
}
const matchingAnalysisRows=(rows:Record<string,any>[],canonicalKey:string)=>rows.filter(row=>{
  const prior=row.payload as Job;
  return prior?.input?.kind==='analysis'&&backgroundKey(analysisQueueIdentity(prior.input))===canonicalKey;
});
async function analysisQueueKey(input:Extract<Input,{kind:'analysis'}>,canonicalKey:string){
  // A short-lived recovery release included document-service mode/origin in the
  // background key. Those deployment settings are not job inputs: changing
  // them must not create a fresh attempt/lifetime ledger. Reuse the persisted
  // row itself: copying it would leave two runnable jobs. More than one match
  // is ambiguous and must not silently select or combine accounting ledgers.
  const rows=await query("SELECT work_key,payload FROM p5_estimator_work WHERE draft_id=$1 AND work_key LIKE 'background-v1-%'",[input.draft.id]);
  const matches=matchingAnalysisRows(rows,canonicalKey);
  if(matches.length>1)throw new DraftError('Multiple saved processing ledgers match this analysis. Processing is paused for safe reconciliation; no saved work was changed.',409);
  return (matches[0]?.work_key as string|undefined)||canonicalKey;
}
async function assertQueueUnambiguous(draftId:string,workKey:string){
  const rows=await query("SELECT work_key,payload FROM p5_estimator_work WHERE draft_id=$1 AND work_key LIKE 'background-v1-%'",[draftId]);
  const target=rows.find(row=>row.work_key===workKey)?.payload as Job|undefined;
  if(target?.input?.kind==='pricing'){
    const pricingInput=target.input;
    // Runnable rows may predate this migration and their jsonb input may
    // reorder the old hash. Never let two equivalent live ledgers run, even
    // when one saved binding cannot be verified.
    const matches=rows.filter(row=>{
      const prior=row.payload as Job;
      return prior?.input?.kind==='pricing'&&(pricingQueueBinding(row,pricingInput)||['queued','running'].includes(prior.state)&&isDeepStrictEqual(boundPricingQueueIdentity(prior.input),boundPricingQueueIdentity(pricingInput)));
    });
    if(matches.length>1)throw new DraftError('Multiple saved pricing ledgers match this revision. Pricing is paused for safe reconciliation; no saved work was changed.',409);
    return;
  }
  if(target?.input?.kind!=='analysis')return;
  const canonicalKey=backgroundKey(analysisQueueIdentity(target.input));
  if(matchingAnalysisRows(rows,canonicalKey).length>1)throw new DraftError('Multiple saved processing ledgers match this analysis. Processing is paused for safe reconciliation; no saved work was changed.',409);
}
export async function bootEstimatorWorker(){
  if(!process.env.DATABASE_URL||process.env.NEXT_PHASE==='phase-production-build')return;
  try{await (await import('./store.ts')).ensureSchema();startEstimatorWorker();}
  catch{console.error('[p5-worker] Startup database unavailable. The next estimator request will retry initialization.');}
}
/** Durable inputs/results live in SQL. Timers only wake work; a process restart
 * never loses the queue. Neither worker kind creates delivery/CRM records.
 * A job keeps running past one browser wait: the visitor sees saved progress
 * and continues, and only repeated provider failures or the job lifetime stop it.
 * Every request that asks about a job also drives it (see JOB_HOLD_MS), so
 * progress does not depend on CPU being available between requests.
 */
/** Use the persisted input read by the worker. PostgreSQL jsonb reorders object
 * keys, so hashing the request's original objects can miss its live checkpoint.
 * Preserve existing keys and paid replies; only the status lookup changes. */
export async function jobProgressWorkKeys(job:Pick<Job,'input'|'createdAt'>){
  const input=job.input;
  if(input.kind==='analysis')return (await import('./analysisWork.ts')).analysisProgressWorkKeys(input.draft,input.text,input.answers);
  const identity=pricingDraftIdentity(input.draft);
  return [(await (await import('./pricingWork.ts')).pricingWorkSnapshot(input.draft.id,input.draft.reviewed!,input.configuration,new Date(job.createdAt),identity)).workKey];
}
export class PricingReleasePinError extends Error{
  constructor(message:string){super(message);this.name='PricingReleasePinError';}
}
/**
 * A pricing job queued before jobs recorded their release has no pricingRelease.
 * Owner rule (Jared, 29 December 2026): it must not be priced silently on a
 * release published after it was queued. Pin it to the release that was active
 * when it was queued, by version and digest. A missing timestamp, a failed
 * history read, or an incomplete receipt fails the job. The compiled baseline
 * is used only when history shows nothing had been published yet.
 */
export async function releaseActiveWhenQueued(queuedAt:string):Promise<PinnedRelease>{
  const {baselinePricing}=await import('./pricingReleaseScope.ts');
  const {validPricingDigest,validPricingVersion}=await import('./pricingRelease.ts');
  const at=new Date(queuedAt);
  if(!Number.isFinite(at.getTime()))throw new PricingReleasePinError('The queued pricing job has no valid enqueue time, so its pricing release cannot be determined.');
  let rows:{version?:string;digest?:string}[];
  try{
    rows=await query("SELECT version, digest FROM p5_pricing_release_activation WHERE activated_at <= $1 ORDER BY generation DESC LIMIT 1",[at.toISOString()]);
  }catch(error){
    // The release tables are not on this database yet: nothing has been published, so the compiled baseline is the release.
    if((error as {code?:string})?.code==='42P01'){
      const baseline=baselinePricing();
      return {version:baseline.version,digest:baseline.digest};
    }
    throw new PricingReleasePinError('The pricing release history could not be read, so this queued job was not priced.');
  }
  if(!rows[0]){
    const baseline=baselinePricing();
    return {version:baseline.version,digest:baseline.digest};
  }
  if(!validPricingVersion(rows[0].version)||!validPricingDigest(rows[0].digest)){
    throw new PricingReleasePinError('The pricing release active when this job was queued could not be verified.');
  }
  return {version:rows[0].version!,digest:rows[0].digest!};
}
async function pinPricingRelease(input:Extract<Input,{kind:'pricing'}>,queuedAt:string):Promise<PinnedRelease>{
  if(input.pricingRelease&&input.pricingReleaseDigest){
    const {validPricingDigest,validPricingVersion}=await import('./pricingRelease.ts');
    if(!validPricingVersion(input.pricingRelease)||!validPricingDigest(input.pricingReleaseDigest)){
      throw new PricingReleasePinError('The pricing release recorded on this queued job could not be verified.');
    }
    return {version:input.pricingRelease,digest:input.pricingReleaseDigest};
  }
  if(input.pricingRelease&&!input.pricingReleaseDigest){
    const {baselinePricing}=await import('./pricingReleaseScope.ts');
    const baseline=baselinePricing();
    if(input.pricingRelease===baseline.version)return {version:baseline.version,digest:baseline.digest};
    try{
      const rows=await query("SELECT version, digest FROM p5_pricing_release_activation WHERE version=$1 AND action='publish' ORDER BY generation DESC LIMIT 1",[input.pricingRelease]);
      if(rows[0]?.digest)return {version:rows[0].version,digest:rows[0].digest};
    }catch(error){
      if((error as {code?:string})?.code!=='42P01')throw new PricingReleasePinError('The pricing release history could not be read, so this queued job was not priced.');
    }
    throw new PricingReleasePinError('The pricing release recorded on this queued job could not be verified.');
  }
  return releaseActiveWhenQueued(queuedAt);
}

export async function queuedJob(input:Input,retry=false,holdMs=JOB_HOLD_MS){
  // A quiescing process admits neither new rows nor explicit retries. This is
  // deliberately checked before validation that can call a provider.
  rejectQuiescedAdmission();
  if(SOURCE_COVERAGE_REQUIRED&&input.kind==='pricing')assertProjectSourceCoverage(input.draft.reviewed?.uploads||input.draft.uploads,input.draft.reviewed?.extraction);
  if(await hasIntakeTransferHold(input.draft.id,query))throw new DraftError(TRANSFER_HOLD_MESSAGE,409);
  await assertQaProvidersAllowed(input.draft.id);
  if(input.kind==='analysis'&&input.draft.uploads.length)await assertAnalysisMigrationSafe(input.draft,input.text,input.answers,(await import('./analysisWork.ts')).analysisWorkKey(input.draft,input.text,input.answers));
  rejectQuiescedAdmission();
  // Analysis keeps its deployed identity and attempt accounting. Pricing must
  // follow the release, just like its inner checkpoint: otherwise a completed
  // no-range result from an older engine prevents deployed fixes from running.
  const canonicalKey=backgroundKey(input.kind==='analysis'?analysisQueueIdentity(input):boundPricingQueueIdentity(input));
  const pricingQueue=input.kind==='pricing'?await pricingQueueKey(input,canonicalKey):null;
  const key=input.kind==='analysis'?await analysisQueueKey(input,canonicalKey):pricingQueue!.key;
  rejectQuiescedAdmission();
  const queuedAt=new Date().toISOString();
  let pinnedInput=input;
  if(input.kind==='pricing'){
    const pin=await pinPricingRelease(input,queuedAt);
    pinnedInput={...input,pricingRelease:pin.version,pricingReleaseDigest:pin.digest};
  }
  const initial:Job={input:pinnedInput,state:'queued',progress:input.kind==='analysis'?(input.draft.uploads.length?'Your project files are saved and queued for review.':'Your project details are saved and queued for review.'):'Your scope is queued for pricing.',attempts:0,createdAt:queuedAt,queuedAt,...(pricingQueue?{pricingQueue:pricingQueue.binding}:{})};
  await withQaWriteFence(input.draft.id,()=>query('INSERT INTO p5_estimator_work(draft_id,work_key,payload) VALUES($1,$2,$3::jsonb) ON CONFLICT DO NOTHING',[input.draft.id,key,JSON.stringify(initial)]));
  rejectQuiescedAdmission();
  if(retry||pricingQueue?.needsBinding){
    const lease=await claimWork(input.draft.id,key,initial,30);
    if(lease){const previous=lease.payload as Job;try{
      rejectQuiescedAdmission();
      const stale=previous.state!=='complete'&&jobExpired(previous);
      const rereadRequested=previous.state==='complete'&&input.kind==='analysis'&&(!hasVerifiedAnalysis(previous.result?.analysis)||previous.result?.analysis?.extraction?.reviewNotes?.length);
      // A caught parser failure is stored as a completed job with no range.
      // Explicit Retry must re-run validation of its saved stages after a fix,
      // while a successful estimate and genuine scope holds stay untouched.
      const formatRetry=input.kind==='pricing'&&previous.state==='complete'&&!previous.result?.customer?.range&&
        previous.result?.internal?.scopePricing?.issues?.some((issue:unknown)=>typeof issue==='string'&&/^Automatic pricing did not complete: (?:ZodError|SyntaxError):/.test(issue));
      // Persist the verified original signature/date before a retry changes
      // createdAt. Subsequent polls and worker guards use this immutable proof.
      if(pricingQueue&&!previous.pricingQueue)previous.pricingQueue=pricingQueue.binding;
      if(!previous.queuedAt)previous.queuedAt=previous.createdAt;
      if(previous.input.kind==='pricing'&&(!previous.input.pricingRelease||!previous.input.pricingReleaseDigest)){
        const pin=await pinPricingRelease(previous.input,previous.queuedAt);
        previous.input={...previous.input,pricingRelease:pin.version,pricingReleaseDigest:pin.digest};
      }
      if(retry&&(previous.state==='failed'||stale||rereadRequested||formatRetry)){previous.state='queued';previous.attempts=0;previous.retryAt=0;previous.retryUnits=true;previous.createdAt=new Date().toISOString();delete previous.result;}
      await writeWork(input.draft.id,key,lease.token,previous);
    }finally{await releaseWork(input.draft.id,key,lease.token);}}
  }
  startEstimatorWorker();
  if(holdMs>0)await driveJob(input.draft.id,key,holdMs);else void ensureRunning(input.draft.id,key);
  const [row]=await query('SELECT payload FROM p5_estimator_work WHERE draft_id=$1 AND work_key=$2',[input.draft.id,key]);
  const job=row.payload as Job;
  if(job.state==='complete'&&input.kind==='analysis'&&!hasVerifiedAnalysis(job.result?.analysis))throw new DraftError('This saved analysis predates the current document-reading checks. Your files are preserved. Use Retry to verify the project with the required GPT-4.1 model and current source evidence.',422);
  if(SOURCE_COVERAGE_REQUIRED&&job.state==='complete'&&input.kind==='analysis'&&input.draft.uploads.length){
    const extraction=job.result?.analysis?.extraction;
    if(!extraction)throw new DraftError('Saved analysis result is missing; your files are preserved. Please retry.',503);
    assertProjectSourceCoverage(input.draft.uploads,extraction);
  }
  if(job.state!=='complete'&&job.state!=='failed'&&jobExpired(job)){job.state='failed';job.progress=PROCESSING_PAUSED;}
  if(job.state!=='complete'&&job.state!=='failed'){
    const workKeys=await jobProgressWorkKeys(job);
    const lookup=processingLookup(workKeys);
    const [detail]=await query(lookup.statement,[input.draft.id,...lookup.values]);
    if(detail?.processing){job.processing={...detail.processing,startedAt:job.createdAt};job.progress=job.processing!.message;}
  }
  if(job.state==='failed'||job.retryAt&&job.retryAt>Date.now()+2000)job.processing={...job.processing,phase:'retrying',message:job.progress,startedAt:job.createdAt,updatedAt:new Date().toISOString()};
  // Close the request-side insertion race as well: an older deployment could
  // have written a second configuration-bound key while this request ran.
  await assertQueueUnambiguous(input.draft.id,key);
  return job;
}
export function startEstimatorWorker(){
  if(runtime.p5JobTimer||!process.env.DATABASE_URL||isQuiescing())return;
  runtime.p5JobTimer=setInterval(()=>{void drainEstimatorJobs();kickDriver('worker-heartbeat');},15000);
  runtime.p5JobTimer.unref?.();
  void drainEstimatorJobs();
  kickDriver('worker-start');
}
/** Refuse new request, timer, and retry-loop admissions in this process.
 * Existing provider passes are not cancelled: each is allowed to persist its
 * normal checkpoint and release its lease. No durable job fields are changed. */
export function stopEstimatorWorker(){
  runtime.p5JobQuiescing=true;
  if(runtime.p5JobTimer){clearInterval(runtime.p5JobTimer);delete runtime.p5JobTimer;}
  for(const wake of runtime.p5JobWakeQuiescence||[])wake();
}
/** Explicitly reopen a process that was quiesced without terminating. Intended
 * for an operator aborting a drain; persisted checkpoints resume normally. */
export function resumeEstimatorWorker(){
  runtime.p5JobQuiescing=false;
  startEstimatorWorker();
}
/** Quiesce and wait, up to timeoutMs, for passes already in flight to save
 * their checkpoints. A timeout is reported truthfully and does not reset a
 * budget, attempt count, retry time, lease, or ledger. */
export async function drainEstimatorWorker(timeoutMs=30_000):Promise<DrainResult>{
  stopEstimatorWorker();
  const active=[...runs().values()];
  const startedInFlight=active.length;
  if(active.length){
    const settled=Promise.allSettled(active);
    if(timeoutMs>0)await Promise.race([settled,sleep(timeoutMs)]);
  }
  const remainingInFlight=runs().size;
  return {drained:remainingInFlight===0,timedOut:remainingInFlight!==0,startedInFlight,remainingInFlight};
}
/** Start (or join) the in-process run of one job. The run continues after the
 * request that started it replies; later requests join it and wait. */
function ensureRunning(draftId:string,workKey:string){
  if(isQuiescing())return Promise.resolve();
  const id=draftId+'/'+workKey;
  let run=runs().get(id);
  if(!run){
    run=runJob(draftId,workKey).catch(()=>{}).finally(()=>{if(runs().get(id)===run)runs().delete(id);});
    runs().set(id,run);
  }
  return run;
}
/** Keep this request open while the job runs, replying as soon as the job
 * finishes, saves new progress, or the hold elapses. */
async function driveJob(draftId:string,workKey:string,holdMs:number){
  const run=ensureRunning(draftId,workKey);
  const until=Date.now()+holdMs;
  const stamp=async()=>{const [row]=await query('SELECT max(updated_at)::text AS stamp FROM p5_estimator_work WHERE draft_id=$1',[draftId]).catch(()=>[{stamp:''}]);return String(row?.stamp||'');};
  const before=await stamp();
  let settled=false;const done=run.then(()=>{settled=true;});
  while(!settled&&Date.now()<until){
    await Promise.race([done,sleep(Math.min(2000,until-Date.now()))]);
    if(settled||Date.now()>=until)break;
    if(await stamp()!==before)break;
  }
}
/** Run passes until the job completes, fails, expires, or another instance holds it. */
async function runJob(draftId:string,workKey:string){
  await assertQueueUnambiguous(draftId,workKey);
  for(let pass=0;pass<400;pass++){
    if(isQuiescing())return;
    const next=await runPass(draftId,workKey);
    if(next===null||isQuiescing())return;
    await waitForNextPass(next);
  }
}
/** One bounded pass over a job. Returns the delay before the next pass, or
 * null when nothing further should run here. */
async function runPass(draftId:string,workKey:string):Promise<number|null>{
  if(await hasIntakeTransferHold(draftId,query))return null;
  await assertQaProvidersAllowed(draftId);
  await assertQueueUnambiguous(draftId,workKey);
  const lease=await claimWork(draftId,workKey,{},JOB_LEASE_S);if(!lease)return null;
  if(isQuiescing()){await releaseWork(draftId,workKey,lease.token);return null;}
  try{await assertQueueUnambiguous(draftId,workKey);}
  catch(error){await releaseWork(draftId,workKey,lease.token);throw error;}
  const job=lease.payload as Job;
  if(!job.input||job.state==='complete'||job.state==='failed'){await releaseWork(draftId,workKey,lease.token);return null;}
  if(job.retryAt&&job.retryAt>Date.now()){const wait=job.retryAt-Date.now();await releaseWork(draftId,workKey,lease.token);return Math.min(wait,60_000);}
  const renew=setInterval(()=>{void renewWork(draftId,workKey,lease.token,JOB_LEASE_S).catch(()=>{});},JOB_RENEW_MS);renew.unref?.();
  let again:number|null=null;
  try{
    // Each pass is bounded so progress is checkpointed and visible within
    // a browser wait; the job itself continues until it completes.
    const deadline=Math.min(Date.now()+(job.input.kind==='pricing'?PRICING_PASS_MS:ANALYSIS_PASS_MS),Date.parse(job.createdAt)+BACKGROUND_JOB_LIMIT_MS);
    remainingBudget(deadline);
    job.state='running';await writeWork(draftId,workKey,lease.token,job);
    if(job.input.kind==='analysis'){
      const {advanceAnalysis}=await import('./analysisWork.ts');
      const step=await advanceAnalysis(job.input.draft,job.input.text,job.input.answers,fetch,job.retryUnits,deadline);job.retryUnits=false;
      if(step.pending){job.progress=step.progress;job.retryAt=Date.now()+(step.retryAfterMs||0);again=step.retryAfterMs||0;}
      else{job.result=step;job.state='complete';job.progress=job.input.draft.uploads.length?'Source review finished. Review the page coverage and any unreadable content.':'Project review finished. Review your scope and any missing details.';}
    }else{
      const {priceSavedScope}=await import('./pricingWork.ts');
      try{const identity=pricingDraftIdentity(job.input.draft),input=job.input;const {withSitePricing}=await import('./pricingReleaseClient.ts');
        // Finish under the approved release the job was queued with, so its rate card and rules agree.
        const queuedAt=job.queuedAt||job.createdAt;job.queuedAt=queuedAt;
        const pin=await pinPricingRelease(input,queuedAt);
        job.input={...input,pricingRelease:pin.version,pricingReleaseDigest:pin.digest};
        job.result=await withSitePricing(()=>priceSavedScope(input.draft.id,input.draft.reviewed!,input.configuration,new Date(queuedAt),deadline,identity),pin.version,pin.digest);job.state='complete';job.progress='Pricing calculation saved.';}
      catch(error){
        if(!isPricingPending(error))throw error;
        if(error.fatal){job.state='failed';job.progress=error.message;job.attempts=3;again=null;console.error(`[p5-worker] pricing stopped: ${error.message}`);void recordEvent({draftId,estimator:job.input.draft.answers?.service||null,kind:'pricing',stage:'job',code:'fatal',message:error.message,outcome:'failed'});}
        else if(typeof error.retryAfterMs!=='number')throw error;
        else{job.progress=error.message;job.retryAt=Date.now()+error.retryAfterMs;again=error.retryAfterMs;}
      }
    }
    job.attempts=0;
  }catch(error){
    if(isProcessingDeadline(error)&&!jobExpired(job)){
      // The pass ran out of time, not the work. Saved stages resume on the next pass.
      job.progress='Continuing where the previous step stopped. Completed work is saved.';job.retryAt=Date.now()+250;again=250;
    }else if(error instanceof PricingReleasePinError){
      job.state='failed';job.attempts=3;job.progress=error.message;delete job.retryAt;again=null;
      console.error(`[p5-worker] pricing stopped: ${error.message}`);
      void recordEvent({draftId,estimator:job.input.draft.answers?.service||null,kind:job.input.kind,stage:'job',code:'pricing-release-pin',message:error.message,outcome:'failed'});
    }else if(job.input.kind==='analysis'&&error instanceof DraftError&&error.status===422){
      // The reader already exhausted its per-page attempts. Preserve the
      // actionable source/page message and wait for an explicit customer retry.
      job.state='failed';job.attempts=3;job.progress=error.message;delete job.retryAt;again=null;
      void recordEvent({draftId,estimator:job.input.draft.answers?.service||null,kind:'analysis',stage:'job-pass',status:422,code:'incomplete-source',message:error.message,outcome:'failed'});
    }else{
      job.attempts++;job.retryAt=Date.now()+Math.min(60000,job.attempts*10000);
      job.state=job.attempts>=3?'failed':'queued';
      job.progress=job.state==='failed'?'Processing paused after repeated failures. Completed work is saved. Use Retry to resume.':'An interrupted processing step will retry automatically; completed work is saved.';
      again=job.state==='failed'?null:job.retryAt-Date.now();
      console.error(`[p5-worker] ${job.input.kind} pass failed (attempt ${job.attempts}): ${error instanceof Error?error.message:String(error)}`);
      const detail=describeError(error);
      void recordEvent({draftId,estimator:job.input.draft.answers?.service||null,kind:job.input.kind,stage:'job-pass',code:detail.code,status:detail.status,message:detail.message,attempt:job.attempts,outcome:job.state==='failed'?'failed':'retry'});
    }
  }finally{
    clearInterval(renew);
    if(job.state!=='complete'&&jobExpired(job)){job.state='failed';job.progress=PROCESSING_PAUSED;delete job.retryAt;again=null;void recordEvent({draftId,estimator:job.input.draft.answers?.service||null,kind:job.input.kind,stage:'job',code:'expired',message:'Job lifetime exceeded before completion.',outcome:'failed'});}
    try{await writeWork(draftId,workKey,lease.token,job);}catch{again=null;}
    await releaseWork(draftId,workKey,lease.token);
  }
  return again;
}
/** Timer-driven sweep for jobs nobody is asking about (a closed tab). Each
 * job it finds runs the same in-process loop that requests join. */
export async function drainEstimatorJobs(){
  if(runtime.p5JobsRunning||isQuiescing())return;runtime.p5JobsRunning=true;
  try{
    const rows=await query("SELECT draft_id,work_key FROM p5_estimator_work WHERE work_key LIKE 'background-v1-%' AND payload->>'state' IN ('queued','running') AND (lease_until IS NULL OR lease_until<now()) ORDER BY updated_at LIMIT $1",[JOBS_PER_PASS]);
    if(!isQuiescing())await Promise.all(rows.map(row=>ensureRunning(row.draft_id,row.work_key)));
  }catch{console.error('[p5-worker] Queue temporarily unavailable; persisted jobs will resume.');}
  finally{runtime.p5JobsRunning=false;}
}
