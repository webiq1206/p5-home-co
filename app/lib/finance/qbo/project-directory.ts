/** Projects are a separate Intuit permission. A company link is established
 * by the signed-in administrator, never inferred from the accounting token. */
import { query,queryOne } from "../../db.ts";
import { getFreshAccessToken,projectRead } from "./oauth.ts";
import { projectLink,storedBudget,downloadBudget,refreshBudgets } from "./project-budget.ts";

type Project={id:string;name:string;customer?:{id:string};deleted?:boolean};
type Customer={qbo_id:string;parent_qbo_id:string;display_name:string};
type Directory={nodes:Project[];pageInfo:{hasNextPage:boolean;endCursor:string|null}};
type Reference={budgetId:string;linkedEntityId:string;budgetType:string;deleted:boolean;state:string;viewSettings?:{archived?:boolean}};
const ref=/^\d{1,30}$/;
const endpoint=()=>process.env.QBO_ENV==="sandbox"?"https://qb-sandbox.api.intuit.com/graphql":"https://qb.api.intuit.com/graphql";
export async function setProjectAccess(realm:string,authorized:boolean){
 await query(`INSERT INTO qbo_report(report_key,raw,synced_at) VALUES ($1,$2::jsonb,now())
  ON CONFLICT(report_key) DO UPDATE SET raw=EXCLUDED.raw,synced_at=now()`,
   ["project-access:"+realm,JSON.stringify({authorized})]);
}
async function read<T>(realm:string,document:string,variables:Record<string,unknown>):Promise<T>{
 const token=await getFreshAccessToken();
 if(!token||token.realmId!==realm)throw Error("connection");
 const res=await projectRead(token,access=>fetch(endpoint(),{method:"POST",redirect:"error",cache:"no-store",signal:AbortSignal.timeout(15000),
  headers:{Authorization:"Bearer "+access,"Content-Type":"application/json",Accept:"application/json"},
  body:JSON.stringify({query:document,variables})}));
 if(!res.ok)throw Error("provider");
 const result=await res.json() as {data?:T;errors?:unknown[]};
 if(result.errors?.length||!result.data)throw Error("permission");
 return result.data;
}
// A name by itself is never enough. Require an exact customer and project
// name match in both directions, with explicit transaction references winning.
export function directoryPairs(jobs:Customer[],projects:Project[]){
 const same=(a:string,b:string)=>a.trim().toLowerCase()===b.trim().toLowerCase();
 const pairs:Record<string,string>={};
 for(const job of jobs){
  if(!job.display_name.trim()||!job.parent_qbo_id)continue;
  const choices=projects.filter(p=>!p.deleted&&ref.test(p.id)&&p.customer?.id===job.parent_qbo_id&&p.name&&same(p.name,job.display_name));
  if(choices.length===1&&jobs.filter(j=>j.parent_qbo_id===job.parent_qbo_id&&same(j.display_name,job.display_name)).length===1)
   pairs[job.qbo_id]=String(choices[0].id);
 }
 return pairs;
}
async function directory(realm:string){
 const projects:Project[]=[];
 let after:string|null=null;
 for(let i=0;i<100;i++){
   const data:{projectManagementProjects:Directory}=await read(realm,
    "query P5Projects($after:String){projectManagementProjects(first:50,after:$after){nodes{id name customer{id} deleted} pageInfo{hasNextPage endCursor}}}",{after});
   const page:Directory=data.projectManagementProjects;
   projects.push(...page.nodes);
   if(!page.pageInfo.hasNextPage){
     const customers=await query<Customer>("SELECT qbo_id,parent_qbo_id,display_name FROM qbo_customer WHERE active AND is_project");
     const pairs=directoryPairs(customers,projects);
     await query(`INSERT INTO qbo_report(report_key,raw,synced_at) VALUES($1,$2::jsonb,now())
       ON CONFLICT(report_key) DO UPDATE SET raw=EXCLUDED.raw,synced_at=now()`,["project-directory:"+realm,JSON.stringify({pairs,count:projects.length})]);
     return;
   }
   if(!page.pageInfo.endCursor||after===page.pageInfo.endCursor)throw Error("pagination");
   after=page.pageInfo.endCursor;
 }
 throw Error("limit");
}
// A Budget notification can refer to a company budget. Only link a verified,
// current PROJECT object to exactly one P5 job. Never replace an existing link.
async function considerBudget(realm:string,id:string){
 if(!ref.test(id))return;
 const info=await read<{businessPlanningBudget:Reference}>(realm,
  "query P5BudgetId($id:ID!){businessPlanningBudget(budgetId:$id){budgetId linkedEntityId budgetType deleted state viewSettings{archived}}}",{id});
 const b=info.businessPlanningBudget;
 if(!b||String(b.budgetId)!==id||b.budgetType!=="PROJECT"||b.deleted||b.viewSettings?.archived||b.state!=="LOCKED")return;
 const jobs=await query<{qbo_customer_id:string}>("SELECT DISTINCT qbo_customer_id FROM p5_project WHERE qbo_customer_id IS NOT NULL AND status NOT IN ('Closed','Cancelled')");
 const links=(await Promise.all(jobs.map(j=>projectLink(j.qbo_customer_id)))).filter(l=>l.realm===realm&&l.project&&l.project===String(b.linkedEntityId));
 if(links.length!==1||links[0].budget||await storedBudget(links[0]))return;
 await downloadBudget(links[0],id);
}
export async function projectTick(force=false){
 const auth=await queryOne<{realm_id:string}>(`SELECT c.realm_id FROM qbo_connection c JOIN qbo_report r
   ON r.report_key='project-access:'||c.realm_id AND r.raw->>'authorized'='true'
   WHERE c.id=1 AND c.refresh_expires_at>now()`);
 if(!auth)return;
 const realm=auth.realm_id;
 const key="project-poll:"+realm;
 const lease=await queryOne<{report_key:string}>(`INSERT INTO qbo_report(report_key,raw,synced_at) VALUES($1,'{"running":true}',now())
   ON CONFLICT(report_key) DO UPDATE SET raw=EXCLUDED.raw,synced_at=now()
   WHERE qbo_report.synced_at<now()-interval '3 minutes' OR
     (qbo_report.raw->>'running'='false' AND ($2::boolean OR qbo_report.synced_at<now()-interval '55 seconds')) RETURNING report_key`,[key,force]);
 if(!lease)return;
 let error=false;
 try{
  const recent=await queryOne("SELECT 1 FROM qbo_report WHERE report_key=$1 AND synced_at>now()-interval '15 minutes'",["project-directory:"+realm]);
  if(force||!recent)await directory(realm);
  const hints=await query<{entity_id:string}>(`SELECT entity_id FROM qbo_webhook_event e
    WHERE realm_id=$1 AND entity_name='Budget' AND received_at>now()-interval '7 days'
    AND NOT EXISTS (SELECT 1 FROM qbo_report r WHERE r.report_key='budget-event:'||e.realm_id||':'||e.entity_id AND r.synced_at>=e.received_at)
    GROUP BY entity_id ORDER BY max(received_at) DESC LIMIT 10`,[realm]);
  for(const hint of hints){
   try{
    await considerBudget(realm,hint.entity_id);
    await query(`INSERT INTO qbo_report(report_key,raw,synced_at) VALUES ($1,'{}',now())
     ON CONFLICT(report_key) DO UPDATE SET synced_at=now()`,["budget-event:"+realm+":"+hint.entity_id]);
   }catch{error=true}
  }
 }catch{error=true}
 try{const checked=await refreshBudgets();error ||= checked.failed>0}catch{error=true}
 await query("UPDATE qbo_report SET raw=$2::jsonb,synced_at=now() WHERE report_key=$1",[key,JSON.stringify({running:false,error})]);
}
export async function projectStatus(){
 return queryOne<{authorized:boolean;directory:string|null;error:boolean;event:string|null;sync:string|null}>(`
 SELECT a.raw->>'authorized'='true' AS authorized,d.synced_at AS directory,p.raw->>'error'='true' AS error,
 (SELECT max(processed_at) FROM qbo_webhook_event WHERE realm_id=c.realm_id AND error IS NULL) AS event,
 (SELECT max(finished_at) FROM qbo_sync_run WHERE status='succeeded') AS sync
 FROM qbo_connection c
 LEFT JOIN qbo_report a ON a.report_key='project-access:'||c.realm_id
 LEFT JOIN qbo_report d ON d.report_key='project-directory:'||c.realm_id
 LEFT JOIN qbo_report p ON p.report_key='project-poll:'||c.realm_id WHERE c.id=1 AND c.refresh_expires_at>now()`);
}
