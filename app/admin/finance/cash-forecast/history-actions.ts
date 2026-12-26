"use server";
import {getSessionUser} from "../../../lib/auth.ts";
import {authorized} from "./store.ts";
import {monthHistory,type PeriodChange} from "./period-store.ts";
import {privatePlans,type PrivateRequest} from "./private-store.ts";

export async function reviewMonth(selected?:string,edit?:PeriodChange){
  const user=await getSessionUser();
  if(!user||!authorized(user)||edit&&user.role!=="administrator")return null;
  try{
    const {readSources}=await import("./sources.ts");
    const d=await readSources();
    return await monthHistory(user.id,d,selected,edit);
  }catch{return null}
}

export async function managePrivatePlans(request:PrivateRequest){
  const user=await getSessionUser();
  if(!user||!authorized(user))return null;
  try{return await privatePlans(user.id,request)}
  catch{return null}
}
