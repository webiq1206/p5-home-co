-- Read-only history in Lead Manager. Never creates a deal, outbox job or task.
CREATE TABLE IF NOT EXISTS archived_inquiry (
  source_id text PRIMARY KEY,
  inquiry jsonb NOT NULL,
  copied_at timestamptz NOT NULL DEFAULT now()
);
