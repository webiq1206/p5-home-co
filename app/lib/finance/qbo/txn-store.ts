import type {Entity} from "./mirror.ts";

// Only static names enter SQL. Preserve Intuit's native entity and ID,
// including a sale and a refund with the same document number.
export function mirrorTable(type:Entity) {
  return type==="SalesReceipt"||type==="RefundReceipt"?"qbo_receipt":"qbo_txn";
}

// The type checks in migrations 003 and 040 make the sets disjoint.
// Keep both projections explicit if a future migration adds columns.
const columns="qbo_id,txn_type,txn_date,due_date,total,balance,customer_qbo_id,vendor_qbo_id,doc_number,po_status,raw,synced_at";
export const ledgerSql=`(SELECT ${columns} FROM qbo_txn WHERE txn_type NOT IN ('SalesReceipt','RefundReceipt')
  UNION ALL SELECT ${columns} FROM qbo_receipt)`;
