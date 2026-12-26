"use server";
import {getSessionUser} from "../../../lib/auth.ts";
import {authorized} from "./store.ts";
import {ledgerFor,logFeed,logStatement,reportChecked} from "./statement-store.ts";
import {revalidatePath} from "next/cache";
export async function readPosted(input:unknown){
 const user=await getSessionUser();
 if(!authorized(user))return null;
 try{return await ledgerFor(input)}catch{return null}
}
export async function recordBankCheck(type:"statement"|"feed"|"report",input:unknown,prior:string|null){
 const user=await getSessionUser();
 if(!user||!authorized(user))return false;
 try{
   const ok=type==="report"?user.role==="administrator"&&await reportChecked(user.id,input):type==="statement"?await logStatement(user.id,input):type==="feed"&&typeof input==="number"&&await logFeed(user.id,input,prior);
   if(ok)revalidatePath("/admin/finance","layout");
   return ok;
 }catch{return false}
}
