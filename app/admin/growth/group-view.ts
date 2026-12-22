const groupColumns = ["Facebook group","Membership","How to participate","Purpose and rules","Page access",
  "Privacy","Members","Posts today","Posts last month","Last checked","Feed review","Promotion limits","Group URL","Other source"];
const activityColumns = ["Facebook group","Boise date","Type","Status","Context or result","P5 wording",
  "Post URL","Replies","Reactions","Lead","HubSpot URL","Owner","Follow-up","Next action"];

function table(input: unknown, columns: string[]) {
  if (!Array.isArray(input) || !Array.isArray(input[0]) ||
      columns.some((name, i) => input[0][i] !== name)) throw Error("Unexpected tracking columns");
  return input.slice(1).map((row): string[] => {
    if (!Array.isArray(row) || !row[0] || row.some(v => typeof v !== "string")) throw Error("Invalid tracking row");
    return columns.map((_,i) => (row[i] ?? "").trim());
  });
}

export function safeLink(raw: string, kind: "facebook" | "hubspot" = "facebook") {
  try {
    const url = new URL(raw);
    if (url.protocol !== "https:" || url.username || url.password || url.port) return;
    if (kind === "facebook" && /^(www\.)?facebook\.com$/.test(url.hostname) &&
        /^\/groups\/[\w.-]+(?:\/(?:posts|permalink)\/\d+)?\/?$/.test(url.pathname)) return url.href;
    if (kind === "hubspot" && /^app(?:-[a-z]{2}\d+)?\.hubspot\.com$/.test(url.hostname) &&
        /^\/(?:contacts|crm)\/247066159\//.test(url.pathname)) return url.href;
  } catch { /* Text without a verified destination stays plain. */ }
}

export function dayKey(raw: string) {
  const parts = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(raw);
  const date = parts ? [parts[3],parts[1].padStart(2,"0"),parts[2].padStart(2,"0")].join("-") : raw;
  const stamp = Date.parse(date + "T00:00:00Z");
  return /^\d{4}-\d{2}-\d{2}$/.test(date) && Number.isFinite(stamp) &&
    new Date(stamp).toISOString().slice(0,10) === date ? date : "";
}

export const boiseDay = (stamp: string) => new Date(stamp).toLocaleDateString("sv-SE",{timeZone:"America/Boise"});

export function trackerView(payload: unknown) {
  if (!payload || typeof payload !== "object") throw Error("Missing tracker data");
  const body = payload as Record<string, unknown>;
  const readAt = body.readAt;
  if (typeof readAt !== "string" || !Number.isFinite(Date.parse(readAt))) throw Error("Missing tracker time");
  const modifiedAt = typeof body.modifiedAt === "string" && Number.isFinite(Date.parse(body.modifiedAt)) ? body.modifiedAt : null;
  const today = boiseDay(readAt);
  const groups = table(body.groups,groupColumns).map(([name,status,plan,rules,access,privacy,members,posts,month,checked,reviewed,limits,url]) => ({
    name,status,plan,rules,access,privacy,members,posts,month,checked,reviewed,limits,url:safeLink(url),
    restricted: status === "Joined" && /^Participation pending/i.test(limits),
  }));
  const activity = table(body.activity,activityColumns).map(([name,date,type,status,context,copy,url,replies,reactions,lead,crm,owner,due,next],index) => ({
    name,date,type,status,context,copy,url:safeLink(url),replies,reactions,lead,crm:safeLink(crm,"hubspot"),
    owner,due,next,index,deadline:dayKey(due),draft:status === "Draft",
  })).reverse().sort((a,b)=>dayKey(b.date).localeCompare(dayKey(a.date)));
  const follow = activity.filter(a=>a.due || a.draft || a.status==="Pending" || a.lead==="Possible" ||
    (a.lead==="Qualified" && !a.crm)).sort((a,b)=>Number(b.draft)-Number(a.draft) || a.deadline.localeCompare(b.deadline));
  const reviews = groups.map(g=>dayKey(g.reviewed)).filter(date=>date && date<=today).sort();
  const lastReview = reviews.at(-1);
  return {
    groups,activity,follow,readAt,modifiedAt,today,lastReview,
    joined:groups.filter(g=>g.status==="Joined").length,
    reviewedToday:groups.filter(g=>g.status==="Joined" && dayKey(g.reviewed)===today).length,
    waiting:groups.filter(g=>g.status==="Pending").length,
    restricted:groups.filter(g=>g.restricted).length,
    drafts:activity.filter(a=>a.draft).length,
    possible:activity.filter(a=>a.lead==="Possible").length,
    qualified:activity.filter(a=>a.lead==="Qualified").length,
    due:follow.filter(a=>a.deadline && a.deadline<=today).length,
    published:activity.filter(a=>a.status==="Published").length,
  };
}
export type GroupView = ReturnType<typeof trackerView>;
