import {NET_POLICY_VERSION} from "@/lib/p5/netPricingPolicy";
import {estimatorModelConfiguration} from '@/lib/p5/modelPolicy';
import {ESTIMATOR_VERSION,estimatorRelease} from '@/lib/p5/version';
import {priceBookSummary} from '@/lib/p5/priceBook';
import {scopeModelSetting} from '@/lib/p5/extraction';
import {readLearnedLines} from '@/lib/p5/learnedBook';
import {query} from '@/lib/p5/database';
import {sitePricing,sitePricingHealth} from '@/lib/p5/pricingReleaseClient';
import {baselinePricing} from '@/lib/p5/pricingReleaseScope';
import {runPricingProbe} from '@/lib/p5/pricingProbe';
import {timingSafeEqual} from 'node:crypto';
export const runtime='nodejs';
export const dynamic='force-dynamic';
/** Counts only: which pricing data this deployment holds. No rates, amounts or names. */
async function policySummary(){
  try{
    const [row]=await query("SELECT version,updated_at,payload FROM p5_estimator_policy WHERE id='current'");
    if(!row)return {present:false};
    const payload=row.payload||{};
    return {present:true,version:row.version,updatedAt:row.updated_at,planningRates:Array.isArray(payload.planningCatalog?.rates)?payload.planningCatalog.rates.length:0,planningVersion:payload.planningCatalog?.version||null,costBooks:(payload.costBooks||[]).map((book:{service?:string;mode?:string;rules?:unknown[]})=>`${book.service}:${book.mode||'rules'}:${Array.isArray(book.rules)?book.rules.length:0}`)};
  }catch{return {present:null};}
}
/** The caller holds the pricing release token: the only caller shown the probe's figures. */
function holdsReleaseToken(request:Request):boolean{
  const expected=process.env.P5_PRICING_RELEASE_TOKEN?.trim();
  const provided=/^Bearer\s+(.+)$/i.exec(request.headers.get('authorization')??'')?.[1]??'';
  if(!expected||expected.length<24||!provided)return false;
  const a=Buffer.from(provided),b=Buffer.from(expected);
  return a.length===b.length&&timingSafeEqual(a,b);
}
/** Which approved pricing release this deployment prices from right now, and a hash of a fixed
 * set of calculations made with it. Labels and hashes only: no rate, cost or target. The figures
 * behind the hash go only to a caller holding the pricing release token. */
async function pricingReleaseSummary(detail:boolean){
  try{
    const release=await sitePricing(),health=sitePricingHealth(),base=baselinePricing(),probe=runPricingProbe(release);
    return {version:release.version,digest:release.digest,source:release.source,generation:release.generation??null,
      baseline:{version:base.version,digest:base.digest},switchedOff:process.env.P5_PRICING_RELEASE==='off',
      tokenConfigured:Boolean(process.env.P5_PRICING_RELEASE_TOKEN?.trim()),
      lastVerified:health.lastVerified,lastProblem:health.lastProblem?{at:health.lastProblem.at}:null,checkedAt:new Date().toISOString(),
      probe:{version:probe.probeVersion,cases:probe.cases,digest:probe.digest,missing:probe.missing.length,...(detail?{lines:probe.lines,missingCodes:probe.missing,problem:health.lastProblem?.message??null}:{})}};
  }catch(error){console.error('[pricing-release] release summary failed:',(error as Error).message);return {error:'unavailable'};}
}
export async function GET(request:Request){
  const book=process.env.P5_PRICE_BOOK==='off'?{off:true}:priceBookSummary();
  const reader=scopeModelSetting();
  const detail=new URL(request.url).searchParams.get('probe')==='detail'&&holdsReleaseToken(request);
  return Response.json({version:ESTIMATOR_VERSION,bidPricingVersion:NET_POLICY_VERSION,...estimatorRelease(),policy:await policySummary(),priceBook:book,pricingRelease:await pricingReleaseSummary(detail),modelPolicy:estimatorModelConfiguration(),scopeReader:{model:reader.model,source:reader.source,ignored:reader.ignored||null},learnedBookLines:(await readLearnedLines()).length},{headers:{'cache-control':'no-store'}});
}
