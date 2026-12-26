import {planningSchema} from "./planning-schema.ts";
import {reservePlanSchema} from "./map-reserves-schema.ts";
import {checkPeriodPermission} from "./period-store.ts";
import {startingValues,startingPlan} from "./starting-plan.ts";
import {isDeepStrictEqual} from "node:util";
import {prepareOrigins,validOrigin} from "./scenario-origin.ts";
import {stages} from "./projects.ts";
import {budgetKinds,validPayday,type OperatingBudget} from "./cost-rules.ts";
import {z} from "zod";
import {query,transaction} from "../../../lib/db.ts";
import {cadences,defaults,kinds,type Book,type Saved} from "./model.ts";

const date=z.iso.date().min(10).refine(v=>v>="2000-01-01"&&v<="2100-12-31");
const name=z.string().trim().min(1).max(120);
const id=z.string().regex(/^[a-zA-Z0-9:-]{1,80}$/);
const cash=z.number().int().min(0).max(100_000_000_000);
const project=z.number().int().nonnegative();
const timing=z.number().int().min(0).max(1126);
const pct=z.number().min(0).max(100);
const shares=z.array(z.strictObject({
  job:project.positive(), bp:z.number().int().positive().max(10000)
})).min(1).max(100).refine(items=>items.reduce((n,s)=>n+s.bp,0)===10000&&new Set(items.map(s=>s.job)).size===items.length);
const entry=z.strictObject({id,shares:shares.optional(),principalOnly:z.boolean().optional(),label:name,date,amount:z.number().int().min(-100_000_000_000).max(100_000_000_000),job:project,kind:z.enum(kinds),repeat:z.enum(cadences),end:z.union([date,z.literal("")]),estimated:z.boolean(),included:z.boolean()}).refine(v=>(!v.shares||(!v.job&&v.amount<0))&&(!v.principalOnly||v.kind==="Debt service"&&v.job===0)&&v.amount!==0&&(!v.end||v.end>=v.date)&&((v.amount>0)===["Client payment","Financing","Other income"].includes(v.kind)));
const trialJob=z.strictObject({id,name,start:date,finish:date,collect:date,
  revenue:cash.positive(),cost:cash,office:cash
}).refine(j=>j.finish>=j.start && j.office<=j.cost && Date.parse(j.finish)-Date.parse(j.start)<=1126*86400000);
const marker=z.string().regex(/^[0-9a-f]{16}$/);
const originalTotals=z.strictObject({
  incoming:z.number().int().nonnegative(),outgoing:z.number().int().nonnegative(),closing:z.number().int(),
  low:z.number().int(),lowDate:date,zero:z.union([date,z.literal("")]),breach:z.union([date,z.literal("")]),
  timing:marker,schedule:marker
});
const origin=z.strictObject({
  start:date,end:date,sync:z.iso.datetime(),opening:z.number().int(),provisional:z.boolean(),
  when:z.enum(["First save","Later comparison"]),operating:originalTotals,alternative:originalTotals
}).refine(validOrigin);
const scenario=z.strictObject({id,name,origin:origin.optional(),...planningSchema,reservePlan:reservePlanSchema.optional(),
  overrun:pct.optional(),
  excludeKinds:z.array(z.string().trim().min(1).max(80)).max(80).optional(),
  dates:z.array(z.strictObject({job:project.positive(),start:date,finish:date}).refine(v=>v.finish>=v.start)).max(250).optional(),
  trialJobs:z.array(trialJob).max(40).optional(),entries:z.array(entry).max(300),changes:z.array(z.strictObject({id:z.string().max(140).min(1),date:z.union([date,z.literal("")]),skip:z.boolean(),amount:z.number().int().min(-100_000_000_000).max(100_000_000_000).refine(v=>v!==0).optional()})).max(500),cancel:z.array(project.positive()).max(250),include:z.array(project.positive()).max(250).optional()});
