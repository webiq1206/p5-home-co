import {ledgerSql} from "../../../lib/finance/qbo/txn-store.ts";
import {query} from "../../../lib/db.ts";
import type {Txn} from "./statement.ts";
import {bankActivity} from "./map-bank.ts";
import type {Snapshot} from "./model.ts";
export async function currentActivity(d:Snapshot){
  if(!d.connected||!d.sync)return null;
  const ids=(d.reconciliation??[]).filter(a=>!a.card).map(a=>a.id);
  const rows=await query<Txn>(`SELECT txn_type,qbo_id,txn_date::text AS date,total::text AS amount,raw FROM ${ledgerSql} ledger
    WHERE txn_date BETWEEN $1::date AND $2::date AND txn_type NOT IN ('Estimate','PurchaseOrder','Bill','Invoice','CreditMemo','VendorCredit')
    ORDER BY txn_date,txn_type,qbo_id LIMIT 5001`,[d.today.slice(0,7)+"-01",d.today]);
  const activity=bankActivity(rows,ids);
  if(rows.length>5000||!d.fresh)activity.partial=true;
  return activity;
}
