-- Keep the original transaction constraint intact. Receipt types already
-- requested by the importer have their own disjoint, idempotent mirror.
CREATE TABLE IF NOT EXISTS qbo_receipt (
  LIKE qbo_txn INCLUDING DEFAULTS,
  CHECK (txn_type IN ('SalesReceipt','RefundReceipt')),
  PRIMARY KEY (txn_type, qbo_id)
);
CREATE INDEX IF NOT EXISTS qbo_receipt_date_idx ON qbo_receipt (txn_date);
