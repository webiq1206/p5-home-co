CREATE TABLE IF NOT EXISTS p5_staff_walkthrough (
  record_key text PRIMARY KEY,
  lead_id bigint UNIQUE,
  job_id bigint UNIQUE,
  scope_id bigint UNIQUE,
  houzz_id text UNIQUE,
  settings jsonb NOT NULL,
  step integer NOT NULL DEFAULT 0,
  revision integer NOT NULL DEFAULT 1,
  owner_name text NOT NULL,
  due_on date NOT NULL,
  follow_up text NOT NULL DEFAULT '',
  checks jsonb NOT NULL DEFAULT '[]',
  changed_by bigint NOT NULL,
  changed_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS p5_staff_walkthrough_log (
  record_key text NOT NULL,
  revision integer NOT NULL,
  actor_id bigint NOT NULL,
  step integer NOT NULL,
  action text NOT NULL,
  evidence text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (record_key, revision)
);
