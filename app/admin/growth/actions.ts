"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { getSessionUser } from "../../lib/auth.ts";
import { queryOne } from "../../lib/db.ts";
import { can } from "../../lib/leads/permissions.ts";
import { isPlacementSlug, isPlacementSource, normalizePlacementCode, validPair } from "../../lib/growth/placement.ts";
import { tasks, owners, channels, names, isDate, mondayOf, price, whole } from "./plan.ts";
import { growthPeriod } from "./metrics.ts";

const base = "/admin/growth";
const field = (data: FormData, key: string) => String(data.get(key) ?? "").trim();

type Result = "invalid" | "conflict" | "saved";
export async function saveGrowth(data: FormData): Promise<void> {
  await persist(data,false);
}
export async function savePlacement(data: FormData): Promise<Result> {
  if(field(data,"kind")!=="placement")return "invalid";
  return persist(data,true);
}
async function persist(data:FormData,inline:boolean):Promise<Result> {
  const user = await getSessionUser();
  if (!user?.isActive) redirect("/admin/login");
  if (!can(user.role,"view_reports") || !can(user.role,"view_all_leads")) redirect("/admin");
  const kind = field(data,"kind");
  const period = growthPeriod({ownerId:null},new Date());
  const monday = field(data,"week");
  const tab = kind === "placement" ? "placements" : kind === "effort" ? "results" : "plan";
  const validWeek = isDate(monday) && mondayOf(monday) === monday && monday <= period.monday;
  const path = base + "?tab=" + tab + "&week=" + (validWeek ? monday : period.monday);
  const invalid = ():Result => inline?"invalid":redirect(path+"&notice=invalid");
  const owner = field(data,"owner");
  const revision = whole(field(data,"revision"),2147483646);
  if (!validWeek || revision === null || (kind !== "effort" && !owners.some(o=>o===owner))) return invalid();

  let result: {revision:number} | null;
  if (kind === "activity") {
    const task = tasks.find(t=>t.key===field(data,"item"));
    const progress = whole(field(data,"progress"),9999);
    const note=field(data,"note");
    if(!task || progress===null || note.length>450 || (task.key==="review" && progress>0 && !note)) return invalid();
    const args=[monday,task.key,progress,owner,note,user.id];
    result = revision===0
      ? await queryOne<{revision:number}>(`INSERT INTO growth_week(monday,item,progress,owner_name,note,updated_by)
          VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT DO NOTHING RETURNING revision`,args)
      : await queryOne<{revision:number}>(`UPDATE growth_week SET progress=$3,owner_name=$4,note=$5,updated_by=$6,
          updated_at=now(),revision=revision+1 WHERE monday=$1 AND item=$2 AND revision=$7 RETURNING revision`,[...args,revision]);
  } else if (kind === "placement") {
    const code=normalizePlacementCode(field(data,"code"));
    const source=field(data,"source"), slug=field(data,"slug"), label=field(data,"label");
    const review=field(data,"review"), started=field(data,"started");
    const active=field(data,"active")==="yes";
    if (!code || !isPlacementSource(source) || !isPlacementSlug(slug) || !validPair(code,source)
      || !label || label.length>90 || !isDate(review)
      || (active && !started) || (started && (!isDate(started)||started>review || started>period.today))) return invalid();
    const args=[code,source,slug,label,owner,active,started||null,review,user.id];
    // Printed codes never change source or destination. A later location gets a new code.
    result=revision===0
      ? await queryOne<{revision:number}>(`INSERT INTO growth_placement(code,source,slug,label,owner_name,active,started,review_on,updated_by)
          VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) ON CONFLICT DO NOTHING RETURNING revision`,args)
      : await queryOne<{revision:number}>(`UPDATE growth_placement SET label=$4,owner_name=$5,active=$6,started=$7,review_on=$8,
          updated_by=$9,updated_at=now(),revision=revision+1 WHERE code=$1 AND source=$2 AND slug=$3 AND revision=$10
          RETURNING revision`,[...args,revision]);
  } else if (kind === "effort"){
    const channel=field(data,"channel"), raw=field(data,"code"), code=normalizePlacementCode(raw);
    const spend=price(field(data,"cash")), minutes=whole(field(data,"minutes"),10080), rate=price(field(data,"rate"),10000);
    if (!channels.includes(channel) || (raw && !code) || spend===null || minutes===null || rate===null) return invalid();
    if(code) {
      const row=await queryOne<{source:string}>("SELECT source FROM growth_placement WHERE code=$1",[code]);
      if(!row || names[row.source]!==channel) return invalid();
    }
    const args=[monday,channel,code??"",spend,minutes,rate,user.id];
    result=revision===0
      ? await queryOne<{revision:number}>(`INSERT INTO growth_effort(monday,channel,code,spend_cents,minutes,rate_cents,updated_by)
           VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT DO NOTHING RETURNING revision`,args)
      : await queryOne<{revision:number}>(`UPDATE growth_effort SET spend_cents=$4,minutes=$5,rate_cents=$6,
           updated_by=$7,updated_at=now(),revision=revision+1 WHERE monday=$1 AND channel=$2 AND code=$3 AND revision=$8
           RETURNING revision`,[...args,revision]);
  } else return invalid();
  if(result) revalidatePath(base);
  if(inline) return result?"saved":"conflict";
  redirect(path+"&notice="+(result?"saved":"conflict"));
}