const rules=z.strictObject({minimum:cash.optional(),savingsBy:date.optional(),stretch:cash.nullable().optional(),reserve:cash.nullable(),burn:cash.nullable(),size:cash,gross:pct,sales:timing,start:timing,collection:timing,late:timing,early:timing,overrun:pct,savings:pct});
export const budgetSchema=z.strictObject({
  payYear:z.enum(["Rolling","Calendar"]).optional(),noStaffThrough:date.optional(),
  annualFuel:cash.optional(),payFrequency:z.enum(["Weekly","Monthly","Semimonthly"]).optional(),
  start:date.refine(v=>v.endsWith("-01")),payday:date,advertising:date,annual:cash,
  monthly:z.array(z.strictObject({kind:z.enum(budgetKinds),amount:cash})).length(budgetKinds.length-1)
}).refine(v=>validPayday(v) && v.payday>=v.start && v.advertising>=v.start && v.monthly.every((m,i)=>m.kind===budgetKinds[i+1]));

// An optional server-only starting plan. A saved P5 revision always wins.
export function configuredBudget(value:string|undefined):OperatingBudget|undefined{
  if(!value)return;
  const [start,payday,advertising,...money]=value.trim().split(",");
  if(money.length!==budgetKinds.length || !money.every(v=>/^\d+(?:\.\d{1,2})?$/.test(v)))return;
  const [annual,...amounts]=money.map(v=>Math.round(Number(v)*100));
  const result=budgetSchema.safeParse({start,payday,advertising,annual,monthly:amounts.map((amount,i)=>({kind:budgetKinds[i+1],amount}))});
  return result.success?result.data:undefined;
}
const signed=z.number().int().min(-100_000_000_000).max(100_000_000_000);
export const schema=z.strictObject({
  taxLinks:z.array(z.strictObject({id:z.string().min(1).max(250),label:name,date,amount:cash.positive(),hold:cash.positive(),proof:z.string().trim().min(2).max(180)})).max(100).refine(rows=>new Set(rows.map(r=>r.id)).size===rows.length).optional(),
  funds:z.array(z.strictObject({id:z.string().min(1).max(250),job:project,amount:cash.positive(),label:z.string().max(500),
    payer:z.enum(["ICCU","Client","Other"]),lead:timing.optional()})).max(600).optional(),
  verified:z.array(z.strictObject({id:name,asOf:date,balance:signed,external:signed,add:cash,subtract:cash,proof:z.string().trim().min(2).max(180)})).max(200).optional(),
  renewals:z.array(z.strictObject({key:z.string().min(1).max(400),status:z.enum(["Already included","Ended","Not applicable"]),until:date,last:z.string().min(1).max(250)})).max(300).optional(),
  budget:budgetSchema.optional(),
  decisions:z.array(z.strictObject({id:project.positive(),stage:z.enum(stages),basis:z.string().min(1).max(180)})).max(500).optional(),base:scenario,cases:z.array(scenario).max(24),rules}).refine(b=>{
  const all=[b.base,...b.cases],ids=all.flatMap(s=>[s.id,...s.entries.map(e=>e.id)]);
  if (b.base.origin || b.base.trialJobs?.length || all.some(s=>new Set(s.trialJobs?.map(j=>j.id)).size!==(s.trialJobs?.length??0)) || b.base.include?.length || new Set(b.decisions?.map(x=>x.id)).size!==(b.decisions?.length??0)) return false;
  if(all.some(s=>new Set([...s.cancel,...s.include??[]]).size!==s.cancel.length+(s.include?.length??0)))return false;
  if (all.some(s=>new Set(s.dates?.map(d=>d.job)).size!==(s.dates?.length??0))) return false;
  if (b.base.overrun || b.base.excludeKinds?.length) return false;
  return b.base.id==="base"&&!b.base.cancel.length&&new Set(ids).size===ids.length&&all.every(s=>new Set(s.changes.map(c=>c.id)).size===s.changes.length);
});
export const authorized=(user:{role:string;isActive:boolean}|null)=>!!user?.isActive&&["administrator","manager"].includes(user.role);
const filter="object_kind='cash_plan' AND object_id='company' AND action='cash_plan_saved'";
export async function initialPlan():Promise<Book>{
  const start=await startingValues();
  const book:Book=start?schema.parse(startingPlan(start)):defaults();
  if(!book.budget)book.budget=configuredBudget(process.env.P5_OPERATING_PLAN);
  return book;
}
export async function readPlan():Promise<Saved>{
  const records=await query<{id:string;book:Book;stamp:string}>(`SELECT id,next AS book,to_char(created_at AT TIME ZONE 'America/Boise','Mon DD, YYYY HH24:MI')||' · Staff '||coalesce(actor_id::text,'removed') AS stamp FROM finance_audit WHERE ${filter} ORDER BY id DESC LIMIT 10`);
  const book=records.length?schema.parse(records[0].book):await initialPlan();
  if(!book.budget)book.budget=configuredBudget(process.env.P5_OPERATING_PLAN);
  return {version:String(records[0]?.id??0),book,history:records.map(r=>String(r.id)+" · "+r.stamp)};
}
export async function planAtRevision(id:string):Promise<Book|null>{
  if(!/^[1-9][0-9]{0,18}$/.test(id))return null;
  const rows=await query<{book:unknown}>(`SELECT next AS book FROM finance_audit WHERE ${filter} AND id=$1 LIMIT 1`,[id]);
  if(!rows.length)return null;
  const prior:Book=schema.parse(rows[0].book);
  const fallback=configuredBudget(process.env.P5_OPERATING_PLAN);
  if(!prior.budget&&fallback)prior.budget=fallback;
  return prior;
}
// Append-only finance audit revisions hold the plan. No ledger or registry edits.
export async function commitPlan(actor:number,version:string,book:Book){
  const parsed=schema.safeParse(book);
  if(!parsed.success||JSON.stringify(book).length>350000)return {ok:false,error:"Check dates, values and plan limits."} as const;
  // A restored comparison must already exist for this scenario in the
  // append-only audit. Recalculate any new pair from the server's current
  // books and saved plan revision before accepting a browser preview.
  const origins=parsed.data.cases.filter(s=>s.origin).map(s=>({id:s.id,origin:s.origin}));
  const prior=await readPlan();
  if(version!==prior.version)return {ok:false,error:"The plan changed elsewhere. Reload before saving."} as const;
  if(origins.length){
    const changed=origins.filter(o=>!isDeepStrictEqual(prior.book.cases.find(s=>s.id===o.id)?.origin,o.origin));
    if(changed.length){
      const saved=await query<{id:string}>(`SELECT item->>'id' AS id FROM jsonb_array_elements($1::jsonb) AS item
        WHERE EXISTS (SELECT 1 FROM finance_audit WHERE ${filter} AND (next->'cases') @> jsonb_build_array(item))`,[JSON.stringify(changed)]);
      const fresh=new Set(changed.filter(o=>!saved.some(row=>row.id===o.id)).map(o=>o.id));
      if(fresh.size){
        const error="The comparison changed. Reload the current data before keeping a new comparison.";
        if(prior.book.cases.some(s=>s.origin&&fresh.has(s.id)))return {ok:false,error} as const;
        const {readSources}=await import("./sources.ts");
        const {committedView}=await import("./cfo.ts");
        const draft:Book={...parsed.data,cases:parsed.data.cases.map(s=>fresh.has(s.id)?{...s,origin:undefined,keepOrigin:true}:s)};
        const verified=prepareOrigins(committedView(await readSources()),prior.book,draft);
        if(!verified.ok||changed.some(o=>fresh.has(o.id)&&!isDeepStrictEqual(o.origin,verified.book.cases.find(s=>s.id===o.id)?.origin)))
          return {ok:false,error} as const;
      }
    }
  }
  return transaction(async client=>{
    await client.query("SELECT pg_advisory_xact_lock(501204, 1)");
    const prev=await client.query<{id:string}>(`SELECT id FROM finance_audit WHERE ${filter} ORDER BY id DESC LIMIT 1`);
    if(version!==String(prev.rows[0]?.id??0))return {ok:false,error:"The plan changed elsewhere. Reload before saving."} as const;
    const denied=await checkPeriodPermission(client,actor,prior.book,parsed.data);
    if(denied)return {ok:false,error:denied} as const;
    const result=await client.query<{id:string}>(`INSERT INTO finance_audit (actor_id,action,object_kind,object_id,next,reason)
      VALUES ($1,'cash_plan_saved','cash_plan','company',$2::jsonb,$3) RETURNING id`,[actor,JSON.stringify(parsed.data),"Forecast only. Replaces revision "+version]);
    return {ok:true,version:String(result.rows[0].id)} as const;
  });
}
