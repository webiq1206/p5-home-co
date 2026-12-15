-- Short-lived, encrypted authorizations are separate from active Drive access.
CREATE TABLE IF NOT EXISTS drive_verification (
  actor_id bigint PRIMARY KEY REFERENCES app_user(id) ON DELETE CASCADE,
  encrypted_grant text NOT NULL,
  expires_at timestamptz NOT NULL,
  problem text NOT NULL
);
