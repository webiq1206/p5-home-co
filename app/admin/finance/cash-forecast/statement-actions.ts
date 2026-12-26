"use server";
import {getSessionUser} from "../../../lib/auth.ts";
import {authorized} from "./store.ts";
import {ledgerFor,logFeed,logStatement} from "./statement-store.ts";
import {revalidatePath} from "next/cache";
export async function readPosted(input:unknown){
 const user=await getSessionUser();
 if(!authorized(user))return null;
 try{return await ledgerFor(input)}catch{return null}
}
export async function recordBankCheck(type:"statement"|"feed",input:unknown,prior:string|null){
 const user=await getSessionUser();
 if(!user||!authorized(user))return false;
 try{
   const ok=type==="statement"?await logStatement(user.id,input):type==="feed"&&typeof input==="number"&&await logFeed(user.id,input,prior);
   if(ok)revalidatePath("/admin/finance","layout");
   return ok;
 }catch{return false}
}
