"use server";
import {getSessionUser} from "../../../lib/auth.ts";
import {refreshProject} from "../../../lib/finance/qbo/project-refresh.ts";
import {revalidatePath} from "next/cache";

export async function checkJob(id:number,budgetOnly:boolean,budgetId:string){
 const u=await getSessionUser();
 if(!u||!u.isActive||!["manager","administrator"].includes(u.role)||(budgetOnly&&u.role!=="administrator"))
  return "Sign in with the required Finance access.";
 if(!Number.isSafeInteger(id)||id<=0||typeof budgetOnly!=="boolean"||typeof budgetId!=="string"||
    (budgetOnly?!/^[0-9]{1,30}$/.test(budgetId):budgetId!==""))return "Check the job or budget ID.";
 try{
   const {count,budget}=await refreshProject(id,budgetId,budgetOnly);
   for(const path of ["/admin/finance/projects","/admin/finance/projects/"+id,"/admin/finance/cash-forecast"])revalidatePath(path);
   return budgetOnly?budget:count+" transaction records checked. "+budget;
 }catch(e){
   const reason=e instanceof Error?e.message:"";
   if(reason==="recent")return "Just checked. Wait a minute before checking again.";
   if(reason==="link")return "This budget could not be matched to the QuickBooks project. No budget was replaced.";
   if(reason==="connection")return "Check the QuickBooks connection in Finance settings.";
   if(reason==="permission")return "QuickBooks could not return this budget. Check the ID and Projects permission.";
   return "Could not finish the check. Review the last successful update before relying on these figures.";
 }
}

export async function verifyProjectAccess(){
 const user=await getSessionUser();
 if(!user?.isActive||user.role!=="administrator")return "Administrator access required.";
 const {projectTick,projectStatus}=await import("../../../lib/finance/qbo/project-directory.ts");
 await projectTick(true,"admin");
 const state=await projectStatus();
 revalidatePath("/admin/finance/projects");
 if(!state)return "Check the Accounting connection in Finance settings.";
 if(state.running)return "A check is already running. This page will update shortly.";
 if(state.reason==="budgets")return "Project list verified. Check the individual budget links.";
 if(state.reason==="scope"||state.reason==="restricted")return "Intuit declined access. Review P5’s app permissions before signing in again.";
 if(state.error||!state.authorized)return "Project list unavailable. Review the connection details.";
 return "Projects verified. The existing connection works.";
}

export async function checkLinkedBudgets(){
 const user=await getSessionUser();
 if(!user?.isActive||!["manager","administrator"].includes(user.role))return false;
 const {projectTick,projectStatus}=await import("../../../lib/finance/qbo/project-directory.ts");
 try{
   await projectTick();
   const state=await projectStatus();
   return !!state&&!state.error;
 }catch{return false}
}

/** Save a P5-only classification for one ambiguous line. No QBO writes. */
export async function saveJobMatch(id:number,source:string,target:string,version:string){
 const user=await getSessionUser();
 if(!user?.isActive||user.role!=="administrator")return "Administrator access required.";
 if(!Number.isSafeInteger(id)||id<=0||typeof source!=="string"||typeof target!=="string"||
   !/^[0-9a-f]{64}$/.test(source)||target.length>64||typeof version!=="string")return "Check the selected line.";
 const {loadProject}=await import("../../../lib/finance/dashboard.ts");
 const {loadFinanceSettings}=await import("../../../lib/finance/settings.ts");
 const {transaction}=await import("../../../lib/db.ts");
 const {projectLink}=await import("../../../lib/finance/qbo/project-budget.ts");
 const job=await loadProject(id,await loadFinanceSettings()),b=job?.books;
 if(!job?.head.qboCustomerId||!b?.connected||b.mapVersion!==version||
    !b.review.some(v=>v.key===source)||target&&!b.targets.some(t=>t.key===target))
   return "The job changed. Refresh and choose the line again.";
 const link=await projectLink(job.head.qboCustomerId);
 if(!link.realm||!link.connected)return "Check the QuickBooks connection.";
 const object=[link.realm,link.customer,id].join(":");
 const saved=await transaction(async client=>{
   await client.query("SELECT pg_advisory_xact_lock(hashtext($1))",["job-matches:"+object]);
   const {rows}=await client.query("SELECT id::text,next FROM finance_audit WHERE object_kind='job_line_matches' AND object_id=$1 ORDER BY id DESC LIMIT 1",[object]);
   if((rows[0]?.id??"0")!==version)return false;
   const current=Object.fromEntries(b.review.filter(v=>v.target).map(v=>[v.key,v.target]));
   if(target)current[source]=target;else delete current[source];
   await client.query(`INSERT INTO finance_audit(actor_id,action,object_kind,object_id,previous,next,reason)
    VALUES($1,'job_line_match','job_line_matches',$2,$3::jsonb,$4::jsonb,$5)`,
    [user.id,object,JSON.stringify(rows[0]?.next??{}),JSON.stringify(current),target?"Assign QuickBooks line in P5":"Undo line match"]);
   return true;
 });
 revalidatePath("/admin/finance/projects/"+id);
 return saved?(target?"Match saved in P5.":"Match removed."):"Someone updated this job. Review the latest matches.";
}
