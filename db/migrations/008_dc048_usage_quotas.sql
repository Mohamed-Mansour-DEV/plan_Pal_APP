-- DC-048: distributed quotas, metering and provider protection.
-- Every API replica and worker reads and writes these tables, so one quota exists per owner and one global
-- budget exists for the whole system. Nothing here stores text, audio, titles or any other content.

-- Metering: one row per billable unit used. Append-only. Traceable by owner, unit, quantity and price version.
CREATE TABLE usage_events (
  id bigserial PRIMARY KEY,
  owner_id uuid NOT NULL REFERENCES user_profiles(owner_id) ON DELETE CASCADE,
  feature text NOT NULL CHECK (feature IN ('command','voice','classification')),
  unit text NOT NULL CHECK (unit IN ('ai_job','input_token','output_token','audio_second')),
  quantity bigint NOT NULL CHECK (quantity >= 0),
  -- 'reported': the provider or the server measured it. 'estimated': a conservative server estimate.
  basis text NOT NULL CHECK (basis IN ('reported','estimated')),
  provider text NOT NULL CHECK (provider ~ '^[A-Za-z0-9._:-]{1,40}$'),
  model text NOT NULL CHECK (model ~ '^[A-Za-z0-9._:-]{1,100}$'),
  price_version text NOT NULL CHECK (price_version ~ '^[A-Za-z0-9._:-]{1,60}$'),
  -- quantity x the dated price in that price version, in millionths of one currency unit. An assumption until the owner confirms prices.
  cost_micros bigint NOT NULL CHECK (cost_micros >= 0),
  occurred_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX usage_events_owner_time ON usage_events(owner_id, occurred_at DESC);
CREATE INDEX usage_events_time ON usage_events(occurred_at);

-- Per-owner counters. One row per owner, unit and fixed window; the window start comes from the database clock.
CREATE TABLE usage_quota_owner (
  owner_id uuid NOT NULL REFERENCES user_profiles(owner_id) ON DELETE CASCADE,
  unit text NOT NULL CHECK (unit IN ('ai_job','token','audio_second')),
  window_seconds integer NOT NULL CHECK (window_seconds > 0),
  window_start timestamptz NOT NULL,
  used bigint NOT NULL CHECK (used >= 0),
  PRIMARY KEY (owner_id, unit, window_seconds, window_start)
);

-- Global counters for the whole system. No owner column: these rows describe capacity, not a person.
CREATE TABLE usage_quota_global (
  unit text NOT NULL CHECK (unit IN ('ai_job','token','audio_second','provider_call','cost_micros')),
  window_seconds integer NOT NULL CHECK (window_seconds > 0),
  window_start timestamptz NOT NULL,
  used bigint NOT NULL CHECK (used >= 0),
  PRIMARY KEY (unit, window_seconds, window_start)
);

-- Provider protection: one row. While tripped_until is in the future no new provider call is admitted.
CREATE TABLE provider_protection (
  id smallint PRIMARY KEY CHECK (id = 1),
  tripped_until timestamptz NOT NULL DEFAULT '-infinity',
  trip_count bigint NOT NULL DEFAULT 0,
  last_reason text CHECK (last_reason IN ('call_spike','spend_spike')),
  last_tripped_at timestamptz
);
INSERT INTO provider_protection(id) VALUES (1);
