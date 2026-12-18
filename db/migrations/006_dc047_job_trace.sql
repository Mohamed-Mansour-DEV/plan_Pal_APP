-- DC-047: the request that queued a job, so its worker log lines carry the same ID.
ALTER TABLE jobs ADD COLUMN trace_id uuid;
