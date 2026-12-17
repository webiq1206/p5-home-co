import {query,queryOne} from "../../db.ts";
import {qboQueryAll} from "./client.ts";

type Ref={value?:string;name?:string};
type Info={Active?:boolean;Name?:string;RecurType?:string;ScheduleInfo?:{
  IntervalType?:string;NumInterval?:number;DayOfMonth?:number;StartDate?:string;
  NextDate?:string;EndDate?:string;MaxOccurrences?:number;WeekOfMonth?:string;
}};
type Detail={AccountRef?:Ref;CustomerRef?:Ref};
type Document={Id?:string;RecurringInfo?:Info;TotalAmt?:number;Credit?:boolean;PaymentType?:string;
  CurrencyRef?:Ref;EntityRef?:Ref;VendorRef?:Ref;ProjectRef?:Ref;CustomerRef?:Ref;
  Line?:{Amount?:number;ProjectRef?:Ref;AccountBasedExpenseLineDetail?:Detail;ItemBasedExpenseLineDetail?:Detail}[]};
type Template={Id?:string;Bill?:Document;Purchase?:Document;RecurringInfo?:Info;PurchaseOrder?:Document;JournalEntry?:Document;Transfer?:Document};
type Repeat="Once"|"Weekly"|"Biweekly"|"Monthly"|"Quarterly"|"Annual";
export type RecurringCost={id:string;name:string;vendor:string;account:string;amount:number;customer:string;project:string;
  date:string;end:string;repeat:Repeat;anchor?:number;source:string};
export type RecurringReport={rows:RecurringCost[];review:string[]};
const iso=(v?:string)=>!!v && /^20\d\d-\d\d-\d\d$/.test(v) && Number.isFinite(Date.parse(v)) && new Date(v).toISOString().startsWith(v);
function frequency(s:NonNullable<Info["ScheduleInfo"]>):Repeat{
  const count=Number(s.NumInterval??1);
  switch(s.IntervalType){
    case "Weekly":return count===1?"Weekly":count===2?"Biweekly":"Once";
    case "Monthly":return count===1?"Monthly":count===3?"Quarterly":count===12?"Annual":"Once";
    case "Yearly":case "Annual":return count===1?"Annual":"Once";
    default:return "Once";
  }
}

// Keep only forecast inputs. A template is a prediction, never a posted bill.
// Templates with ambiguous project splits, limits or schedules need human review.
export function normalizeRecurring(templates:Template[]):RecurringReport {
  const rows:RecurringCost[]=[], review:string[]=[];
  for(const t of templates){
    const doc=t.Bill??t.Purchase;
    const info=doc?.RecurringInfo??t.RecurringInfo??t.PurchaseOrder?.RecurringInfo??t.JournalEntry?.RecurringInfo??t.Transfer?.RecurringInfo;
    if(info?.Active===false||doc?.Credit)continue;
    const vendor=String(doc?.VendorRef?.name??doc?.EntityRef?.name??"").slice(0,120);
    const name=String(info?.Name||vendor||"QuickBooks template").slice(0,120);
    if(!doc){
      if(t.PurchaseOrder||t.JournalEntry||t.Transfer)review.push(name+" · check whether cash is due.");
      continue;
    }
    const id=String(t.Id??doc.Id??""),s=info?.ScheduleInfo,date=s?.NextDate;
    const amount=Math.round(Number(doc.TotalAmt)*100);
    if(!info?.Active||info.RecurType!=="Automated"||!s||!date||!iso(date)||!id||id.length>60||
       !Number.isSafeInteger(amount)||amount<=0||doc.CurrencyRef?.value&&doc.CurrencyRef.value!=="USD"||
       s.EndDate&&(!iso(s.EndDate)||s.EndDate<date)){
      review.push(name+" · confirm amount and next payment.");
      continue;
    }
    const accounts=new Set<string>(),targets=new Set<string>();
    for(const l of doc.Line??[]){
      if(!l.Amount)continue;
      const detail=l.AccountBasedExpenseLineDetail??l.ItemBasedExpenseLineDetail;
      const account=detail?.AccountRef?.name;
      if(account)accounts.add(account);
      targets.add(JSON.stringify([l.ProjectRef?.value??doc.ProjectRef?.value??"",detail?.CustomerRef?.value??doc.CustomerRef?.value??""]));
    }
    if(targets.size>1){review.push(name+" · allocate the split payment.");continue}
    const [project,customer]=targets.size?JSON.parse([...targets][0]):[doc.ProjectRef?.value??"",doc.CustomerRef?.value??""];
    let repeat=frequency(s);
    const anchor=Number(s.DayOfMonth??0);
    if(s.WeekOfMonth||Number(s.MaxOccurrences)>0||anchor<0||anchor>31)repeat="Once";
    if(repeat==="Once")review.push(name+" · only the next occurrence is included. Verify the end and frequency.");
    if(accounts.size>1)review.push(name+" · review mixed expense categories.");
    const source=t.Bill?"Bill":doc.PaymentType==="CreditCard"?"Card charge":"Purchase";
    rows.push({id,name,vendor,account:accounts.size===1?[...accounts][0]:"",amount,customer,project,date,
      end:s.EndDate??"",repeat,anchor:anchor>=1&&anchor<=31?anchor:undefined,source});
  }
  return {rows,review};
}

// A shared lease bounds reads across open Finance tabs. Keep the previous
// successful snapshot on failure, and expose the failure separately.
export async function syncRecurring(){
  const auth=await queryOne<{realm_id:string}>("SELECT realm_id FROM qbo_connection WHERE id=1 AND refresh_expires_at>now()");
  if(!auth)return false;
  const realm=auth.realm_id, lease="cost-check:"+realm;
  const lock=await queryOne<{stamp:string}>(`INSERT INTO qbo_report(report_key,raw,synced_at) VALUES($1,'{}',now())
    ON CONFLICT(report_key) DO UPDATE SET raw='{}',synced_at=now()
    WHERE qbo_report.synced_at<now()-interval '5 minutes' RETURNING synced_at::text AS stamp`,[lease]);
  if(!lock)return false;
  try{
    const report=normalizeRecurring(await qboQueryAll<Template>("RecurringTransaction"));
    const result=await query(`INSERT INTO qbo_report(report_key,raw,synced_at)
      SELECT $1,$2::jsonb,now() FROM qbo_connection c JOIN qbo_report l ON l.report_key=$4
      WHERE c.id=1 AND c.realm_id=$3 AND c.connected_at<=l.synced_at AND l.synced_at=$5::timestamptz
      ON CONFLICT(report_key) DO UPDATE SET raw=EXCLUDED.raw,synced_at=now() RETURNING report_key`,
      ["cash-recurring:"+realm,JSON.stringify(report),realm,lease,lock.stamp]);
    return !!result.length;
  }catch{
    await query("UPDATE qbo_report SET raw='{\"failed\":true}' WHERE report_key=$1 AND synced_at=$2::timestamptz",[lease,lock.stamp]);
    return false;
  }
}
