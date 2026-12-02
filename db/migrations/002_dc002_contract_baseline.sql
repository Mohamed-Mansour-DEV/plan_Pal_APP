-- DC-002 schema only. Run through the DC-001 migration runner after integration.
-- Requires PostgreSQL 15+ and permission to install btree_gist.
CREATE EXTENSION IF NOT EXISTS btree_gist;

CREATE TABLE user_profiles (
  owner_id uuid PRIMARY KEY,
  version bigint NOT NULL DEFAULT 1 CHECK (version > 0 AND version <= 9007199254740991),
  timezone text NOT NULL DEFAULT 'UTC',
  context_version bigint NOT NULL DEFAULT 1 CHECK (context_version > 0),
  schedule_version bigint NOT NULL DEFAULT 1 CHECK (schedule_version > 0),
  planning_gap_minutes integer NOT NULL DEFAULT 10 CHECK (planning_gap_minutes BETWEEN 0 AND 60)
);
CREATE FUNCTION dc002_check_timezone() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_timezone_names WHERE name = NEW.timezone) THEN
    RAISE EXCEPTION 'Invalid timezone' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER profile_timezone BEFORE INSERT OR UPDATE OF timezone ON user_profiles
  FOR EACH ROW EXECUTE FUNCTION dc002_check_timezone();

CREATE TABLE profile_goals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), owner_id uuid NOT NULL REFERENCES user_profiles ON DELETE CASCADE,
  title text NOT NULL CHECK (length(btrim(title)) BETWEEN 1 AND 120),
  description text CHECK (length(description) <= 2000), active boolean NOT NULL DEFAULT true,
  UNIQUE (owner_id, id)
);
CREATE TABLE profile_responsibilities (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), owner_id uuid NOT NULL REFERENCES user_profiles ON DELETE CASCADE,
  title text NOT NULL CHECK (length(btrim(title)) BETWEEN 1 AND 120),
  description text CHECK (length(description) <= 2000), active boolean NOT NULL DEFAULT true,
  UNIQUE (owner_id, id)
);
CREATE FUNCTION dc002_active_context_limit() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE n integer;
BEGIN
  -- Serialize count checks for concurrent writes belonging to this owner.
  PERFORM 1 FROM user_profiles WHERE owner_id = NEW.owner_id FOR NO KEY UPDATE;
  IF TG_TABLE_NAME = 'profile_goals' THEN
    SELECT count(*) INTO n FROM profile_goals WHERE owner_id = NEW.owner_id AND active;
  ELSE
    SELECT count(*) INTO n FROM profile_responsibilities WHERE owner_id = NEW.owner_id AND active;
  END IF;
  IF n > 5 THEN RAISE EXCEPTION 'At most five active context entries' USING ERRCODE = '23514'; END IF;
  RETURN NEW;
END $$;
CREATE CONSTRAINT TRIGGER goal_active_limit AFTER INSERT OR UPDATE ON profile_goals
  DEFERRABLE INITIALLY IMMEDIATE FOR EACH ROW EXECUTE FUNCTION dc002_active_context_limit();
CREATE CONSTRAINT TRIGGER responsibility_active_limit AFTER INSERT OR UPDATE ON profile_responsibilities
  DEFERRABLE INITIALLY IMMEDIATE FOR EACH ROW EXECUTE FUNCTION dc002_active_context_limit();

CREATE TABLE task_lists (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), owner_id uuid NOT NULL REFERENCES user_profiles ON DELETE CASCADE,
  name text NOT NULL CHECK (name = btrim(name) AND name !~ '^[[:space:]]|[[:space:]]$' AND length(name) BETWEEN 1 AND 80),
  sort_order integer NOT NULL DEFAULT 0 CHECK (sort_order >= 0), archived_at timestamptz,
  version bigint NOT NULL DEFAULT 1 CHECK (version > 0), is_inbox boolean NOT NULL DEFAULT false,
  UNIQUE (owner_id, id), CHECK (NOT is_inbox OR archived_at IS NULL)
);
CREATE UNIQUE INDEX one_inbox_per_owner ON task_lists(owner_id) WHERE is_inbox;
CREATE FUNCTION dc002_create_inbox() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO task_lists(owner_id, name, is_inbox) VALUES (NEW.owner_id, 'Inbox', true);
  RETURN NEW;
