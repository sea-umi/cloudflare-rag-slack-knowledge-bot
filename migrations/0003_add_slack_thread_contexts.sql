CREATE TABLE IF NOT EXISTS slack_thread_contexts (
  thread_key TEXT PRIMARY KEY,
  channel_id TEXT NOT NULL,
  thread_ts TEXT NOT NULL,
  owner_user_id TEXT NOT NULL,
  department_id TEXT NOT NULL,
  context_json TEXT NOT NULL DEFAULT '[]',
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  expires_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_slack_thread_contexts_expiry
  ON slack_thread_contexts(expires_at);

CREATE INDEX IF NOT EXISTS idx_slack_thread_contexts_owner
  ON slack_thread_contexts(owner_user_id, channel_id, thread_ts);
