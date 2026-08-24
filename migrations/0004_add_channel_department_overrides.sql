-- 動作確認用。チャンネル全体ではなく、指定したSlackユーザーだけに適用する。
CREATE TABLE IF NOT EXISTS channel_department_overrides (
  channel_id TEXT NOT NULL,
  slack_user_id TEXT NOT NULL,
  department_id TEXT NOT NULL REFERENCES departments(id),
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (channel_id, slack_user_id)
);

CREATE INDEX IF NOT EXISTS idx_channel_department_overrides_active
  ON channel_department_overrides(slack_user_id, active);
