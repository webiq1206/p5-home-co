"use server";

import { revalidatePath } from "next/cache";
import { validService, type Origin } from "./guide.ts";
import { walkthrough } from "./records.ts";

export async function saveWalkthrough(origin:Origin, _previous:string, form:FormData):Promise<string> {
  const value=(k:string)=>String(form.get(k)??"").trim();
  const service=value("service");
  try{
    await walkthrough(origin,{
      houzz:value("houzz"),version:Number(value("revision")), action:value("action"), owner:value("owner"), due:value("due"),
      evidence:value("evidence"), checks:form.getAll("check").map(String),
      options:validService(service)?{service,design:form.has("design"),permits:form.has("permits"),complex:form.has("complex")}:null,
    });
  } catch(error){
    const key=error instanceof Error?error.message:"";
    if(key==="missing")return "Complete every check and add an evidence reference before advancing.";
    if(key==="stale")return "This record changed. Reload to review the saved version before continuing.";
    if(key==="fields")return "Check the service, responsible person, date, Houzz project number and note length.";
    return "Could not save. Check access and scope links, then reload before retrying.";
  }
  revalidatePath(origin.kind==="job"?"/admin/finance/projects/"+origin.id:"/admin/lead/"+origin.id);
  return "";
}
