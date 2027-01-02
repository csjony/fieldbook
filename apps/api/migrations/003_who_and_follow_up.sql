-- Fieldbook 3: who made each change, tokens that can be taken back, and follow-ups (reminders and
-- overdue checks) that survive an outage.

-- The name on the API token that made the change; withTenant() sets it for the transaction.
ALTER TABLE job_events ADD COLUMN actor text DEFAULT nullif(current_setting('app.actor', true), '');

ALTER TABLE api_tokens ADD COLUMN revoked_at timestamptz;
CREATE UNIQUE INDEX api_tokens_label ON api_tokens (tenant_id, label) WHERE revoked_at IS NULL;

-- One reminder and one overdue notice per planned start, however often the activity is retried.
ALTER TABLE notifications ADD COLUMN planned_start timestamptz;
CREATE UNIQUE INDEX notifications_once ON notifications (job_id, kind, planned_start);

-- The outbox now feeds two readers that fail separately: search (processed_at) and the job's
-- workflow in Temporal (followed_at). Rows from before were followed when they were written.
ALTER TABLE outbox ADD COLUMN followed_at timestamptz;
UPDATE outbox SET followed_at = now();
CREATE INDEX outbox_unfollowed ON outbox (id) WHERE followed_at IS NULL;
