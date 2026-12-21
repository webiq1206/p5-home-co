-- Private admin records only. No changes to the lead, accounting or customer tables.
CREATE TABLE IF NOT EXISTS growth_week (
  monday date NOT NULL,
  item text NOT NULL,
  progress integer NOT NULL DEFAULT 0 CHECK (progress >= 0),
  owner_name text NOT NULL,
  note text NOT NULL DEFAULT '',
  updated_by bigint NOT NULL REFERENCES app_user(id),
  updated_at timestamptz NOT NULL DEFAULT now(),
  revision integer NOT NULL DEFAULT 1,
  PRIMARY KEY(monday, item)
);

CREATE TABLE IF NOT EXISTS growth_placement (
  code text PRIMARY KEY,
  source text NOT NULL,
  slug text NOT NULL DEFAULT '',
  label text NOT NULL,
  owner_name text NOT NULL,
  active boolean NOT NULL DEFAULT false,
  started date,
  review_on date NOT NULL,
  updated_by bigint NOT NULL REFERENCES app_user(id),
  updated_at timestamptz NOT NULL DEFAULT now(),
  revision integer NOT NULL DEFAULT 1
);
CREATE TABLE IF NOT EXISTS growth_open (
  code text NOT NULL REFERENCES growth_placement(code),
  day date NOT NULL,
  opens integer NOT NULL DEFAULT 0,
  PRIMARY KEY (code, day)
);

-- One cumulative entry per reporting key per week. A second save revises, never adds twice.
CREATE TABLE IF NOT EXISTS growth_effort (
  monday date NOT NULL,
  channel text NOT NULL,
  code text NOT NULL DEFAULT '',
  spend_cents bigint NOT NULL CHECK (spend_cents >= 0),
  minutes integer NOT NULL CHECK (minutes >= 0),
  rate_cents integer NOT NULL CHECK (rate_cents >= 0),
  updated_by bigint NOT NULL REFERENCES app_user(id),
  updated_at timestamptz NOT NULL DEFAULT now(),
  revision integer NOT NULL DEFAULT 1,
  PRIMARY KEY(monday,channel,code)
);