END $$;
CREATE TRIGGER create_owner_inbox AFTER INSERT ON user_profiles FOR EACH ROW EXECUTE FUNCTION dc002_create_inbox();
CREATE FUNCTION dc002_protect_inbox() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  -- Account cascade deletion is allowed; individual Inbox deletion/conversion is not.
  IF OLD.is_inbox AND EXISTS (SELECT 1 FROM user_profiles WHERE owner_id = OLD.owner_id) THEN
    IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'Inbox cannot be deleted' USING ERRCODE = '23514'; END IF;
    IF NEW.owner_id <> OLD.owner_id OR NOT NEW.is_inbox OR NEW.archived_at IS NOT NULL THEN
      RAISE EXCEPTION 'Inbox identity must be preserved' USING ERRCODE = '23514';
    END IF;
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER protect_owner_inbox BEFORE DELETE OR UPDATE ON task_lists FOR EACH ROW EXECUTE FUNCTION dc002_protect_inbox();

CREATE TABLE tasks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), owner_id uuid NOT NULL REFERENCES user_profiles ON DELETE CASCADE,
  list_id uuid NOT NULL, title text NOT NULL CHECK (title = btrim(title) AND title !~ '^[[:space:]]|[[:space:]]$' AND length(title) BETWEEN 1 AND 120),
  notes text NOT NULL DEFAULT '' CHECK (length(notes) <= 2000),
  duration_minutes integer CHECK (duration_minutes BETWEEN 15 AND 480), due_at timestamptz,
  goal_id uuid, consequence text CHECK (length(consequence) <= 500),
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open','completed')),
  version bigint NOT NULL DEFAULT 1 CHECK (version > 0), created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(), completed_at timestamptz,
  UNIQUE (owner_id, id),
  FOREIGN KEY (owner_id, list_id) REFERENCES task_lists(owner_id, id),
  FOREIGN KEY (owner_id, goal_id) REFERENCES profile_goals(owner_id, id),
  CHECK ((status = 'completed') = (completed_at IS NOT NULL))
);
CREATE FUNCTION dc002_task_default_inbox() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.list_id IS NULL THEN SELECT id INTO NEW.list_id FROM task_lists WHERE owner_id = NEW.owner_id AND is_inbox; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER task_inbox BEFORE INSERT ON tasks FOR EACH ROW EXECUTE FUNCTION dc002_task_default_inbox();
CREATE INDEX tasks_owner_keyset ON tasks(owner_id, created_at, id);
CREATE INDEX tasks_owner_status ON tasks(owner_id, status, created_at, id);
CREATE INDEX tasks_owner_list ON tasks(owner_id, list_id, created_at, id);

