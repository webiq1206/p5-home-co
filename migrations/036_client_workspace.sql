-- Additive only. Client publication never changes the ledger or project status.
CREATE TABLE IF NOT EXISTS portal_publication (
  project_id bigint PRIMARY KEY REFERENCES p5_project(id),
  contract_version text,
  drive_root text UNIQUE,
  cabinet_cipher text,
  reviewed_by bigint REFERENCES app_user(id),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS portal_entry (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  project_id bigint NOT NULL REFERENCES p5_project(id),
  actor_id bigint REFERENCES app_user(id),
  contact_id bigint REFERENCES portal_contact(id),
  kind text NOT NULL CHECK(kind IN ('message','progress','milestone','change')),
  body text NOT NULL CHECK(length(body) BETWEEN 1 AND 4000),
  event_on date,
  change_id bigint REFERENCES project_change_order(id),
  change_version text,
  price numeric(14,2),
  decision text CHECK(decision IN ('approved','revision')),
  decision_by bigint REFERENCES portal_contact(id),
  decided_at timestamptz,
  withdrawn_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  request_id uuid NOT NULL UNIQUE,
  CHECK((contact_id IS NULL) <> (actor_id IS NULL)),
  CHECK(contact_id IS NULL OR kind='message'),
  CHECK(kind <> 'change' OR (change_id IS NOT NULL AND change_version IS NOT NULL AND price IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS portal_entry_project_idx ON portal_entry(project_id,id);
CREATE UNIQUE INDEX IF NOT EXISTS portal_pending_change_idx ON portal_entry(change_id,change_version) WHERE withdrawn_at IS NULL;
