-- DC-065: one authoritative budget ledger for every paid provider request.
-- Expand-only: new tables and functions, nothing existing is altered (two indexes are added to the DC-048 window tables). DC-048 counters (008) and DC-058
-- plan counters (013) keep working; the ledger adds the money and token ceilings, concurrency, request
-- windows and the operation-level reserve / commit / reconcile trail beside them, in the same transaction.
-- Nothing here stores text, audio, titles or any other content: numbers, labels and ids only.
-- (015 and 016 are taken by open pull requests; if merge order changes, rename this file and the list in
-- scripts/contracts/test-db.mjs. Content does not depend on its number.)

-- Usage periods, one definition for every counter family. UTC, by the database clock, so every replica agrees.
--   day    = DC-048 daily window (usage_quota_*.window_start with window_seconds = 86400)
--   month  = DC-058 plan period (plan_usage.period_start)
CREATE FUNCTION budget_period_start(kind text, at timestamptz DEFAULT now()) RETURNS timestamptz
LANGUAGE sql STABLE AS $$
  SELECT CASE kind
    WHEN 'day'   THEN date_trunc('day',   at AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'
    WHEN 'month' THEN date_trunc('month', at AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'
  END
$$;
CREATE FUNCTION budget_period_end(kind text, at timestamptz DEFAULT now()) RETURNS timestamptz
LANGUAGE sql STABLE AS $$
  SELECT CASE kind
    WHEN 'day'   THEN (date_trunc('day',   at AT TIME ZONE 'UTC') + interval '1 day')   AT TIME ZONE 'UTC'
    WHEN 'month' THEN (date_trunc('month', at AT TIME ZONE 'UTC') + interval '1 month') AT TIME ZONE 'UTC'
  END
$$;

-- Versioned policy. The built-in defaults (apps/api/src/modules/usage/budget-policy.ts, all ASSUMED) apply when
-- this table is empty. A row holds a PARTIAL document that is merged over the defaults, so an operator changes
-- one ceiling by adding a row with the next version. Rows are append-only: the row in force at a reservation
-- is the highest version whose effective_from has passed, and the reservation stores that version.
CREATE TABLE budget_policy (
  version integer PRIMARY KEY CHECK (version > 0),
  effective_from timestamptz NOT NULL DEFAULT now(),
  -- false until the owner has approved the values (unit economics, Section 20.2).
  approved boolean NOT NULL DEFAULT false,
  note text NOT NULL CHECK (char_length(note) BETWEEN 1 AND 200),
  doc jsonb NOT NULL CHECK (jsonb_typeof(doc) = 'object'),
  recorded_at timestamptz NOT NULL DEFAULT now()
);

-- Per-owner money, token and concurrency counters, one row per owner, period kind, payer and period.
-- money is in micro-USD from the DC-048 price book (ASSUMED prices). reserved = worst case of open
-- reservations; spent = incurred cost of closed ones (a failed call keeps its cost here).
-- Day rows count every payer together (payer 'all'). Month rows are kept per payer class, so each class's monthly
-- ceiling bounds only what that class paid for: plan use cannot spend the ceiling of units the person bought.
CREATE TABLE budget_period_owner (
  owner_id uuid NOT NULL REFERENCES user_profiles(owner_id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('day','month')),
  payer text NOT NULL CHECK (payer IN ('all','pro','pro_plus','wallet','funded')),
  period_start timestamptz NOT NULL,
  period_end timestamptz NOT NULL CHECK (period_end > period_start),
  reserved_micros bigint NOT NULL DEFAULT 0 CHECK (reserved_micros >= 0),
  spent_micros bigint NOT NULL DEFAULT 0 CHECK (spent_micros >= 0),
  reserved_tokens bigint NOT NULL DEFAULT 0 CHECK (reserved_tokens >= 0),
  spent_tokens bigint NOT NULL DEFAULT 0 CHECK (spent_tokens >= 0),
  -- foreground operations in flight (day rows only); reaped by reconcile after a crash.
  open_operations integer NOT NULL DEFAULT 0 CHECK (open_operations >= 0),
  CHECK ((kind = 'day') = (payer = 'all')),
  PRIMARY KEY (owner_id, kind, payer, period_start)
);

-- The same for the whole system (global provider budget). No owner column.
CREATE TABLE budget_period_global (
  kind text NOT NULL CHECK (kind IN ('day','month')),
  period_start timestamptz NOT NULL,
  period_end timestamptz NOT NULL CHECK (period_end > period_start),
  reserved_micros bigint NOT NULL DEFAULT 0 CHECK (reserved_micros >= 0),
  spent_micros bigint NOT NULL DEFAULT 0 CHECK (spent_micros >= 0),
  open_operations integer NOT NULL DEFAULT 0 CHECK (open_operations >= 0),
  PRIMARY KEY (kind, period_start)
);

-- Per-owner request windows for the paid provider routes, shared by every API replica
-- (the in-memory OwnerThrottle of DC-029 stays as a cheap first line). Fixed windows from the database clock.
CREATE TABLE budget_rate_owner (
  owner_id uuid NOT NULL REFERENCES user_profiles(owner_id) ON DELETE CASCADE,
  bucket text NOT NULL CHECK (bucket IN ('command','voice')),
  window_seconds integer NOT NULL CHECK (window_seconds > 0),
  window_start timestamptz NOT NULL,
  used bigint NOT NULL CHECK (used >= 0),
  PRIMARY KEY (owner_id, bucket, window_seconds, window_start)
);
-- Finished windows are deleted by the retention job (purgeExpired), which reads them by start time. The same index is
-- added to the DC-048 window tables, whose finished windows the same job now deletes too.
CREATE INDEX budget_rate_owner_window ON budget_rate_owner(window_start);
CREATE INDEX usage_quota_owner_window ON usage_quota_owner(window_start);
CREATE INDEX usage_quota_global_window ON usage_quota_global(window_start);

-- One row per reservation; operation_id is the idempotency key. State moves forward only:
--   reserved -> committed   the provider answered; cost reported or estimated
--   reserved -> failed      the provider call failed; customer units released, incurred cost kept
--   reserved -> unknown     timeout: money stays reserved (worst case) until reconcile
--   reserved|unknown -> reconciled   closed by the reconcile job or by a provider report
CREATE TABLE budget_reservation (
  operation_id uuid PRIMARY KEY,
  owner_id uuid NOT NULL REFERENCES user_profiles(owner_id) ON DELETE CASCADE,
  feature text NOT NULL CHECK (feature IN ('command','voice','classification')),
  provider text NOT NULL CHECK (provider ~ '^[A-Za-z0-9._:-]{1,40}$'),
  model text NOT NULL CHECK (model ~ '^[A-Za-z0-9._:-]{1,100}$'),
  -- who pays: a Pro / Pro Plus plan, bought units, or a funded test account
  class text CHECK (class IN ('pro','pro_plus','wallet','funded')),
  state text NOT NULL DEFAULT 'reserved' CHECK (state IN ('reserved','unknown','committed','failed','reconciled')),
  est_input_tokens bigint NOT NULL CHECK (est_input_tokens >= 0),
  est_output_tokens bigint NOT NULL CHECK (est_output_tokens >= 0),
  audio_seconds bigint NOT NULL CHECK (audio_seconds >= 0),
  est_micros bigint NOT NULL CHECK (est_micros >= 0),
  price_version text NOT NULL CHECK (price_version ~ '^[A-Za-z0-9._:-]{1,60}$'),
  policy_version integer NOT NULL CHECK (policy_version >= 0), -- 0 = built-in defaults
  day_start timestamptz NOT NULL,
  month_start timestamptz NOT NULL,
  holds_slot boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  unknown_at timestamptz,
  settled_at timestamptz,
  CHECK ((state IN ('committed','failed','reconciled')) = (settled_at IS NOT NULL)),
  CHECK (state <> 'unknown' OR unknown_at IS NOT NULL)
);
CREATE INDEX budget_reservation_owner ON budget_reservation(owner_id, created_at DESC);
CREATE INDEX budget_reservation_open ON budget_reservation(created_at) WHERE state IN ('reserved','unknown');

-- Append-only spend entries: exactly one per closed operation (unique operation id), so a replayed commit adds
-- nothing. Counters in budget_period_* always equal the sum of these rows plus the open reservations.
CREATE TABLE budget_spend (
  id bigserial PRIMARY KEY,
  operation_id uuid NOT NULL UNIQUE REFERENCES budget_reservation(operation_id) ON DELETE CASCADE,
  owner_id uuid NOT NULL REFERENCES user_profiles(owner_id) ON DELETE CASCADE,
  outcome text NOT NULL CHECK (outcome IN ('committed','failed','reconciled')),
  basis text NOT NULL CHECK (basis IN ('reported','estimated')),
  micros bigint NOT NULL CHECK (micros >= 0),
  tokens bigint NOT NULL CHECK (tokens >= 0),
  price_version text NOT NULL CHECK (price_version ~ '^[A-Za-z0-9._:-]{1,60}$'),
  occurred_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX budget_spend_owner_time ON budget_spend(owner_id, occurred_at DESC);
CREATE INDEX budget_spend_time ON budget_spend(occurred_at);

-- A spend entry is a fact: it is never changed. (Deleting an erased account's rows cascades from user_profiles.)
CREATE FUNCTION budget_spend_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'budget_spend entries are append-only' USING ERRCODE = 'PE411';
END $$;
CREATE TRIGGER budget_spend_no_update BEFORE UPDATE ON budget_spend FOR EACH ROW EXECUTE FUNCTION budget_spend_immutable();
