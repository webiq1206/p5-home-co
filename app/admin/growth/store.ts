import { query } from "../../lib/db.ts";
import { type WeekEntry, type Effort, type Placement, dayPlus } from "./plan.ts";

export async function growthRecords(monday:string) {
  const [week,prior,placements,efforts] = await Promise.all([
    query<WeekEntry>(`SELECT item, progress, owner_name,note,revision FROM growth_week WHERE monday=$1`,[monday]),
    query<{monday:string;note:string;owner_name:string}>(`SELECT monday::text AS monday,note,owner_name
        FROM growth_week WHERE item='review' AND progress>0 AND monday<$1 ORDER BY monday DESC LIMIT 5`,[monday]),
    query<Placement>(`SELECT p.code,p.source,p.slug,p.label,p.owner_name,p.active,p.started::text,p.review_on::text,p.revision,
        COALESCE(o.opens,0)::int AS opens FROM growth_placement p LEFT JOIN
        (SELECT code,sum(opens) AS opens FROM growth_open WHERE day BETWEEN $1 AND $2 GROUP BY code) o ON p.code=o.code
        ORDER BY p.active DESC,p.review_on,p.code`,[monday,dayPlus(monday,6)]),
    query<Effort>(`SELECT channel,code,spend_cents::float8,minutes,rate_cents,revision FROM growth_effort WHERE monday=$1`,[monday]),
  ]);
  return {week,prior,placements,efforts};
}
export type Records = Awaited<ReturnType<typeof growthRecords>>;
