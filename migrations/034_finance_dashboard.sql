-- Financial and project dashboard (owner, 3 December 2026).
--
-- Additive only: new tables, and new nullable columns on p5_project. QuickBooks
-- stays the record of every transaction; these tables hold what QuickBooks
-- cannot say (the budget behind each line, the payment schedule, change orders
-- not yet invoiced) and a line-level copy of what it does say, so a cost lands
-- on the project its LINE names instead of the header, which a bill leaves empty.

-- One row per line of a QuickBooks transaction. Rebuilt whenever the
-- transaction is read, so it can never disagree with qbo_txn.raw.
CREATE TABLE IF NOT EXISTS qbo_txn_line (
  txn_type        TEXT NOT NULL,
  qbo_id          TEXT NOT NULL,
  line_no         INTEGER NOT NULL,
  txn_date        DATE,
  customer_qbo_id TEXT,
  vendor_qbo_id   TEXT,
  item_qbo_id     TEXT,
  item_name       TEXT,
  class_qbo_id    TEXT,
  class_name      TEXT,
  account_qbo_id  TEXT,
  account_name    TEXT,
  description     TEXT,
  quantity        NUMERIC(14,4),
  amount          NUMERIC(14,2) NOT NULL DEFAULT 0,
  billable        TEXT,
  synced_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (txn_type, qbo_id, line_no)
);
CREATE INDEX IF NOT EXISTS qbo_txn_line_customer_idx ON qbo_txn_line (customer_qbo_id, txn_type);
CREATE INDEX IF NOT EXISTS qbo_txn_line_account_idx ON qbo_txn_line (account_qbo_id);