CREATE TABLE classifications (
  task_id uuid PRIMARY KEY, owner_id uuid NOT NULL,
  important boolean, urgent boolean, quadrant text CHECK (quadrant IN ('Q1','Q2','Q3','Q4')),
  state text NOT NULL DEFAULT 'manual_required' CHECK (state IN ('manual_required','pending','classified','needs_clarification','failed')),
  source text CHECK (source IN ('manual','evidence_policy')),
  explanation text NOT NULL DEFAULT '' CHECK (length(explanation) <= 2000),
  reason_codes text[] NOT NULL DEFAULT '{}', evidence_refs jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(evidence_refs) = 'array'),
  evidence jsonb CHECK (jsonb_typeof(evidence) = 'object'), policy_version text, context_version bigint NOT NULL CHECK (context_version > 0),
  model_id text, classified_at timestamptz, important_lock boolean NOT NULL DEFAULT false, urgent_lock boolean NOT NULL DEFAULT false,
  stale boolean NOT NULL DEFAULT false,
  FOREIGN KEY (owner_id, task_id) REFERENCES tasks(owner_id, id) ON DELETE CASCADE,
  CONSTRAINT quadrant_boolean_invariant CHECK (quadrant IS NOT DISTINCT FROM
    CASE WHEN important IS NULL OR urgent IS NULL THEN NULL
      WHEN important AND urgent THEN 'Q1' WHEN important AND NOT urgent THEN 'Q2'
      WHEN NOT important AND urgent THEN 'Q3' ELSE 'Q4' END),
  CHECK (state <> 'classified' OR (quadrant IS NOT NULL AND source IS NOT NULL AND classified_at IS NOT NULL)),
  CHECK (state <> 'manual_required' OR (quadrant IS NULL AND source IS NULL))
);
CREATE TABLE classification_history (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, owner_id uuid NOT NULL, task_id uuid NOT NULL,
  snapshot jsonb NOT NULL CHECK (jsonb_typeof(snapshot) = 'object'), recorded_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (owner_id, task_id) REFERENCES tasks(owner_id, id) ON DELETE CASCADE
);
CREATE INDEX classification_history_owned ON classification_history(owner_id, task_id, recorded_at DESC);

CREATE TABLE availability (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), owner_id uuid NOT NULL REFERENCES user_profiles ON DELETE CASCADE,
  start_at timestamptz NOT NULL, end_at timestamptz NOT NULL,
  version bigint NOT NULL DEFAULT 1 CHECK (version > 0), UNIQUE (owner_id, id), CHECK (end_at > start_at),
  EXCLUDE USING gist (owner_id WITH =, tstzrange(start_at, end_at, '[)') WITH &&)
);
CREATE TABLE schedule_blocks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), owner_id uuid NOT NULL, task_id uuid NOT NULL UNIQUE,
  start_at timestamptz NOT NULL, end_at timestamptz NOT NULL,
  source text NOT NULL CHECK (source IN ('manual','auto')), locked boolean NOT NULL DEFAULT false,
  version bigint NOT NULL DEFAULT 1 CHECK (version > 0), CHECK (end_at > start_at),
  FOREIGN KEY (owner_id, task_id) REFERENCES tasks(owner_id, id) ON DELETE CASCADE,
  EXCLUDE USING gist (owner_id WITH =, tstzrange(start_at, end_at, '[)') WITH &&)
);
CREATE INDEX schedule_blocks_owned_time ON schedule_blocks(owner_id, start_at, id);

