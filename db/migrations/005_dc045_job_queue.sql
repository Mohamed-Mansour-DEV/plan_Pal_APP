-- DC-045: the DC-002 `jobs` table becomes the durable queue. A job row is written
-- in the same transaction as the change that asks for it, so no request is lost
-- between the database and a separate broker.
-- (004 is DC-040's account erasure migration, on its own branch.)
ALTER TABLE jobs
  ADD COLUMN task_id uuid,
  ADD COLUMN available_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN started_at timestamptz,
  -- Set while a worker holds the job. A result is accepted only with the current token.
  ADD COLUMN lease_token uuid,
  ADD COLUMN lease_expires_at timestamptz,
  ADD CONSTRAINT jobs_task_owned FOREIGN KEY (owner_id, task_id) REFERENCES tasks(owner_id, id) ON DELETE CASCADE;

-- Deduplication: one active job per owner, kind and task.
CREATE UNIQUE INDEX jobs_one_active_per_task ON jobs(owner_id, kind, task_id)
  WHERE state IN ('queued','running') AND task_id IS NOT NULL;
CREATE INDEX jobs_due ON jobs(kind, available_at, owner_id) WHERE state = 'queued';
CREATE INDEX jobs_leases ON jobs(lease_expires_at) WHERE state = 'running';
CREATE INDEX jobs_owner_started ON jobs(owner_id, started_at DESC) WHERE started_at IS NOT NULL;
CREATE INDEX jobs_finished ON jobs(updated_at) WHERE state IN ('succeeded','failed','cancelled');
