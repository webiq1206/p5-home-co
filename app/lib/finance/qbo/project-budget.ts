import {costCents} from "./cost-amount.ts";
import type {ReportWriter} from "./reports.ts";
import {query,queryOne} from "../../db.ts";
import {getFreshAccessToken,projectRead} from "./oauth.ts";
import type {BudgetItem,NativeBudget} from "../project-books.ts";

type Detail={sequenceId:string;type:string;itemId?:string;accountId?:string;description?:string;amount?:number|string|null;quantity?:number|string|null;unitCost?:number|string|null};
type Page={budgetId:string;budgetType:string;linkedEntityId:string;deleted:boolean;state:string;syncToken:string;viewSettings?:{archived?:boolean};
 budgetDetailsPaginated:{edges:{node:Detail}[];totalCount:number;pageInfo:{hasNextPage:boolean;endCursor:string|null}}};
const document=`query JobBudget($id:ID!,$page:BusinessPlanning_FetchBudgetDetailsInput){
 businessPlanningBudget(budgetId:$id){
   budgetId budgetType linkedEntityId deleted state syncToken viewSettings{archived}
   budgetDetailsPaginated(budgetDetailsInput:$page){
     edges{node{sequenceId type itemId accountId description quantity unitCost amount}}
     totalCount pageInfo{hasNextPage endCursor}
   }
 }
}`;
const identifier=/^[0-9]{1,30}$/;
const number=(n:unknown)=>costCents(n)===null?null:Number(n);
export function budgetItem(r:Detail,account?:string):BudgetItem|null{
 if(!["ITEM","ACCOUNT"].includes(r.type))return null;
 const income=["Income","Other Income"].includes(account??"");
 const spend=["Expense","Cost of Goods Sold","Other Expense"].includes(account??"");
 const amount=number(r.amount),qty=number(r.quantity),unit=number(r.unitCost);
 const cost=spend&&amount!==null?costCents(r.amount):r.type==="ITEM"&&unit!==null&&qty!==null?costCents(r.unitCost,r.quantity):null;
 return {key:"budget:"+r.sequenceId,label:r.description||"Budget line "+r.sequenceId,item:String(r.itemId??""),account:String(r.accountId??""),
 budgetQty:qty,budgetUnit:unit,cost:cost===0?null:cost,price:income&&amount!==null?costCents(r.amount):null};
}
type LinkChecks={uniqueLeaf?:boolean; currentSync?:boolean; budgetFailures?:number};
export type ProjectLink=LinkChecks & {customer:string;project:string;budget:string;realm:string;parent:string;projectsEnabled?:boolean;connected:boolean};
export async function projectLink(customer:string):Promise<ProjectLink>{
 const row=await queryOne<LinkChecks & {project:string;budget:string;realm:string;parent:string;projectsEnabled?:boolean;connected:boolean}>(`
  SELECT (c.active AND (c.is_project OR c.parent_qbo_id IS NOT NULL)
    AND NOT EXISTS(SELECT 1 FROM qbo_customer child WHERE child.parent_qbo_id=c.qbo_id)
    AND (SELECT count(*) FROM p5_project p WHERE p.qbo_customer_id=c.qbo_id)=1) AS "uniqueLeaf",
  ((s.sync_state='succeeded' AND s.started_at>=cn.connected_at AND s.finished_at>=now()-interval '4 hours')
    OR EXISTS(SELECT 1 FROM qbo_report r WHERE r.report_key='project-check:'||cn.realm_id||':'||c.qbo_id
      AND r.synced_at>=cn.connected_at AND r.synced_at>now()-interval '4 hours' AND (s.started_at IS NULL OR r.synced_at>s.started_at))) AS "currentSync",
  coalesce((s.entities->>'BudgetChecksFailed')::int,0) + CASE WHEN
    poll.raw->>'error'='true' AND poll.synced_at>=cn.connected_at
    AND (checked.synced_at IS NULL OR poll.synced_at>checked.synced_at)
    AND (poll.raw->'failedCustomers' ? c.qbo_id OR (poll.raw->>'reason'<>'budgets' AND checked.raw IS NOT NULL))
    THEN 1 ELSE 0 END AS "budgetFailures",
  a.raw->>'authorized'='true' AS "projectsEnabled",c.parent_qbo_id AS parent,cn.realm_id AS realm,cn.refresh_expires_at>now() AS connected,
  coalesce(nullif(c.raw->>'ProjectId',''),c.raw#>>'{ProjectRef,value}',source.project,CASE WHEN source.distinct_projects=0 AND directory.synced_at>=cn.connected_at AND directory.synced_at>now()-interval '36 hours' THEN directory.raw->'pairs'->>c.qbo_id END) AS project,
  coalesce(c.raw#>>'{ProjectBudgetRef,value}',c.raw#>>'{BudgetRef,value}',source.budget) AS budget
  FROM qbo_customer c LEFT JOIN qbo_connection cn ON cn.id=1
  LEFT JOIN LATERAL (SELECT status AS sync_state,started_at,finished_at,entities FROM qbo_sync_run
    ORDER BY started_at DESC,id DESC LIMIT 1) s ON true
  LEFT JOIN qbo_report poll ON poll.report_key='project-poll:'||cn.realm_id
  LEFT JOIN qbo_report checked ON checked.report_key='project-budget:'||cn.realm_id||':'||c.qbo_id
  LEFT JOIN qbo_report a ON a.report_key='project-access:'||cn.realm_id
  LEFT JOIN qbo_report directory ON directory.report_key='project-directory:'||cn.realm_id
  LEFT JOIN LATERAL (SELECT
    count(DISTINCT raw#>>'{ProjectRef,value}') AS distinct_projects,
    CASE WHEN count(DISTINCT raw#>>'{ProjectRef,value}')=1 THEN min(raw#>>'{ProjectRef,value}') END AS project,
    CASE WHEN count(DISTINCT raw#>>'{ProjectBudgetRef,value}')=1 THEN min(raw#>>'{ProjectBudgetRef,value}') END AS budget
    FROM qbo_txn WHERE customer_qbo_id=c.qbo_id AND txn_type IN ('Invoice','Estimate')) source ON true
  WHERE c.qbo_id=$1`,[customer]);
 return {customer,uniqueLeaf:row?.uniqueLeaf,currentSync:row?.currentSync,budgetFailures:row?.budgetFailures,projectsEnabled:!!row?.projectsEnabled,project:row?.project??"",budget:row?.budget??"",realm:row?.realm??"",parent:row?.parent??"",connected:!!row?.connected};
}
const key=(link:ProjectLink)=>"project-budget:"+link.realm+":"+link.customer;
export async function storedBudget(link:ProjectLink){
 if(!link.project||!link.realm)return null;
 const r=await queryOne<{raw:NativeBudget}>(`SELECT raw FROM qbo_report WHERE report_key=$1`,[key(link)]);
 return r?.raw?.project===link.project&&(!link.budget||r.raw.id===link.budget)?r.raw:null;
}
export async function downloadBudget(link:ProjectLink,id:string,save:ReportWriter=query,accountTypes?:Map<string,string>){
 if(!identifier.test(id)||!identifier.test(link.project))throw Error("link");
 const token=await getFreshAccessToken();
 if(!token||token.realmId!==link.realm)throw Error("connection");
 const url=process.env.QBO_ENV==="sandbox"?"https://qb-sandbox.api.intuit.com/graphql":"https://qb.api.intuit.com/graphql";
 const stamp=await queryOne<{start:string}>(`SELECT clock_timestamp()::text AS start FROM qbo_connection
   WHERE id=1 AND realm_id=$1 AND refresh_expires_at>now()`,[link.realm]);
 if(!stamp)throw Error("connection");
 const types=accountTypes??new Map((await query<{qbo_id:string;account_type:string}>(
  "SELECT qbo_id,account_type FROM qbo_account")).map(a=>[a.qbo_id,a.account_type]));
 const names=await query<{id:string;name:string}>(`SELECT item_qbo_id AS id,min(item_name) AS name
   FROM qbo_txn_line WHERE item_qbo_id IS NOT NULL AND item_name IS NOT NULL
   GROUP BY item_qbo_id HAVING count(DISTINCT item_name)=1`);
 const itemNames=new Map(names.map(n=>[n.id,n.name]));
 const items:BudgetItem[]=[],seen=new Set<string>();
 let after:string|null=null,version:string|undefined;
 for(let i=0;i<100;i++){
   const res=await projectRead(token,access=>fetch(url,{method:"POST",redirect:"error",cache:"no-store",signal:AbortSignal.timeout(15000),
     headers:{Authorization:"Bearer "+access,"Content-Type":"application/json",Accept:"application/json"},
     body:JSON.stringify({query:document,variables:{id,page:{first:100,after}}})}));
   if(!res.ok)throw Error(res.status===403?"permission":"provider");
   const result=await res.json() as {errors?:unknown[];data?:{businessPlanningBudget?:Page}};
   const b:Page|undefined=result.data?.businessPlanningBudget;
   if(result.errors?.length||!b)throw Error("permission");
   if(String(b.budgetId)!==id||b.budgetType!=="PROJECT"||String(b.linkedEntityId)!==link.project)throw Error("link");
   if(b.syncToken==null||i&&version!==b.syncToken)throw Error("changed");
   version=b.syncToken;
   const page:Page["budgetDetailsPaginated"]=b.budgetDetailsPaginated;
   if(!Array.isArray(page?.edges)||typeof page.pageInfo?.hasNextPage!=="boolean")throw Error("changed");
   for(const {node} of page.edges){
     if(!node.sequenceId||seen.has(node.sequenceId))throw Error("changed");
     seen.add(node.sequenceId);
     const row=budgetItem(node,types.get(String(node.accountId)));
     if(row)items.push({...row,budgetItemName:itemNames.get(row.item)});
   }
   if(!page.pageInfo.hasNextPage){
     if(page.totalCount!=null&&seen.size!==page.totalCount)throw Error("changed");
     const raw:NativeBudget={project:link.project,id,updated:new Date().toISOString(),state:b.state,archived:!!(b.deleted||b.viewSettings?.archived),items};
     // A late response must never replace a newer full pull, manual match or webhook.
     const saved=await save(`INSERT INTO qbo_report(report_key,raw,synced_at)
       SELECT $1,$2::jsonb,clock_timestamp() FROM qbo_connection
       WHERE id=1 AND realm_id=$3 AND connected_at<=$4::timestamptz AND refresh_expires_at>now()
       ON CONFLICT(report_key) DO UPDATE SET raw=EXCLUDED.raw,synced_at=EXCLUDED.synced_at
       WHERE qbo_report.synced_at<=$4::timestamptz RETURNING report_key`,
       [key(link),JSON.stringify(raw),link.realm,stamp.start]);
     if(Array.isArray(saved)&&!saved.length)throw Error("changed");
     return raw;
   }
   if(!page.pageInfo.endCursor||page.pageInfo.endCursor===after)throw Error("changed");
   after=page.pageInfo.endCursor;
 }
 throw Error("limit");
}
type IncomingLink={project:string;budget:string};
export async function refreshBudgets(save:ReportWriter=query,incoming=new Map<string,IncomingLink>(),accountTypes?:Map<string,string>){
 const jobs=await query<{qbo_customer_id:string}>("SELECT DISTINCT qbo_customer_id FROM p5_project WHERE qbo_customer_id IS NOT NULL AND status NOT IN ('Closed','Cancelled')");
 let updated=0;
 const failedCustomers:string[]=[];
 for(const customer of new Set([...jobs.map(j=>j.qbo_customer_id),...incoming.keys()])){
   try{
     const link=await projectLink(customer);
     const next=incoming.get(customer);
     if(next){
       if (next.project && next.project!==link.project)link.budget="";
       if (next.project)link.project=next.project;
       if (next.budget)link.budget=next.budget;
     }
     const prior=await storedBudget(link);
     const id=link.budget||prior?.id;
     if(id){
       if(!link.connected||!link.project)throw Error("link");
       await downloadBudget(link,id,save,accountTypes);updated++;
     }
   }catch{failedCustomers.push(customer)}
 }
 return {updated,failed:failedCustomers.length,failedCustomers};
}
