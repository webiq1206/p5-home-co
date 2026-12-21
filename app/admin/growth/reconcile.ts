import { STAGE_BY_ID, STAGE_IDS, PIPELINE_ID } from "../../lib/integrations/hubspot-map.ts";
import { isClosed, type DealStage } from "../../lib/leads/types.ts";

export type CrmRow={id:string;properties:{dealstage:string;p5_next_action_at?:string|null}};
type LocalRow={id:string; stage:string; remote:string|null; due:Date|null};
type CrmPage={results:CrmRow[];total:number;paging?:{next?:{after:string}}};
function time(v:string|null|undefined) {
  if(!v)return null;
  const ms = /^\d+$/.test(v)?Number(v):Date.parse(v);
  return Number.isFinite(ms)&&Number.isFinite(new Date(ms).getTime())?ms:null;
}
export function reconcile(open:CrmRow[],local:LocalRow[]){
  const linked=new Map(local.filter(d=>!!d.remote).map(d=>[d.remote,d]));
  const ids=new Set<string>();
  const issues:{id:string; localId:string|null; stage:DealStage; due:number|null; problems:string[]}[]=[];
  let missing=0,unlinked=0;
  for(const r of open){
    const stage=STAGE_BY_ID[r.properties.dealstage];
    if(!/^\d+$/.test(r.id)||!stage||isClosed(stage)||ids.has(r.id)) throw Error("Unexpected deal results");
    ids.add(r.id);
    const d=linked.get(r.id),due=time(r.properties.p5_next_action_at);
    const problems:string[]=[];
    if(due===null){missing++;problems.push("HubSpot date missing");}
    if(!d){unlinked++;problems.push("No P5 link");}
    else {
      if(d.stage!==stage)problems.push("Stage differs");
      if(due!==null&&Math.floor(due/1000)!==Math.floor((d.due?.getTime()??0)/1000))problems.push("Date differs");
    }
    if(problems.length)issues.push({id:r.id,localId:d?.id??null,stage,due,problems});
  }
  const localOnly = local.filter(d=>!isClosed(d.stage as DealStage)&&(!d.remote||!ids.has(d.remote)));
  return {checked:ids.size,unlinked,missing,issues,localOnly:localOnly.map(d=>d.id)};
}

// Run only on a deliberate request by a manager. Pull no customer names, notes or addresses.
// Reject truncated or changing result sets instead of giving a false all-clear.
export async function checkCoverage(){
  const {query}=await import("../../lib/db.ts");
  const {requestHubSpotTaskApi}=await import("../../lib/integrations/hubspot-tasks.ts");
  const values=Object.entries(STAGE_IDS).filter(([s])=>!isClosed(s as DealStage)).map(([,v])=>v);
  const rows:CrmRow[]=[];
  let after:string|undefined, count:number|undefined;
  const cursors=new Set<string>();
  do {
    const page:CrmPage=await requestHubSpotTaskApi<CrmPage>("/crm/v3/objects/deals/search",{
      method:"POST",cache:"no-store",body:JSON.stringify({limit:100,after,
        properties:["dealstage","p5_next_action_at"], filterGroups:[{filters:[
          {propertyName:"pipeline",operator:"EQ",value:PIPELINE_ID},
          {propertyName:"dealstage",operator:"IN",values},
        ]}]})
    });
    if(count!==undefined&&page.total!==count)throw Error("Changing results");
    count=page.total; rows.push(...page.results);
    after=page.paging?.next?.after;
    if(after){if(cursors.has(after)||cursors.size>=19)throw Error("Incomplete results");cursors.add(after);}
  }while(after);
  if(count!==rows.length)throw Error("Missing results");
  const local=await query<LocalRow>(`SELECT id::text,stage,hubspot_deal_id AS remote,next_action_at AS due
    FROM deal WHERE original_form IS DISTINCT FROM 'p5-estimator-synthetic-qa'
      AND utm->>'meta_test_lead' IS DISTINCT FROM 'true'
      AND (stage NOT IN ('Closed Won','Closed Lost') OR hubspot_deal_id=ANY($1::text[]))`,[rows.map(r=>r.id)]);
  return reconcile(rows,local);
}
