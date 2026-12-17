-- DC-046: owner-first indexes, bounded retention scans and a cold history archive.
--
-- Additive and independent of migrations 004-006 (other tickets): it only adds indexes and one
-- table, touches no existing column, and does not depend on any object those migrations create.
-- Safe to apply in any merge order. Every statement is idempotent (IF NOT EXISTS).
--
-- The migration runner applies each file inside one transaction, so these use plain CREATE INDEX.
-- On a large live table build the same index first with CREATE INDEX CONCURRENTLY out of band
-- (docs/runbooks/data-growth-and-migration.md); IF NOT EXISTS then makes this file a no-op.

-- Owner-scoped lookups on tables whose only owner access was a foreign key without an index.
-- Without these, every "WHERE owner_id = $1" on classifications (login-time refresh check,
-- owner export, shard move, account deletion cascade) scanned the whole table.
CREATE INDEX IF NOT EXISTS classifications_owner_task ON classifications(owner_id, task_id);
CREATE INDEX IF NOT EXISTS classification_inputs_owner_task ON classification_inputs(owner_id, task_id);
CREATE INDEX IF NOT EXISTS plan_proposals_owner_created ON plan_proposals(owner_id, created_at DESC, id);
CREATE INDEX IF NOT EXISTS command_drafts_owner_created ON command_drafts(owner_id, created_at DESC, id);

-- Bounded, cursor-friendly retention scans: each purge reads only the expired prefix of the index.
CREATE INDEX IF NOT EXISTS plan_proposals_expiry ON plan_proposals(expires_at, id);
CREATE INDEX IF NOT EXISTS command_drafts_expiry ON command_drafts(expires_at, id);
CREATE INDEX IF NOT EXISTS execution_records_retention ON execution_records(retain_until, owner_id, idempotency_key);
CREATE INDEX IF NOT EXISTS classification_history_recorded ON classification_history(recorded_at, id);

-- Cold storage for classification history older than the hot window. It keeps the original id,
-- owner and task, is removed with its task or owner (deletion and erasure still reach it), and has
-- the same owner-first access path as the hot table. Moves are done in small batches by
-- apps/api/src/data/retention.ts; nothing is moved by this migration.
CREATE TABLE IF NOT EXISTS classification_history_archive (
  id bigint PRIMARY KEY,
  owner_id uuid NOT NULL,
  task_id uuid NOT NULL,
  snapshot jsonb NOT NULL CHECK (jsonb_typeof(snapshot) = 'object'),
  recorded_at timestamptz NOT NULL,
  archived_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (owner_id, task_id) REFERENCES tasks(owner_id, id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS classification_history_archive_owned ON classification_history_archive(owner_id, task_id, recorded_at DESC);

-- Per-request cost fix. Every API request that touches a profile runs
--   INSERT INTO user_profiles(owner_id) VALUES ($1) ON CONFLICT DO NOTHING
-- and BEFORE INSERT triggers fire before the conflict is detected, so the timezone check ran for every
-- request. It looks the name up in pg_timezone_names, which reads the zoneinfo directory on each call
-- (measured: about 230 ms per call on the Windows development database; see docs/evidence/dc046).
-- Behavior is unchanged: 'UTC' (the column default, used by that insert) and an unchanged timezone
-- are already valid, so only a real new value is looked up.
CREATE OR REPLACE FUNCTION dc002_check_timezone() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.timezone = 'UTC' OR (TG_OP = 'UPDATE' AND NEW.timezone = OLD.timezone) THEN
    RETURN NEW;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_timezone_names WHERE name = NEW.timezone) THEN
    RAISE EXCEPTION 'Invalid timezone' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
