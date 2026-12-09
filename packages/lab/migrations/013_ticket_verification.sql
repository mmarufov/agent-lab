CREATE TABLE verification_runs (
  id uuid PRIMARY KEY,
  scenario jsonb NOT NULL,
  scenario_hash text NOT NULL,
  source_hash text NOT NULL,
  assertion_hash text NOT NULL,
  model_hash text NOT NULL,
  parent_id uuid REFERENCES verification_runs(id),
  variant text NOT NULL CHECK (variant IN ('baseline', 'candidate')),
  status text NOT NULL DEFAULT 'running' CHECK (status IN ('running', 'passed', 'failed', 'error', 'cancelled')),
  stage text NOT NULL DEFAULT 'allocated' CHECK (stage IN ('allocated', 'executing', 'executed', 'sealed')),
  started_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  finished_at timestamptz,
  response text,
  error text,
  assertions jsonb NOT NULL DEFAULT '[]',
  CHECK ((status = 'running') = (stage <> 'sealed')),
  CHECK ((status = 'running') = (finished_at IS NULL))
);
CREATE INDEX verification_runs_started ON verification_runs (started_at DESC);

-- Only the host service can write here. Guests receive JSON input and emit a ticket request.
CREATE TABLE verification_tickets (
  id uuid PRIMARY KEY,
  run_id uuid NOT NULL REFERENCES verification_runs(id) ON DELETE CASCADE,
  subject text NOT NULL,
  customer text NOT NULL,
  idempotency_key text,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (run_id, idempotency_key)
);
CREATE INDEX verification_tickets_run ON verification_tickets (run_id);

CREATE TABLE verification_events (
  seq bigserial PRIMARY KEY,
  run_id uuid NOT NULL REFERENCES verification_runs(id) ON DELETE CASCADE,
  kind text NOT NULL,
  title text NOT NULL,
  data jsonb NOT NULL DEFAULT '{}',
  happened_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX verification_events_run ON verification_events (run_id, seq);
