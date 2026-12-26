import type {ReviewData} from "../../../lib/finance/qbo/review.ts";

type Entry=ReviewData["rows"][number];
export const rowKey=(r:Entry)=>[r.kind,r.id,r.version,r.line].join(":");

// Only group unanswered, safely editable company/job decisions. Never infer
// shared use from a merchant, and never group deposits or missing categories.
export function reviewGroups(rows:Entry[]){
 const groups=new Map<string,Entry[]>();
 const seen=new Set<string>();
 for(const row of rows){
   if(!row.flag||row.shared||row.job||!row.shareToken||row.kind==="Deposit"||row.amount<=0||
      !row.title.trim()||!row.cat.trim()||seen.has(rowKey(row)))continue;
   const group=JSON.stringify([row.kind,row.title.trim().toLowerCase(),row.account,row.cat,row.item]);
   const list=groups.get(group)??[];
   list.push(row);
   groups.set(group,list);
   seen.add(rowKey(row));
 }
 // Keep each decision short enough to read every amount before confirming.
 return [...groups.values()].filter(list=>list.length>1).map(list=>list.slice(0,12));
}