-- QuickBooks reports kept as returned (profit and loss by month). A report is
-- QuickBooks' own arithmetic, which is why it is stored and not recomputed.
CREATE TABLE IF NOT EXISTS qbo_report (
  report_key   TEXT PRIMARY KEY,
  period_start DATE,
  period_end   DATE,
  basis        TEXT,
  raw          JSONB NOT NULL,
  synced_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- The project registry learns where a row came from and what it was priced to.
ALTER TABLE p5_project ADD COLUMN IF NOT EXISTS scope_project_id BIGINT;
ALTER TABLE p5_project ADD COLUMN IF NOT EXISTS origin TEXT;
ALTER TABLE p5_project ADD COLUMN IF NOT EXISTS job_class TEXT;
ALTER TABLE p5_project ADD COLUMN IF NOT EXISTS target_net_pct NUMERIC(5,2);
ALTER TABLE p5_project ADD COLUMN IF NOT EXISTS other_cost_rate NUMERIC(6,4);
ALTER TABLE p5_project ADD COLUMN IF NOT EXISTS other_cost_amount NUMERIC(14,2);
ALTER TABLE p5_project ADD COLUMN IF NOT EXISTS budget_version_id BIGINT;
ALTER TABLE p5_project ADD COLUMN IF NOT EXISTS planned_start DATE;
ALTER TABLE p5_project ADD COLUMN IF NOT EXISTS planned_completion DATE;
CREATE INDEX IF NOT EXISTS p5_project_qbo_customer_idx ON p5_project (qbo_customer_id);
CREATE INDEX IF NOT EXISTS p5_project_scope_idx ON p5_project (scope_project_id);

-- Change orders, approved and pending. The price moves the contract; the cost
-- moves the budget. A pending one moves neither until it is approved.
CREATE TABLE IF NOT EXISTS project_change_order (
  id            BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  project_id    BIGINT NOT NULL REFERENCES p5_project(id) ON DELETE CASCADE,
  number        TEXT NOT NULL,
  title         TEXT NOT NULL,
  price         NUMERIC(14,2) NOT NULL DEFAULT 0,
  cost          NUMERIC(14,2) NOT NULL DEFAULT 0,
  status        TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected')),
  decided_on    DATE,
  qbo_estimate_id TEXT,
  note          TEXT,
  created_by    BIGINT REFERENCES app_user(id) ON DELETE SET NULL,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (project_id, number)
);

-- One budget line per priced line of the scope the job was sold on, plus any
-- added by hand or by a change order. original_cost is never rewritten.
CREATE TABLE IF NOT EXISTS project_budget_line (
  id              BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  project_id      BIGINT NOT NULL REFERENCES p5_project(id) ON DELETE CASCADE,
  sort            INTEGER NOT NULL DEFAULT 0,
  origin          TEXT NOT NULL DEFAULT 'manual' CHECK (origin IN ('scope','manual','change_order')),
  scope_line_id   TEXT,
  change_order_id BIGINT REFERENCES project_change_order(id) ON DELETE SET NULL,
  division        TEXT NOT NULL DEFAULT '01',
  cost_code       TEXT,
  title           TEXT NOT NULL,
  scope           TEXT,
  quantity        NUMERIC(14,4),
  unit            TEXT,
  price           NUMERIC(14,2) NOT NULL DEFAULT 0,
  original_cost   NUMERIC(14,2),
  revised_cost    NUMERIC(14,2),
  projected_cost  NUMERIC(14,2),
  labor_hours     NUMERIC(10,2),
  internal        BOOLEAN NOT NULL DEFAULT false,
  vendor_qbo_id   TEXT,
  vendor_name     TEXT,
  starts_on       DATE,
  ends_on         DATE,
  progress        TEXT NOT NULL DEFAULT 'upcoming' CHECK (progress IN ('upcoming','in_progress','complete')),
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS project_budget_line_project_idx ON project_budget_line (project_id, sort);
CREATE UNIQUE INDEX IF NOT EXISTS project_budget_line_scope_idx
  ON project_budget_line (project_id, scope_line_id) WHERE scope_line_id IS NOT NULL;

-- A person's decision that one QuickBooks cost line belongs to one budget line.
-- Automatic matching is computed on read and never stored, so a better rule
-- later improves every project at once; only a person's choice is kept.
CREATE TABLE IF NOT EXISTS project_cost_assignment (
  txn_type       TEXT NOT NULL,
  qbo_id         TEXT NOT NULL,
  line_no        INTEGER NOT NULL,
  budget_line_id BIGINT NOT NULL REFERENCES project_budget_line(id) ON DELETE CASCADE,
  assigned_by    BIGINT REFERENCES app_user(id) ON DELETE SET NULL,
  assigned_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (txn_type, qbo_id, line_no)
);

-- The client's payment schedule: deposit, draws, final. Whether one is
-- invoiced or paid is read from the QuickBooks invoice it is linked to.
CREATE TABLE IF NOT EXISTS project_milestone (
  id              BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  project_id      BIGINT NOT NULL REFERENCES p5_project(id) ON DELETE CASCADE,
  seq             INTEGER NOT NULL DEFAULT 0,
  name            TEXT NOT NULL,
  requirements    TEXT,
  amount          NUMERIC(14,2) NOT NULL DEFAULT 0,
  invoice_on      DATE,
  expected_on     DATE,
  qbo_invoice_id  TEXT,
  expenses_to_reach NUMERIC(14,2),
  internal_labor  NUMERIC(14,2),
  origin          TEXT NOT NULL DEFAULT 'manual' CHECK (origin IN ('manual','invoice')),
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS project_milestone_project_idx ON project_milestone (project_id, seq);
CREATE UNIQUE INDEX IF NOT EXISTS project_milestone_invoice_idx
  ON project_milestone (project_id, qbo_invoice_id) WHERE qbo_invoice_id IS NOT NULL;

-- Hours people logged against a job in QuickBooks time tracking. Payroll
-- cheques are not readable through the QuickBooks API, so internal labor on a
-- project is these hours at a cost rate.
CREATE TABLE IF NOT EXISTS qbo_time_activity (
  qbo_id          TEXT PRIMARY KEY,
  txn_date        DATE,
  customer_qbo_id TEXT,
  worker_name     TEXT,
  item_name       TEXT,
  class_name      TEXT,
  hours           NUMERIC(10,2) NOT NULL DEFAULT 0,
  cost_rate       NUMERIC(10,2),
  bill_rate       NUMERIC(10,2),
  billable        TEXT,
  description     TEXT,
  raw             JSONB NOT NULL,
  synced_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS qbo_time_activity_customer_idx ON qbo_time_activity (customer_qbo_id);
