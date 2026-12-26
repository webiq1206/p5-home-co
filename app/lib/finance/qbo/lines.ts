/**
 * Lines of a QuickBooks transaction, one row each.
 *
 * A bill, a card purchase and a purchase order name their job on the LINE, not
 * on the header: one bill from a lumber yard can carry three jobs. The read
 * model used to keep only the header's customer, which a bill leaves empty, so
 * every project read as having no cost. `explodeLines()` is pure; `storeLines()`
 * replaces a transaction's rows whenever the transaction is read, so the rows
 * can never disagree with what QuickBooks returned.
 *
 * Amounts are signed the way the money moves on that side of the ledger: a
 * vendor credit, a card refund and a customer credit memo are negative, and a
 * journal entry line is positive for a debit and negative for a credit.
 */

import { query } from "../../db.ts";

export type TxnLine = {
  lineNo: number;
  customerId: string | null;
  itemId: string | null;
  itemName: string | null;
  classId: string | null;
  className: string | null;
  accountId: string | null;
  accountName: string | null;
  description: string | null;
  quantity: number | null;
  amount: number;
  billable: string | null;
  /** Only a closed order proves the liability is gone without reading its bills. */
  closed: boolean;
  orderLineId?: string;
  orderLinks?: string[];
};

type Ref = { value?: unknown; name?: unknown } | null | undefined;
type Raw = Record<string, unknown>;

const id = (ref: Ref): string | null =>
  ref && typeof ref.value === "string" && ref.value ? ref.value : null;
const label = (ref: Ref): string | null =>
  ref && typeof ref.name === "string" && ref.name ? ref.name : null;
const text = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v.trim() : null);
const number = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);

/** Transactions whose lines say what was bought or sold. A payment's lines only link other transactions. */
export const LINE_ENTITIES = new Set([
  "Bill", "Purchase", "PurchaseOrder", "VendorCredit",
  "Invoice", "Estimate", "CreditMemo", "JournalEntry", "Deposit",
]);

const SALES = new Set(["Invoice", "Estimate", "CreditMemo"]);

export function explodeLines(entity: string, raw: Raw): TxnLine[] {
  if (!LINE_ENTITIES.has(entity)) return [];
  const header = id(raw.CustomerRef as Ref);
  const headerClass = raw.ClassRef as Ref;
  let sign = 1;
  if (entity === "VendorCredit" || entity === "CreditMemo") sign = -1;
  if (entity === "Purchase" && raw.Credit === true) sign = -1;

  const out: TxnLine[] = [];
  const visit = (lines: unknown): void => {
    if (!Array.isArray(lines)) return;
    for (const entry of lines) {
      if (!entry || typeof entry !== "object") continue;
      const line = entry as Raw;
      const type = text(line.DetailType) ?? "";
      if (type === "SubTotalLineDetail" || type === "DescriptionOnly") continue;
      if (type === "GroupLineDetail") {
        visit((line.GroupLineDetail as Raw | undefined)?.Line);
        continue;
      }
      const detail = (line[type] as Raw | undefined) ?? {};
      const amount = number(line.Amount) ?? 0;
      let signed = amount * sign;
      let customer = id(detail.CustomerRef as Ref) ?? (SALES.has(entity) ? header : null);
      if (type === "DiscountLineDetail") signed = -amount * sign;
      if (type === "JournalEntryLineDetail" || type === "DepositLineDetail") {
        const entity_ = detail.Entity as Raw | undefined;
        if (text(entity_?.Type) === "Customer") customer = id(entity_?.EntityRef as Ref);
        if (type === "JournalEntryLineDetail" && text(detail.PostingType) === "Credit") signed = -amount;
      }
      const item = detail.ItemRef as Ref;
      const klass = (detail.ClassRef as Ref) ?? headerClass;
      const account = (detail.AccountRef ?? detail.DiscountAccountRef) as Ref;
      const linked = line.LinkedTxn;
      out.push({
        lineNo: out.length + 1,
        customerId: customer ?? (SALES.has(entity) ? null : header),
        itemId: id(item),
        itemName: label(item),
        classId: id(klass),
        className: label(klass),
        accountId: id(account),
        accountName: label(account),
        description: text(line.Description),
        quantity: number(detail.Qty),
        amount: Math.round(signed * 100) / 100,
        billable: text(detail.BillableStatus),
        closed: entity === "PurchaseOrder" && raw.POStatus === "Closed",
        ...(entity==="PurchaseOrder" ? {
          orderLineId:text(line.Id)??"",
          orderLinks:linkedIds(linked)
        }:{}),
      });
    }
  };
  visit(raw.Line);
  return out;
}

type OrderRecord={txn_type:string;qbo_id:string;raw:Raw};
type Obligation={amount:number;review:boolean};
export type OrderBalances=Map<string,Obligation>;
const linkedIds=(links:unknown):string[]=>Array.isArray(links)?links.map(l=>String(l?.TxnType)+":"+String(l?.TxnId)):[];

