import {createHash} from "node:crypto";
import {z} from "zod";
import {day,type Snapshot} from "./model.ts";

const digest="70fad261feca308c85e8a2705651e59f6a31736bd2750133eaa9dfb753350bc3";
const cents=z.number().int().min(-1e11).max(1e11);
const record=z.strictObject({
 salt:z.string().length(40),date:z.iso.date(),account:z.string(),book:cents,from:cents,current:cents,available:cents,
 share:cents,shareAvailable:cents,other:cents,hold:cents.nonnegative(),owner:cents.positive(),issued:cents.positive(),
 rows:z.array(z.tuple([z.iso.date(),z.string(),cents.nullable(),cents.nullable()])).min(1).max(500)
});
export type BankRecord=Omit<z.infer<typeof record>,"salt">&{unassigned?:number;overlap?:number};

// Only the two owner-identified unmatched deposit rows from this dated
// bank record qualify. A date or a similar amount alone is insufficient.
const unmatched="0365f10a2990b5bec1b4f54760106ed65271fece5f0bf1da0889697c6fb9302f";
export function pendingDeposits(bank:BankRecord,signature=unmatched){
 const credits=bank.rows.filter(r=>r[2]!=null&&r[2]>=100&&r[3]===null)
    .map(r=>[r[0],r[2]!] as const).sort((a,b)=>a[0].localeCompare(b[0]));
 if(createHash("sha256").update(JSON.stringify(credits)).digest("hex")!==signature)return {};
 // The temporary check hold covers part of the larger deposit. When it
 // releases, the unassigned money remains protected pending attribution.
 const unassigned=credits.reduce((n,r)=>n+r[1],0);
 return {unassigned,overlap:Math.min(bank.hold,Math.max(0,...credits.map(r=>r[1])))};
}

// Read only inside the authenticated forecast. Never replace the QuickBooks
// ledger, modify historical records or infer future clearance of bank holds.
export async function bankRecord():Promise<BankRecord|null>{
 if(process.env.P5_OBJECT_STORAGE_ENABLED!=="true"||process.env.NODE_ENV==="test")return null;
 const [{Client},{ESTIMATOR_BUCKETS}]=await Promise.all([import("@replit/object-storage"),import("../../../../lib/p5/objectStorage.ts")]);
 const data=await new Client({bucketId:ESTIMATOR_BUCKETS["p5homeco.com"]}).downloadAsBytes("finance/bank/"+digest+".json");
 if(!data.ok)return null;
 const bytes=data.value[0];
 if(createHash("sha256").update(bytes).digest("hex")!==digest)return null;
 return record.omit({salt:true}).strip().parse(JSON.parse(bytes.toString("utf8")));
}
export function applyRecord(d:Snapshot,bank:BankRecord|null):Snapshot{
 if(!bank||d.today<bank.date||d.today.slice(0,7)!==bank.date.slice(0,7))return d;
 const {book,current,available,from,share,shareAvailable,other,owner,issued,rows}=bank;
 const account=d.reconciliation?.find(a=>!a.card&&a.id===bank.account);
 if(!account||account.balance!==book||d.bank!==book+share+other||
    d.accounts.reduce((n,a)=>n+a.balance,0)!==d.bank||d.savings!==share||d.taxBasis?.book!==0||
    shareAvailable!==0||current-bank.hold!==available||
    rows.reduce((v,r)=>v+(r[2]??0),from)!==current||rows.reduce((v,r)=>v+(r[3]??0),from)!==book||
    rows.some(r=>r[0]>bank.date))return d;
 // Apply only this known source revision and unique issued items. A matching
 // dollar amount on another job, a new check, or a partial posting needs review.
 const draw=d.ownerDraw;
 const sent=d.moves.filter(m=>m.source==="Issued payment");
 if(!draw||draw.total!==owner||draw.remaining!==owner||draw.date>bank.date||draw.date.slice(0,7)!==bank.date.slice(0,7)||
    sent.length!==1||sent[0].amount!==-issued||!sent[0].original||sent[0].original>bank.date||
    !sent[0].id.startsWith("issued:")||!sent[0].committed||
    rows.filter(r=>r[2]===-owner/2&&r[3]===null&&r[0]>=draw.date).length!==2||
    rows.filter(r=>r[2]===-issued&&r[3]===null).length!==1)return d;
 // A dated check hold restricts access to existing cash. Its estimated
 // release changes availability only, never the ledger or client income.
 const deposits=rows.filter(row=>row[2]!==null&&row[2]>=bank.hold&&row[3]===null);
 if(bank.hold&&deposits.length!==1)return d;
 const holdRelease=bank.hold?day(deposits[0][0],7):undefined;
 return {...d,bankRecord:{...bank,...pendingDeposits(bank)},bank:current+share,operating:available,savings:0,holdRelease,
   accounts:[{name:"Checking",balance:current},{name:"Membership share",balance:share}],
   ownerDraw:{...draw,remaining:0,cleared:owner},moves:d.moves.filter(m=>m!==sent[0]),
   integrityChecks:[...(d.integrityChecks??[]),"Check bank matches, pending card activity and the disconnected card before spending."]};
}
