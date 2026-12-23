-- Fieldbook 2: a history of every change to a job, notes, and a priority.

ALTER TABLE jobs ADD COLUMN priority text NOT NULL DEFAULT 'normal' CHECK (priority IN ('normal', 'urgent'));

-- One row per thing that happened to a job. The trigger below writes most of
-- them, so no code path can change a job without leaving a trace; notes are
-- inserted by the API.
CREATE TABLE job_events (
  id         bigserial PRIMARY KEY,
  tenant_id  uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  job_id     uuid NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
  kind       text NOT NULL CHECK (kind IN ('created', 'assigned', 'unassigned', 'status', 'rescheduled', 'priority', 'note')),
  message    text NOT NULL CHECK (length(message) BETWEEN 1 AND 2000),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX job_events_job ON job_events (job_id, id);

CREATE FUNCTION jobs_history() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  tech text;
BEGIN
  IF TG_OP = 'INSERT' THEN
    INSERT INTO job_events (tenant_id, job_id, kind, message) VALUES (NEW.tenant_id, NEW.id, 'created', 'Job booked');
  END IF;
  IF NEW.technician_id IS DISTINCT FROM (CASE WHEN TG_OP = 'UPDATE' THEN OLD.technician_id END) AND NEW.technician_id IS NOT NULL THEN
    SELECT name INTO tech FROM technicians WHERE id = NEW.technician_id;
    INSERT INTO job_events (tenant_id, job_id, kind, message) VALUES (NEW.tenant_id, NEW.id, 'assigned', 'Assigned to ' || coalesce(tech, 'a technician'));
  ELSIF TG_OP = 'UPDATE' AND OLD.technician_id IS NOT NULL AND NEW.technician_id IS NULL THEN
    INSERT INTO job_events (tenant_id, job_id, kind, message) VALUES (NEW.tenant_id, NEW.id, 'unassigned', 'Taken off the technician''s day');
  END IF;
  IF TG_OP = 'UPDATE' THEN
    IF NEW.status IS DISTINCT FROM OLD.status THEN
      INSERT INTO job_events (tenant_id, job_id, kind, message) VALUES (NEW.tenant_id, NEW.id, 'status',
        CASE NEW.status WHEN 'en_route' THEN 'Technician on the way' WHEN 'in_progress' THEN 'Work started'
          WHEN 'done' THEN 'Job finished' WHEN 'cancelled' THEN 'Job cancelled' ELSE 'Back to scheduled' END);
    END IF;
    IF NEW.scheduled_start IS DISTINCT FROM OLD.scheduled_start OR NEW.scheduled_end IS DISTINCT FROM OLD.scheduled_end THEN
      INSERT INTO job_events (tenant_id, job_id, kind, message) VALUES (NEW.tenant_id, NEW.id, 'rescheduled', 'Moved in the schedule');
    END IF;
    IF NEW.priority IS DISTINCT FROM OLD.priority THEN
      INSERT INTO job_events (tenant_id, job_id, kind, message) VALUES (NEW.tenant_id, NEW.id, 'priority',
        CASE NEW.priority WHEN 'urgent' THEN 'Marked urgent' ELSE 'No longer urgent' END);
    END IF;
  END IF;
  RETURN NULL;
END $$;

CREATE TRIGGER jobs_history AFTER INSERT OR UPDATE ON jobs FOR EACH ROW EXECUTE FUNCTION jobs_history();

ALTER TABLE job_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE job_events FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON job_events
  USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);
GRANT SELECT, INSERT ON job_events TO fieldbook_app;
GRANT USAGE ON SEQUENCE job_events_id_seq TO fieldbook_app;
