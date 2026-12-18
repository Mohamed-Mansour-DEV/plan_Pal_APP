-- DC-056: verified subscription entitlements.
-- Paid access (AI, voice, ad-free) is derived from authoritative store state held here. Nothing in these tables
-- stores a receipt body, a purchase token, a signed payload or a key: only store-issued identifiers, lifecycle
-- state, times and hashes. Tasks, schedule, sync and deterministic planning never read these tables.

-- One opaque binding token per account. The app passes it to the store at purchase time (Apple appAccountToken,
-- Google obfuscatedExternalAccountId). A purchase whose proof carries another token cannot be bound here.
CREATE TABLE store_account_bindings (
  owner_id uuid PRIMARY KEY REFERENCES user_profiles(owner_id) ON DELETE CASCADE,
  binding_token uuid NOT NULL UNIQUE DEFAULT gen_random_uuid(),
  created_at timestamptz NOT NULL DEFAULT now()
);

-- One row per store subscription, bound to exactly one account. subscription_ref is the store's stable id
-- (Apple originalTransactionId, Google linked purchase reference). owner_id is never updated: no transfer.
CREATE TABLE store_subscriptions (
  platform text NOT NULL CHECK (platform IN ('apple','google')),
  subscription_ref text NOT NULL CHECK (subscription_ref ~ '^[A-Za-z0-9._:~-]{1,200}$'),
  owner_id uuid NOT NULL REFERENCES user_profiles(owner_id) ON DELETE CASCADE,
  product_id text NOT NULL CHECK (product_id ~ '^[A-Za-z0-9._:-]{1,150}$'),
  tier text NOT NULL CHECK (tier IN ('pro','pro_plus')),
  state text NOT NULL CHECK (state IN ('pending','active','grace','canceled','refunded','expired')),
  auto_renew boolean NOT NULL DEFAULT false,
  period_end timestamptz,
  grace_end timestamptz,
  -- Ordering key of the newest store observation applied: (store event time, event id). Older ones never regress state.
  last_event_at timestamptz NOT NULL,
  last_event_id text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (platform, subscription_ref)
);
CREATE INDEX store_subscriptions_owner ON store_subscriptions(owner_id);
CREATE INDEX store_subscriptions_due ON store_subscriptions(updated_at) WHERE state IN ('active','grace','canceled','pending');

-- Ledger of store notifications and verified observations, for deduplication and ordering. The primary key is the
-- deduplication key: a replayed event inserts nothing. No owner column and no payload: only the id, store
-- reference, type, store time, outcome and a SHA-256 of the signed body.
CREATE TABLE store_events (
  platform text NOT NULL CHECK (platform IN ('apple','google')),
  event_id text NOT NULL CHECK (event_id ~ '^[A-Za-z0-9._:~-]{1,200}$'),
  subscription_ref text NOT NULL CHECK (subscription_ref ~ '^[A-Za-z0-9._:~-]{1,200}$'),
  event_type text NOT NULL CHECK (event_type ~ '^[A-Za-z0-9._:-]{1,100}$'),
  event_time timestamptz NOT NULL,
  -- applied: changed state. stale: older than the applied state. ignored: carries no state change.
  -- unbound: no account owns the subscription yet; replayed when a verified proof binds it.
  outcome text NOT NULL CHECK (outcome IN ('applied','stale','ignored','unbound')),
  -- What the event means, already mapped to a lifecycle state. Kept so an 'unbound' event can be replayed later.
  mapped_state text CHECK (mapped_state IN ('pending','active','grace','canceled','refunded','expired')),
  product_id text CHECK (product_id ~ '^[A-Za-z0-9._:-]{1,150}$'),
  auto_renew boolean,
  period_end timestamptz,
  grace_end timestamptz,
  payload_sha256 text NOT NULL CHECK (payload_sha256 ~ '^[0-9a-f]{64}$'),
  received_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (platform, event_id)
);
CREATE INDEX store_events_ref ON store_events(platform, subscription_ref, event_time);
CREATE INDEX store_events_unbound ON store_events(received_at) WHERE outcome = 'unbound';
