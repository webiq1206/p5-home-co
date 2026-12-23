import { transaction } from "../../lib/db.ts";
import { getSessionUser } from "../../lib/auth.ts";
import { seesAllLeads } from "../../lib/leads/permissions.ts";
import { allowed, nextStep, validHouzz, plan, sourceKey, validService, type Options, type Origin } from "./guide.ts";

type Row = {
  record_key:string; houzz_id:string|null; settings:Options; step:number; revision:number; scope_id:string|null;
  lead_id:string|null; job_id:string|null; owner_name:string; due:string; follow_up:string; checks:string[];
};
export type Edit = {houzz:string; version:number; action:string; owner:string; due:string; evidence:string; checks:string[]; options:Options|null};
export type Verified = {step:number; evidence:{owner:string;due:string;evidence:string}};
export type View = {history:Verified[]; manager:boolean; name:string; scope:number|null; state:Row|null; restricted:boolean};
export async function walkthrough(origin:Origin, edit?:Edit):Promise<View> {
  sourceKey(origin,null);
  const user=await getSessionUser();
  if(!user?.isActive) throw Error("login");
  const manager=allowed(user.role,"job",false,false);
  const job=origin.kind==="job";
  if(job && !manager) throw Error("access");
  return transaction(async db=>{
    const lock=edit?" FOR UPDATE":"";
    const leadId=job?null:origin.id, jobId=job?origin.id:null;
    let scope:number|null=null, linkedLead:number|null=leadId, linkedJob:number|null=jobId;
    if(job){
      const record=await db.query("SELECT scope_project_id FROM p5_project WHERE id=$1"+lock,[jobId]);
      if(record.rows.length!==1) throw Error("access");
      const value=record.rows[0].scope_project_id;
      if(value!=null) scope=Number(value);
    } else {
      const result=await db.query("SELECT owner_user_id,stage FROM deal WHERE id=$1"+lock,[leadId]);
      const lead=result.rows[0];
      if(!lead || !allowed(user.role,"lead",Number(lead.owner_user_id)===user.id,seesAllLeads(user.role))) throw Error("access");
      if(lead.stage==="Closed Lost") throw Error("closed");
      const links=await db.query(`SELECT id FROM scope_project WHERE deleted_at IS NULL AND
        (lead_deal_id=$1 OR id IN (SELECT scope_project_id FROM guided_estimate WHERE lead_deal_id=$1))`,[leadId]);
      if(links.rows.length>1) throw Error("ambiguous");
      if(links.rows.length===1) scope=Number(links.rows[0].id);
    }
    const key=sourceKey(origin,scope);
    if(scope!==null) {
      const live=await db.query("SELECT id FROM scope_project WHERE id=$1 AND deleted_at IS NULL AND archived_at IS NULL"+lock,[scope]);
      if(!live.rows.length) throw Error("closed");
      const links=await db.query(`SELECT lead_deal_id AS id FROM scope_project WHERE id=$1 AND lead_deal_id IS NOT NULL
        UNION SELECT lead_deal_id FROM guided_estimate WHERE scope_project_id=$1 AND lead_deal_id IS NOT NULL`,[scope]);
      const jobs=await db.query("SELECT id FROM p5_project WHERE scope_project_id=$1",[scope]);
      if(links.rows.length>1||jobs.rows.length>1) throw Error("ambiguous");
      // Resolve records that started before the scope was attached on either side.
      if(links.rows.length) linkedLead=Number(links.rows[0].id);
      if(jobs.rows.length) linkedJob=Number(jobs.rows[0].id);
    }
    const result=await db.query<Row>(`SELECT *,to_char(due_on,'YYYY-MM-DD') AS due FROM p5_staff_walkthrough
      WHERE lead_id=$1 OR job_id=$2 OR scope_id=$3 OR record_key=$4`+lock,[linkedLead,linkedJob,scope,key]);
    const current=result.rows[0];
    if(result.rows.length>1 || (current && (
      (current.scope_id!=null && Number(current.scope_id)!==scope) ||
      (current.lead_id!=null && Number(current.lead_id)!==linkedLead) ||
      (current.job_id!=null && Number(current.job_id)!==linkedJob)
    ))) throw Error("ambiguous");
    const restricted=!!current && current.step>=2 && !manager;
    if(edit){
      if(restricted) throw Error("manager");
      const {version,action,owner,due,evidence,checks}=edit;
      if(!owner||owner.length>100||evidence.length>1500||!/^\d{4}-\d{2}-\d{2}$/.test(due)) throw Error("fields");
      const opts=current?.settings??edit.options;
      if(!opts || !validService(opts.service)) throw Error("fields");
      const houzz=current?.houzz_id || (manager?edit.houzz:"");
      if(checks.length>12||!validHouzz(houzz))throw Error("fields");
      const rev=current?.revision??0;
      if(rev!==version || (current?!["save","advance"].includes(action):action!=="start"))throw Error("stale");
      const pos=current?.step??0;
      const stage=plan(opts)[pos];
      if(!stage || checks.some(i=>!stage.checks.some((_,n)=>String(n)===i)))throw Error("fields");
      const advancing=action==="advance";
      const next=nextStep(opts,{version:rev,step:pos},version,advancing,checks,manager,evidence);
      const recordKey=current?.record_key??key;
      const values=[recordKey,linkedLead,linkedJob,scope,JSON.stringify(opts),next,rev+1,owner,due,advancing?"":evidence,JSON.stringify(advancing?[]:checks),user.id,houzz||null];
      const saved=await db.query(`INSERT INTO p5_staff_walkthrough
        (record_key,lead_id,job_id,scope_id,settings,step,revision,owner_name,due_on,follow_up,checks,changed_by,houzz_id)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)
        ON CONFLICT(record_key) DO UPDATE SET
          lead_id=excluded.lead_id, job_id=excluded.job_id, scope_id=excluded.scope_id, houzz_id=excluded.houzz_id, step=excluded.step,
          revision=excluded.revision, owner_name=excluded.owner_name, due_on=excluded.due_on,
          follow_up=excluded.follow_up, checks=excluded.checks, changed_by=excluded.changed_by, changed_at=now()
        WHERE p5_staff_walkthrough.revision=excluded.revision-1`,values);
      if(saved.rowCount!==1)throw Error("stale");
      await db.query(`INSERT INTO p5_staff_walkthrough_log
        (record_key,revision,actor_id,step,action,evidence) VALUES ($1,$2,$3,$4,$5,$6)`,
        [recordKey,rev+1,user.id,pos,action,JSON.stringify({owner,due,checks,evidence,houzz})]);
    }
    const history=manager && current && !edit ? (await db.query<Verified>(
      "SELECT step,evidence::jsonb AS evidence FROM p5_staff_walkthrough_log WHERE record_key=$1 AND action='advance' ORDER BY revision",
      [current.record_key])).rows : [];
    return {history,manager,name:user.fullName,scope,state:restricted?null:current??null,restricted};
  });
}
