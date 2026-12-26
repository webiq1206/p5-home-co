"use server";
import {revalidatePath} from "next/cache";
import {getSessionUser} from "../../../lib/auth.ts";
import {authorized} from "./store.ts";
import {canPostReview,decideCostAnswers,decideSharedCost,decideReview,type ReviewAnswer} from "../../../lib/finance/qbo/review.ts";

export async function reviewChange(input:unknown):Promise<ReviewAnswer>{
  const user=await getSessionUser();
  if(!user||!canPostReview(user))return {message:"Only a Finance administrator can change QuickBooks."};
  try{
    const {financeSyncEvidence}=await import("../../../lib/finance/qbo/recovery.ts");
    const evidence=await financeSyncEvidence();
    if(!evidence.lastComplete||evidence.problems.length)return {message:"QuickBooks needs a complete check before a change. "+(evidence.problems[0]??"Refresh the books and try again.")};
    const result=await decideReview(user.id,input);
    if(result.updated){
      revalidatePath("/admin/finance","layout");
      revalidatePath("/admin");
    }
    return result;
  }catch{
    return {message:"Couldn’t verify this entry. Check QuickBooks before you try again."};
  }
}

export async function checkDraw(date:string,prior:number,count:number){
 const user=await getSessionUser();
 if(!user||!authorized(user)||![0,1,2].includes(count)||![0,1,2].includes(prior)||count===prior)return false;
 const {startingValues}=await import("./starting-plan.ts");
 const source=await startingValues();
 if(!source||date!==source.issued)return false;
 const {transaction}=await import("../../../lib/db.ts");
 const changed=await transaction(async db=>{
    await db.query("SELECT pg_advisory_xact_lock(hashtext('owner_clearance'))");
    const last=await db.query(`SELECT (next->>'count')::int AS n FROM finance_audit
      WHERE object_kind='owner_clearance' AND object_id=$1 AND action='clearance_checked' ORDER BY id DESC LIMIT 1`,[date]);
    if((last.rows[0]?.n??source.cleared)!==prior)return false;
    await db.query(`INSERT INTO finance_audit(actor_id,action,object_kind,object_id,previous,next,reason)
      VALUES($1,'clearance_checked','owner_clearance',$2,jsonb_build_object('count',$3::int),jsonb_build_object('count',$4::int),'Bank clearance confirmed by Finance. No payment or change to QuickBooks.')`,[user.id,date,prior,count]);
    return true;
 });
 if(changed)revalidatePath("/admin/finance/cash-forecast");
 return changed;
}

export async function setSharedCost(input:unknown):Promise<ReviewAnswer>{
  const user=await getSessionUser();
  if(!user||!authorized(user))return {message:"Sign in with Finance access to review this expense."};
  try{
    const result=await decideSharedCost(user.id,input);
    if(result.updated){
      revalidatePath("/admin/finance","layout");
      revalidatePath("/admin");
    }
    return result;
  }catch{
    return {message:"Couldn’t confirm this decision. Check the refreshed list. QuickBooks is unchanged."};
  }
}

export async function saveCostAnswers(input:unknown):Promise<ReviewAnswer>{
  const user=await getSessionUser();
  if(!user||!authorized(user))return {message:"Sign in with Finance access to save an answer."};
  try{
    const result=await decideCostAnswers(user.id,input);
    if(result.updated){
      revalidatePath("/admin/finance","layout");
      revalidatePath("/admin");
    }
    return result;
  }catch{
    return {message:"Couldn’t verify your answer. Check the refreshed list. QuickBooks is unchanged."};
  }
}
