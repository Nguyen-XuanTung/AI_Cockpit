ALTER TABLE ai_accounts ADD COLUMN avatar_url TEXT;

CREATE TABLE IF NOT EXISTS companion_commands (
  id TEXT PRIMARY KEY,
  device_id TEXT,
  command_type TEXT NOT NULL,
  target_account_id TEXT,
  target_identity_key TEXT,
  status TEXT NOT NULL DEFAULT 'pending',
  status_message TEXT NOT NULL DEFAULT '',
  result_account_id TEXT,
  result_email TEXT,
  result_plan_tier TEXT,
  error_code TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_companion_commands_lookup ON companion_commands(status, expires_at);