// Rebuild from the current expense lines on every read. Edits, reversals
// and deleted bills restore the order balance without a second write.
// QBO links may identify a bill for only part of one line. A header link
// cannot establish what was billed against an individual commitment.
export function orderBalances(records:OrderRecord[]):OrderBalances{
  const balances:OrderBalances=new Map();
  const orders=new Map<string,{lines:TxnLine[];header:string[]}>();
  const applied=new Map<string,Set<string>>();
  const seen=new Set<string>();
  for(const {txn_type,qbo_id,raw} of records){
    if(txn_type!=="PurchaseOrder"||raw.POStatus==="Closed")continue;
    const lines=explodeLines(txn_type,raw);
    orders.set(qbo_id,{lines,header:linkedIds(raw.LinkedTxn)});
    for(const l of lines)balances.set(qbo_id+":"+l.lineNo,{amount:Math.round(l.amount*100),review:false});
  }
  for(const {txn_type,qbo_id,raw} of records){
    const doc=txn_type+":"+qbo_id;
    if(!["Bill","Purchase"].includes(txn_type)||seen.has(doc)||raw.Credit===true||
        /^void(ed)?$/i.test(String(raw.TxnStatus))||!Array.isArray(raw.Line))continue;
    seen.add(doc);
    for(const row of raw.Line){
      if(!Array.isArray(row?.LinkedTxn))continue;
      const refs=row.LinkedTxn.filter((x:Raw)=>x?.TxnType==="PurchaseOrder");
      for(const ref of refs){
        const orderId=text(ref.TxnId);
        if(!orderId)continue;
        const order=orders.get(orderId);
        if(!order)continue;
        const lineId=text(ref.TxnLineId);
        const match=order.lines.filter(l=>lineId&&l.orderLineId===lineId);
        const value=number(row.Amount);
        if(match.length!==1||refs.length!==1||!value||value<=0){
          for(const l of order.lines)balances.get(orderId+":"+l.lineNo)!.review=true;
          continue;
        }
        const k=orderId+":"+match[0].lineNo;
        const balance=balances.get(k)!;
        balance.amount-=Math.round(value*100);
        if(balance.amount<0){balance.review=true;balance.amount=0}
        for(const key of [k,orderId]){
          const docs=applied.get(key)??new Set<string>();
          docs.add(doc);
          applied.set(key,docs);
        }
      }
    }
  }
  for(const [id,{lines,header}] of orders){
    for(const l of lines){
      const k=id+":"+l.lineNo,balance=balances.get(k)!;
      const missing=(key:string,docs:string[])=>docs.some(d=>!applied.get(key)?.has(d));
      if(missing(k,l.orderLinks??[])||missing(id,header))balance.review=true;
      balance.amount/=100;
    }
  }
  return balances;
}

export async function openOrderBalances():Promise<OrderBalances>{
  return orderBalances(await query<OrderRecord>(`
    SELECT txn_type,qbo_id,raw FROM qbo_txn
    WHERE (txn_type='PurchaseOrder' AND po_status='Open')
       OR (txn_type IN ('Bill','Purchase') AND
           jsonb_path_exists(raw,'$.Line[*].LinkedTxn[*] ? (@.TxnType == "PurchaseOrder")'))
  `));
}

/** True once migration 034 has run. Asked once per process; a missing table never fails a sync. */
let ready: boolean | null = null;
export async function linesReady(): Promise<boolean> {
  if (ready) return true;
  try {
    await query(`SELECT 1 FROM qbo_txn_line LIMIT 1`);
    ready = true;
  } catch {
    ready = false;
  }
  return ready;
}

export async function storeLines(
  entity: string,
  qboId: string,
  raw: Raw,
  vendorId: string | null,
  run: (sql:string,values:unknown[])=>Promise<unknown> = query,
): Promise<number> {
  if (!LINE_ENTITIES.has(entity) || (run===query && !(await linesReady()))) return 0;
  const lines = explodeLines(entity, raw);
  await run(`DELETE FROM qbo_txn_line WHERE txn_type = $1 AND qbo_id = $2`, [entity, qboId]);
  if (!lines.length) return 0;
  const date = text(raw.TxnDate);
  const values: unknown[] = [];
  const rows = lines.map((line, i) => {
    const base = i * 15;
    values.push(
      entity, qboId, line.lineNo, date, line.customerId, vendorId,
      line.itemId, line.itemName, line.classId, line.className,
      line.accountId, line.accountName, line.description, line.quantity,
      // Partial billing is calculated from live expense links at read time.
      line.closed ? 0 : line.amount,
    );
    return `(${Array.from({ length: 15 }, (_, k) => `$${base + k + 1}`).join(",")})`;
  });
  await run(
    `INSERT INTO qbo_txn_line (txn_type, qbo_id, line_no, txn_date, customer_qbo_id, vendor_qbo_id,
       item_qbo_id, item_name, class_qbo_id, class_name, account_qbo_id, account_name,
       description, quantity, amount)
     VALUES ${rows.join(",")}`,
    values,
  );
  return lines.length;
}

export async function removeLines(entity: string, qboId: string): Promise<void> {
  if (!(await linesReady())) return;
  await query(`DELETE FROM qbo_txn_line WHERE txn_type = $1 AND qbo_id = $2`, [entity, qboId]);
}

/**
 * Fill the line table from the transactions already stored, without calling
 * QuickBooks. Runs when the table is empty (the first load after migration 034),
 * so the dashboard does not wait for the next full sync.
 */
export async function backfillLines(): Promise<number> {
  if (!(await linesReady())) return 0;
  const [{ n }] = await query<{ n: string }>(`SELECT count(*) AS n FROM qbo_txn_line`);
  if (Number(n) > 0) return 0;
  const txns = await query<{ txn_type: string; qbo_id: string; vendor_qbo_id: string | null; raw: Raw }>(
    `SELECT txn_type, qbo_id, vendor_qbo_id, raw FROM qbo_txn WHERE txn_type = ANY($1)`,
    [[...LINE_ENTITIES]],
  );
  let stored = 0;
  for (const t of txns) stored += await storeLines(t.txn_type, t.qbo_id, t.raw, t.vendor_qbo_id);
  return stored;
}
