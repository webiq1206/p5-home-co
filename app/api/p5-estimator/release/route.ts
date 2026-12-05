import {NET_POLICY_VERSION} from "@/lib/p5/netPricingPolicy";
import {estimatorModelConfiguration} from '@/lib/p5/modelPolicy';
import {ESTIMATOR_VERSION,estimatorRelease} from '@/lib/p5/version';
import {priceBookSummary} from '@/lib/p5/priceBook';
import {sitePricing,sitePricingHealth} from '@/lib/p5/pricingReleaseClient';
import {scopeModelSetting} from '@/lib/p5/extraction';
import {readLearnedLines} from '@/lib/p5/learnedBook';
import {query} from '@/lib/p5/database';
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
export async function GET(){
  // priceBookSummary only sees a release after one has been loaded into this process.
  await sitePricing();
  const book=process.env.P5_PRICE_BOOK==='off'?{off:true}:priceBookSummary();
  const reader=scopeModelSetting();
  // bidPricingVersion stays the field name. It is the estimator formula label, not the pricing release.
  return Response.json({version:ESTIMATOR_VERSION,bidPricingVersion:NET_POLICY_VERSION,estimatorFormula:NET_POLICY_VERSION,...estimatorRelease(),policy:await policySummary(),priceBook:book,pricingRelease:sitePricingHealth(),modelPolicy:estimatorModelConfiguration(),scopeReader:{model:reader.model,source:reader.source,ignored:reader.ignored||null},learnedBookLines:(await readLearnedLines()).length},{headers:{'cache-control':'no-store'}});
}
