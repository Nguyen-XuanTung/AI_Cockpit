PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS owner_profile (
  id TEXT PRIMARY KEY,
  timezone TEXT NOT NULL DEFAULT 'Asia/Ho_Chi_Minh',
  theme TEXT NOT NULL DEFAULT 'system',
  default_poll_interval_seconds INTEGER NOT NULL DEFAULT 900,
  stale_threshold_minutes INTEGER NOT NULL DEFAULT 45,
  snapshot_retention_days INTEGER NOT NULL DEFAULT 45,
  prolonged_failure_minutes INTEGER NOT NULL DEFAULT 120,
  global_notifications_enabled INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,
  token_hash TEXT NOT NULL UNIQUE,
  device_label TEXT NOT NULL,
  user_agent TEXT NOT NULL DEFAULT '',
  ip_hint TEXT NOT NULL DEFAULT '',
  auth_key_fp TEXT,
  expires_at TEXT NOT NULL,
  revoked_at TEXT,
  last_seen_at TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sessions_active ON sessions(revoked_at, expires_at);

CREATE TABLE IF NOT EXISTS device_pair_codes (
  id TEXT PRIMARY KEY,
  code_hash TEXT NOT NULL UNIQUE,
  purpose TEXT NOT NULL DEFAULT 'session',
  device_label TEXT NOT NULL DEFAULT 'Thiết bị',
  expires_at TEXT NOT NULL,
  consumed_at TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS auth_handoff_tokens (
  id TEXT PRIMARY KEY,
  token_hash TEXT NOT NULL UNIQUE,
  source_system TEXT NOT NULL DEFAULT 'lifehub',
  expires_at TEXT NOT NULL,
  consumed_at TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sync_devices (
  id TEXT PRIMARY KEY,
  device_name TEXT NOT NULL,
  platform TEXT NOT NULL DEFAULT 'windows',
  agent_version TEXT NOT NULL DEFAULT '1.0.0',
  agy_cli_version TEXT,
  token_hash TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL DEFAULT 'active',
  poll_interval_seconds INTEGER NOT NULL DEFAULT 900,
  last_seen_at TEXT,
  last_sync_at TEXT,
  last_error TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  revoked_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_sync_devices_status ON sync_devices(status, revoked_at);

CREATE TABLE IF NOT EXISTS sync_nonces (
  nonce TEXT PRIMARY KEY,
  device_id TEXT NOT NULL,
  created_at_ms INTEGER NOT NULL,
  FOREIGN KEY (device_id) REFERENCES sync_devices(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_sync_nonces_time ON sync_nonces(created_at_ms);

CREATE TABLE IF NOT EXISTS ai_accounts (
  id TEXT PRIMARY KEY,
  external_identity_key TEXT UNIQUE,
  email TEXT,
  share_email_to_cloud INTEGER NOT NULL DEFAULT 0,
  display_name TEXT NOT NULL,
  avatar_icon TEXT NOT NULL DEFAULT 'Cpu',
  color TEXT NOT NULL DEFAULT '#315C49',
  plan_tier TEXT NOT NULL DEFAULT 'unknown',
  plan_source TEXT NOT NULL DEFAULT 'unknown',
  connection_status TEXT NOT NULL DEFAULT 'pending',
  account_group TEXT NOT NULL DEFAULT 'Cá nhân',
  tags_json TEXT NOT NULL DEFAULT '[]',
  notes TEXT NOT NULL DEFAULT '',
  is_favorite INTEGER NOT NULL DEFAULT 0,
  sort_order INTEGER NOT NULL DEFAULT 100,
  last_authenticated_at TEXT,
  last_synced_at TEXT,
  last_live_data_at TEXT,
  last_error_code TEXT,
  last_error_message TEXT,
  refresh_requested_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_ai_accounts_order ON ai_accounts(sort_order, created_at);
CREATE INDEX IF NOT EXISTS idx_ai_accounts_plan ON ai_accounts(plan_tier, connection_status);

CREATE TABLE IF NOT EXISTS account_notification_prefs (
  account_id TEXT PRIMARY KEY,
  enabled INTEGER NOT NULL DEFAULT 1,
  notify_below_20 INTEGER NOT NULL DEFAULT 1,
  notify_below_10 INTEGER NOT NULL DEFAULT 1,
  notify_exhausted INTEGER NOT NULL DEFAULT 1,
  notify_reset_observed INTEGER NOT NULL DEFAULT 1,
  notify_auth_required INTEGER NOT NULL DEFAULT 1,
  notify_sync_failure INTEGER NOT NULL DEFAULT 1,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (account_id) REFERENCES ai_accounts(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS quota_groups (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL,
  provider_id TEXT NOT NULL,
  quota_category TEXT NOT NULL,
  group_key TEXT NOT NULL,
  group_name TEXT NOT NULL,
  bucket_id TEXT NOT NULL,
  bucket_name TEXT NOT NULL,
  window_type TEXT NOT NULL,
  model_names_json TEXT NOT NULL DEFAULT '[]',
  remaining_percent REAL,
  remaining_amount REAL,
  total_amount REAL,
  unit TEXT NOT NULL DEFAULT 'percent',
  reset_at_utc TEXT,
  availability_status TEXT NOT NULL DEFAULT 'unknown',
  data_source TEXT NOT NULL DEFAULT 'cached',
  fetched_at TEXT NOT NULL,
  raw_description TEXT NOT NULL DEFAULT '',
  FOREIGN KEY (account_id) REFERENCES ai_accounts(id) ON DELETE CASCADE,
  UNIQUE(account_id, quota_category, group_key, bucket_id)
);
CREATE INDEX IF NOT EXISTS idx_quota_groups_account ON quota_groups(account_id, quota_category);

CREATE TABLE IF NOT EXISTS quota_snapshots (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL,
  provider_id TEXT NOT NULL,
  quota_category TEXT NOT NULL,
  group_key TEXT NOT NULL,
  group_name TEXT NOT NULL,
  bucket_id TEXT NOT NULL,
  window_type TEXT NOT NULL,
  remaining_percent REAL,
  remaining_amount REAL,
  total_amount REAL,
  percent_delta REAL,
  reset_observed INTEGER NOT NULL DEFAULT 0,
  reset_at_utc TEXT,
  data_source TEXT NOT NULL,
  captured_at TEXT NOT NULL,
  FOREIGN KEY (account_id) REFERENCES ai_accounts(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_snapshots_account_time ON quota_snapshots(account_id, captured_at DESC);
CREATE INDEX IF NOT EXISTS idx_snapshots_captured ON quota_snapshots(captured_at);

CREATE TABLE IF NOT EXISTS sync_logs (
  id TEXT PRIMARY KEY,
  account_id TEXT,
  device_id TEXT,
  level TEXT NOT NULL,
  code TEXT NOT NULL,
  message TEXT NOT NULL,
  created_at TEXT NOT NULL,
  FOREIGN KEY (account_id) REFERENCES ai_accounts(id) ON DELETE CASCADE,
  FOREIGN KEY (device_id) REFERENCES sync_devices(id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS idx_sync_logs_time ON sync_logs(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_sync_logs_account ON sync_logs(account_id, created_at DESC);

CREATE TABLE IF NOT EXISTS alert_events (
  id TEXT PRIMARY KEY,
  account_id TEXT,
  alert_type TEXT NOT NULL,
  dedup_key TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  dispatched_to_lifehub INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  FOREIGN KEY (account_id) REFERENCES ai_accounts(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_alert_events_time ON alert_events(created_at DESC);

CREATE TABLE IF NOT EXISTS rate_limits (
  bucket_key TEXT PRIMARY KEY,
  window_start_ms INTEGER NOT NULL,
  count INTEGER NOT NULL
);
