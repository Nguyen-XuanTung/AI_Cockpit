ALTER TABLE sync_devices ADD COLUMN public_key_jwk TEXT;
ALTER TABLE ai_accounts ADD COLUMN deleted_at TEXT;
ALTER TABLE ai_accounts ADD COLUMN disconnected_at TEXT;

CREATE TABLE IF NOT EXISTS deleted_account_tombstones (
  external_identity_key TEXT PRIMARY KEY,
  account_id TEXT NOT NULL,
  deleted_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_ai_accounts_deleted ON ai_accounts(deleted_at);
