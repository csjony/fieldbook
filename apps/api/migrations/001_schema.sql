-- Fieldbook schema. Every tenant-owned table has row-level security, so a
-- query that forgets a WHERE tenant_id = ... still cannot read another
-- company's data. The app runs each request as role fieldbook_app with
-- app.tenant_id set for the transaction.

CREATE EXTENSION IF NOT EXISTS btree_gist;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'fieldbook_app') THEN
    CREATE ROLE fieldbook_app NOLOGIN;
  END IF;
END $$;

CREATE TABLE tenants (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug       text NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9-]{3,40}$'),
  name       text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- API tokens are looked up before a tenant is known, so this table has no
-- RLS and is not granted to the app role. Only SHA-256 hashes are stored.
CREATE TABLE api_tokens (
  token_hash text PRIMARY KEY,
  tenant_id  uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  label      text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE technicians (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id  uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  name       text NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  skills     text[] NOT NULL DEFAULT '{}',
  active     boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE customers (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id  uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  name       text NOT NULL CHECK (length(name) BETWEEN 1 AND 200),
  address    text NOT NULL CHECK (length(address) BETWEEN 1 AND 500),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE jobs (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id       uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  customer_id     uuid NOT NULL REFERENCES customers(id),
  technician_id   uuid REFERENCES technicians(id),
  title           text NOT NULL CHECK (length(title) BETWEEN 1 AND 200),
  notes           text NOT NULL DEFAULT '' CHECK (length(notes) <= 5000),
  status          text NOT NULL DEFAULT 'scheduled'
                  CHECK (status IN ('scheduled', 'en_route', 'in_progress', 'done', 'cancelled')),
  scheduled_start timestamptz NOT NULL,
  scheduled_end   timestamptz NOT NULL,
  overdue         boolean NOT NULL DEFAULT false,
  version         integer NOT NULL DEFAULT 1,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  CHECK (scheduled_end > scheduled_start),
  CHECK (scheduled_end - scheduled_start <= interval '12 hours'),
  -- A technician can never be booked on two overlapping live jobs, even
  -- when two dispatchers assign at the same moment.
  CONSTRAINT no_double_booking EXCLUDE USING gist (
    tenant_id WITH =,
    technician_id WITH =,
    tstzrange(scheduled_start, scheduled_end) WITH &&
  ) WHERE (technician_id IS NOT NULL AND status <> 'cancelled')
);

CREATE INDEX jobs_tenant_start ON jobs (tenant_id, scheduled_start);
CREATE INDEX jobs_tenant_technician ON jobs (tenant_id, technician_id, scheduled_start);

CREATE TABLE notifications (
  id         bigserial PRIMARY KEY,
  tenant_id  uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  job_id     uuid NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
  kind       text NOT NULL CHECK (kind IN ('reminder', 'overdue')),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (job_id, kind, created_at)
);

-- Changes to jobs are queued here in the same transaction and copied to
-- Elasticsearch by the worker, so search never misses a committed change.
CREATE TABLE outbox (
  id           bigserial PRIMARY KEY,
  tenant_id    uuid NOT NULL,
  job_id       uuid NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  processed_at timestamptz
);
CREATE INDEX outbox_pending ON outbox (id) WHERE processed_at IS NULL;

CREATE FUNCTION jobs_touch() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    NEW.updated_at := now();
    NEW.version := OLD.version + 1;
  END IF;
  INSERT INTO outbox (tenant_id, job_id) VALUES (NEW.tenant_id, NEW.id);
  RETURN NEW;
END $$;

CREATE TRIGGER jobs_touch BEFORE INSERT OR UPDATE ON jobs FOR EACH ROW EXECUTE FUNCTION jobs_touch();

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['technicians', 'customers', 'jobs', 'notifications'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format($p$CREATE POLICY tenant_isolation ON %I
      USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
      WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)$p$, t);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE ON %I TO fieldbook_app', t);
  END LOOP;
END $$;

-- The app role sees only its own tenant row. Not FORCEd, so the table owner
-- can still resolve API tokens to tenants before a tenant is known.
ALTER TABLE tenants ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_self ON tenants FOR SELECT TO fieldbook_app
  USING (id = nullif(current_setting('app.tenant_id', true), '')::uuid);
GRANT SELECT ON tenants TO fieldbook_app;
GRANT INSERT ON outbox TO fieldbook_app;
GRANT USAGE ON SEQUENCE outbox_id_seq, notifications_id_seq TO fieldbook_app;