CREATE TABLE plan_proposals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), owner_id uuid NOT NULL REFERENCES user_profiles ON DELETE CASCADE,
  version bigint NOT NULL DEFAULT 1 CHECK (version > 0), input_versions jsonb NOT NULL CHECK (jsonb_typeof(input_versions) = 'object'),
  placements jsonb NOT NULL CHECK (jsonb_typeof(placements) = 'array'), unchanged_blocks jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(unchanged_blocks) = 'array'),
  unplaced jsonb NOT NULL CHECK (jsonb_typeof(unplaced) = 'array'), warnings jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(warnings) = 'array'),
  created_at timestamptz NOT NULL DEFAULT now(), expires_at timestamptz NOT NULL DEFAULT now() + interval '10 minutes', CHECK (expires_at > created_at)
);
CREATE TABLE command_drafts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), owner_id uuid NOT NULL REFERENCES user_profiles ON DELETE CASCADE,
  intent text CHECK (intent IN ('create_task','edit_task','complete_task','reopen_task','schedule','reschedule','unschedule','generate_plan')),
  payload jsonb CHECK (jsonb_typeof(payload) = 'object'), candidates jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(candidates) = 'array'),
  clarification_questions jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(clarification_questions) = 'array'),
  version bigint NOT NULL DEFAULT 1 CHECK (version > 0), created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL DEFAULT now() + interval '10 minutes', CHECK (expires_at > created_at),
  CHECK (intent IS NOT NULL OR payload IS NULL), CHECK (payload IS NOT NULL OR jsonb_array_length(clarification_questions) > 0)
);
CREATE TABLE execution_records (
  owner_id uuid NOT NULL REFERENCES user_profiles ON DELETE CASCADE,
  idempotency_key text NOT NULL CHECK (length(idempotency_key) BETWEEN 1 AND 200 AND idempotency_key ~ '^[A-Za-z0-9._:-]+$'),
  payload_hash text NOT NULL CHECK (payload_hash ~ '^[a-f0-9]{64}$'), result jsonb NOT NULL CHECK (jsonb_typeof(result) = 'object'),
  created_at timestamptz NOT NULL DEFAULT now(), retain_until timestamptz NOT NULL DEFAULT now() + interval '24 hours',
  PRIMARY KEY (owner_id, idempotency_key), CHECK (retain_until >= created_at + interval '24 hours')
);
CREATE TABLE consents (
  owner_id uuid PRIMARY KEY REFERENCES user_profiles ON DELETE CASCADE, version bigint NOT NULL DEFAULT 1 CHECK (version > 0),
  ai_sharing boolean NOT NULL DEFAULT false, document_version text NOT NULL CHECK (length(document_version) BETWEEN 1 AND 100),
  granted_at timestamptz, revoked_at timestamptz,
  CHECK (NOT ai_sharing OR (granted_at IS NOT NULL AND revoked_at IS NULL))
);
CREATE TABLE jobs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), owner_id uuid NOT NULL REFERENCES user_profiles ON DELETE CASCADE,
  version bigint NOT NULL DEFAULT 1 CHECK (version > 0), kind text NOT NULL CHECK (kind IN ('classification','transcription','planning')),
  state text NOT NULL CHECK (state IN ('queued','running','succeeded','failed','cancelled')),
  source_version bigint NOT NULL CHECK (source_version > 0), context_version bigint NOT NULL CHECK (context_version > 0),
  attempt integer NOT NULL DEFAULT 0 CHECK (attempt >= 0), max_attempts integer NOT NULL CHECK (max_attempts > 0),
  result jsonb, error jsonb, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (attempt <= max_attempts),
  CHECK ((state = 'succeeded') = (result IS NOT NULL)), CHECK (result IS NULL OR jsonb_typeof(result) = 'object'),
  CHECK ((state = 'failed') = (error IS NOT NULL)), CHECK (error IS NULL OR jsonb_typeof(error) = 'object')
);
CREATE INDEX jobs_owned_state ON jobs(owner_id, state, created_at, id);
CREATE TABLE account_deletion_receipts (
  receipt_id uuid PRIMARY KEY DEFAULT gen_random_uuid(), owner_id uuid REFERENCES user_profiles ON DELETE SET NULL,
  state text NOT NULL CHECK (state IN ('requested','processing','completed')),
  requested_at timestamptz NOT NULL DEFAULT now(), completed_at timestamptz,
  CHECK ((state = 'completed') = (completed_at IS NOT NULL))
);
CREATE TABLE deletion_verification_tokens (
  token_hash text PRIMARY KEY CHECK (token_hash ~ '^[a-f0-9]{64}$'),
  receipt_id uuid NOT NULL REFERENCES account_deletion_receipts ON DELETE CASCADE,
  purpose text NOT NULL CHECK (purpose IN ('verify_request','read_receipt')),
  expires_at timestamptz NOT NULL, used_at timestamptz
);

-- Read model: classification_status has one source of truth, not a second mutable column.
CREATE VIEW task_contract_rows AS
SELECT t.*, c.state AS classification_status FROM tasks t JOIN classifications c ON c.task_id = t.id AND c.owner_id = t.owner_id;

-- No auth integration, provider calls, scheduler, optimistic-update handler, plan-apply
-- transaction or migration runner is implemented here. These belong to upstream/domain tickets.
