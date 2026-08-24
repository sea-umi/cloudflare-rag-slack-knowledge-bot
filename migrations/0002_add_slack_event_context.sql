ALTER TABLE processed_slack_events ADD COLUMN slack_user_id TEXT;
ALTER TABLE processed_slack_events ADD COLUMN channel_id TEXT;

CREATE INDEX IF NOT EXISTS idx_processed_slack_events_user
  ON processed_slack_events(slack_user_id);
