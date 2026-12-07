-- Add-only. One row per pricing health check: which approved release every
-- site was pricing from, and whether its fixed calculations matched.
CREATE TABLE IF NOT EXISTS p5_pricing_health (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  checked_at timestamptz NOT NULL DEFAULT now(),
  kind text NOT NULL CHECK (kind IN ('daily', 'release', 'manual')),
  boise_date date NOT NULL,
  expected_version text NOT NULL,
  expected_digest text NOT NULL,
  generation bigint,
  status text NOT NULL CHECK (status IN ('green', 'yellow', 'red')),
  sites jsonb NOT NULL CHECK (jsonb_typeof(sites) = 'array'),
  alerted boolean NOT NULL DEFAULT false
);

-- The nightly check runs once per Boise day, whichever watchdog tick gets there first.
CREATE UNIQUE INDEX IF NOT EXISTS p5_pricing_health_daily_idx
  ON p5_pricing_health(boise_date) WHERE kind = 'daily';
CREATE INDEX IF NOT EXISTS p5_pricing_health_checked_idx
  ON p5_pricing_health(checked_at DESC);
