CREATE TABLE verification_proposals (
  id uuid PRIMARY KEY,
  run_id uuid NOT NULL REFERENCES verification_runs(id),
  status text NOT NULL CHECK (status IN ('generating','proposed','failed')),
  source text,
  diff text,
  model text,
  error text,
  duration_ms integer,
  started_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CHECK ((status = 'proposed') = (source IS NOT NULL AND diff IS NOT NULL))
);
CREATE UNIQUE INDEX verification_one_active_proposal ON verification_proposals (run_id) WHERE status = 'generating';
CREATE INDEX verification_proposals_run ON verification_proposals (run_id, started_at DESC);
CREATE TABLE verification_launches (
  run_id uuid PRIMARY KEY REFERENCES verification_runs(id),
  workflow_id text UNIQUE,
  source text NOT NULL,
  candidate_id uuid REFERENCES verification_proposals(id)
);
