import type {ReviewData} from "../../../lib/finance/qbo/review.ts";

type Entry=ReviewData["rows"][number];
export const rowKey=(r:Entry)=>[r.kind,r.id,r.version,r.line].join(":");

// Only group unanswered, safely editable company/job decisions. Never infer
// shared use from a merchant, and never group deposits or missing categories.
export function reviewGroups(rows:Entry[]){
 const groups=new Map<string,Entry[]>();
 const seen=new Set<string>();
 for(const row of rows){
   if(!row.flag||row.answer||row.blocked||row.possibleRepeat||row.shared||row.job||!row.shareToken||row.kind==="Deposit"||row.amount<=0||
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

// Do not guess between similarly named jobs. Always show the full project label.
export function jobShortcuts(jobs:ReviewData["jobs"]){
 const shortcuts:Array<{id:string;name:string;title:string}>=[];
 for(const [title,match] of [["Nelson",/\bnelson\b/i],["Neilsen",/\b(?:neilsen|nielsen)\b/i],["Stillman",/\bstillman\b/i]] as const){
   const matches=jobs.filter(j=>match.test(j.name));
   if(matches.length===1&&!shortcuts.some(j=>j.id===matches[0].id))
     shortcuts.push({...matches[0],title:matches[0].name.match(match)?.[0]||title});
 }
 return shortcuts;
}

export {needsOwner} from "../../../lib/finance/qbo/inbox.ts";
