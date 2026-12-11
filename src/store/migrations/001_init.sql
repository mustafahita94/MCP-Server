CREATE TABLE IF NOT EXISTS schema_migrations (
  id TEXT PRIMARY KEY,
  applied_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS operations (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  tool_name TEXT NOT NULL,
  request_id TEXT NOT NULL,
  payload_hash TEXT NOT NULL,
  state TEXT NOT NULL,
  result_json TEXT,
  write_status TEXT,
  lease_expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  completed_at TEXT,
  UNIQUE (user_id, tool_name, request_id)
);

CREATE INDEX IF NOT EXISTS idx_operations_state_lease
  ON operations (state, lease_expires_at);

CREATE INDEX IF NOT EXISTS idx_operations_completed_at
  ON operations (completed_at);

CREATE TABLE IF NOT EXISTS google_accounts (
  user_id TEXT PRIMARY KEY,
  google_sub TEXT NOT NULL,
  email TEXT NOT NULL,
  scopes TEXT NOT NULL,
  refresh_token_ciphertext TEXT,
  credential_ref TEXT,
  updated_at TEXT NOT NULL
);
