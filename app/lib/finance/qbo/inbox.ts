import type {ReviewData} from "./review.ts";
type Entry=ReviewData["rows"][number];

export const needsOwner=(r:Entry)=>!!r.shareToken&&!!r.flag&&!r.shared&&!r.job&&!r.blocked&&
 !r.possibleRepeat&&r.answer!=="job"&&r.answer!=="unsure"&&r.amount>0;
