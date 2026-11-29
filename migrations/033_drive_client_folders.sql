-- Client folders in Google Drive (owner, 29 November 2026).
--
-- Files added to a scope project are copied into one Google Drive folder per
-- client project, and the site links to that folder. Three new tables, so no
-- existing query changes and the site runs unchanged until they exist:
--   drive_connection   - the one Google account the site saves files as.
--                        The refresh token is stored encrypted.
--   scope_drive_folder - which Drive folder belongs to which project, and
--                        whether the site made it, found it or was given it.
--   scope_asset_drive  - each file's copy in Drive: sent once, verified by
--                        checksum, and when the site's own copy was released.
-- Additive only.
CREATE TABLE IF NOT EXISTS drive_connection (
  id             INTEGER PRIMARY KEY CHECK (id = 1),
  refresh_cipher TEXT NOT NULL,
  account_email  TEXT,
  connected_by   BIGINT,
  connected_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS scope_drive_folder (
  project_id  BIGINT PRIMARY KEY REFERENCES scope_project(id),
  folder_id   TEXT NOT NULL,
  folder_name TEXT NOT NULL DEFAULT '',
  source      TEXT NOT NULL DEFAULT 'created' CHECK (source IN ('created', 'matched', 'linked')),
  set_by      BIGINT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS scope_asset_drive (
  asset_id    BIGINT PRIMARY KEY REFERENCES scope_asset(id),
  status      TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'sent', 'failed', 'skipped')),
  file_id     TEXT,
  folder_id   TEXT,
  verified    BOOLEAN NOT NULL DEFAULT false,
  released_at TIMESTAMPTZ,
  error       TEXT,
  attempts    INTEGER NOT NULL DEFAULT 0,
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
