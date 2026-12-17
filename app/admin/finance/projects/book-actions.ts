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

export async function checkLinkedBudgets(){
 const user=await getSessionUser();
 if(!user?.isActive||!["manager","administrator"].includes(user.role))return;
 const {projectTick}=await import("../../../lib/finance/qbo/project-directory.ts");
 await projectTick().catch(()=>console.warn("[finance] project check unavailable"));
}
