import {createHash} from "node:crypto";
import {z} from "zod";
import {query} from "../../../lib/db.ts";
import {day,month,defaults,type Entry,type Snapshot} from "./model.ts";
import {budgetKinds} from "./cost-rules.ts";

// Existing private P5 bucket only. The opaque file reference is also the
// integrity check. No financial values or credentials live in the bundle.
const digest="423cab410af77ea8919d337b8d93c871cfcd35c4ec5c6f3d301d96e6e9991459";
const cash=z.number().int().nonnegative().max(100_000_000_000);
const config=z.strictObject({
 salt:z.string().length(40),asOf:z.iso.date(),issued:z.iso.date(),paid:z.literal(2),cleared:z.number().int().min(0).max(2),
 each:cash.positive(),start:z.iso.date(),annual:cash,employer:cash,ads:cash,social:cash,fuel:cash,insurance:cash,
 subscriptions:cash,accounting:cash,vehicleStart:z.iso.date(),trucks:cash,commercial:cash,renewalStart:z.iso.date(),
 renewal:cash,goal:cash,contribution:z.number().min(0).max(100)
});
export type Start=z.infer<typeof config>;
let cached:Promise<Start|null>|undefined;
export function startingValues(){
 if(process.env.P5_OBJECT_STORAGE_ENABLED!=="true"||process.env.NODE_ENV==="test")return Promise.resolve(null);
 if(cached)return cached;
 cached=(async()=>{
  const [{Client},{ESTIMATOR_BUCKETS}]=await Promise.all([import("@replit/object-storage"),import("../../../../lib/p5/objectStorage.ts")]);
  const result=await new Client({bucketId:ESTIMATOR_BUCKETS["p5homeco.com"]}).downloadAsBytes("finance/start/"+digest+".json");
  if(!result.ok)throw Error("Unavailable");
  const bytes=result.value[0];
  if(createHash("sha256").update(bytes).digest("hex")!==digest)throw Error("Invalid");
  return config.parse(JSON.parse(bytes.toString("utf8")));
 })().catch(()=>{cached=undefined;return null});
 return cached;
}

// Only used before the first saved plan. Monthly allowances cover the
// ordinary company costs. The dated increases are separate, editable items.
export function startingPlan(s:Start){
 const b=defaults();
 const costs:Record<string,number>={"Payroll tax":s.employer,Advertising:s.ads,Content:s.social,
    Vehicle:Math.round(s.fuel/12),Insurance:s.insurance,Subscription:s.subscriptions,Accounting:s.accounting};
 b.budget={annualFuel:s.fuel,start:s.start,payday:day(month(s.start,1),-1),payFrequency:"Monthly",annual:s.annual,advertising:s.start,
   monthly:budgetKinds.slice(1).map(kind=>({kind,amount:costs[kind]??0}))};
 b.rules.reserve=s.goal;
 b.rules.gross=s.contribution;
 function add(id:string,label:string,date:string,amount:number,kind:Entry["kind"],included=false,end=""){
   if(amount)b.base.entries.push({id,label,job:0,date,end,repeat:"Monthly",amount:-amount,estimated:true,included,kind});
 }
 const prior=day(s.start,-1);
 add("intro-social","Social media",prior,s.social,"Content",true,prior);
 add("intro-accounting","Accounting",prior,s.accounting,"Accounting",true,prior);
 add("truck-payments","Both truck payments",s.vehicleStart,s.trucks,"Debt service");
 add("truck-cover","Commercial auto insurance",s.vehicleStart,s.commercial,"Insurance");
 add("renewal","Houzz Pro · confirm renewal",s.renewalStart,s.renewal,"Subscription");
 return b;
}

export function ownerIdentity(label:string){
 const a=/\b(?:nick|nicholas|perkins)\b/i.test(label);
 const b=/\b(?:jared|brost)\b/i.test(label);
 return a===b?null:a?"Nick":"Other owner";
}

// Only identified checking withdrawals coded to an owner draw account
// reduce this hold. An amount alone is not evidence of a match.
export async function drawPosition(s:Start,today:string,warnings:string[]):Promise<Snapshot["ownerDraw"]>{
 if(s.issued>today)return;
 const [matches,history]=await Promise.all([
  query<{id:string;who:string}>(`SELECT DISTINCT t.qbo_id AS id,
        concat_ws(' ',t.raw#>>'{EntityRef,name}',equity.name) AS who FROM qbo_txn t
     JOIN qbo_account bank ON bank.qbo_id=t.raw#>>'{AccountRef,value}' AND bank.account_type='Bank'
     JOIN qbo_account equity ON equity.qbo_id=t.raw#>>'{Line,0,AccountBasedExpenseLineDetail,AccountRef,value}'
     WHERE t.txn_type='Purchase' AND t.txn_date BETWEEN $1::date AND least($2::date,$1::date+31)
       AND (bank.sub_type='Checking' OR bank.name ILIKE '%checking%')
       AND t.total*100=$3 AND coalesce(t.raw->>'Credit','false')='false'
       AND jsonb_array_length(t.raw->'Line')=1 AND equity.account_type='Equity'
       AND lower(equity.name) ~ '(draw|distribution)' AND bank.synced_at>=t.synced_at-interval '5 minutes'`,[s.issued,today,s.each]),
  query<{n:number}>(`SELECT (next->>'count')::int AS n FROM finance_audit
       WHERE object_kind='owner_clearance' AND object_id=$1 AND action='clearance_checked' ORDER BY id DESC LIMIT 1`,[s.issued])
 ]);
 const count=history[0]?.n??s.cleared;
 const identities=matches.map(m=>ownerIdentity(m.who));
 const known=identities.filter((name):name is NonNullable<typeof name>=>!!name&&identities.filter(other=>other===name).length===1);
 const posted=matches.length<=s.paid?known.length:0;
 if(known.length!==matches.length)warnings.push("Verify the owner for each checking withdrawal in QuickBooks. An amount alone cannot identify a draw.");
 const people=matches.length?{postedOwners:posted?known:[]}:{};
 if(matches.length>s.paid)warnings.push("Too many similar withdrawals. Check each owner draw against the bank.");
 if(count<s.paid)warnings.push("Check the bank for the remaining owner draw. Do not pay it again.");
 return {...people,date:s.issued,total:s.each*s.paid,remaining:(s.paid-posted)*s.each,cleared:count*s.each};
}
