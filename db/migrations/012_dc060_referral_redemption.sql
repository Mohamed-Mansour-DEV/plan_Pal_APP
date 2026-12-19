-- DC-060: store-backed redemption of a referral reward.
-- A referrer's earned discount (DC-059) becomes a discount on their OWN next subscription period only through a store
-- offer that the store itself prices and bills. Nothing here touches an invoice, a charge or a price: this ledger decides
-- whether a reward may be offered, remembers the exact terms that were shown, and settles the reservation from a
-- store-verified confirmation. Every transition is one SQL function, so API replicas, workers and operators share it.
--
-- Reward: "the standing at the referrer's latest credit grant". One reward can be redeemed once; a new qualified friend
-- (a new grant) creates a new reward. This is a PROPOSAL awaiting owner confirmation (see docs/runbooks/referral-redemption.md).
-- Lifecycle: reserved -> consumed (store confirmed) | failed -> released (only after reconciliation) | consumed (store says it was redeemed).
-- Migration number: 012, after DC-056's 010 and 011.

-- The verified store offers. A row exists ONLY for an offer that was proven in a store sandbox, so an offer that is
-- missing is an offer that is unsupported. Holds no person data and no key or credential.
CREATE TABLE referral_offer_mappings (
  platform text NOT NULL CHECK (platform IN ('apple', 'google')),
  product_key text NOT NULL CHECK (product_key IN ('pro_monthly', 'pro_plus_monthly')),
  target_percent integer NOT NULL CHECK (target_percent IN (10, 12, 14, 16, 18, 20, 22, 24, 26, 28, 30)),
  territory text NOT NULL CHECK (territory ~ '^[A-Z]{2,3}$'),
  -- apple_promotional_offer: the server signs the offer for one account. google_play_offer: the app selects the offer and the
  -- reservation id travels as the purchase's account identifier. Apple offer codes are NOT supported here: they need a pool of
  -- one-time codes that nothing in this repository can issue, so an Apple campaign stays blocked until the owner decides.
  mechanism text NOT NULL CHECK (mechanism IN ('apple_promotional_offer', 'google_play_offer')),
  store_product_id text NOT NULL CHECK (length(store_product_id) BETWEEN 1 AND 200),
  offer_ref text NOT NULL CHECK (length(offer_ref) BETWEEN 1 AND 200),
  regular_price_minor integer NOT NULL CHECK (regular_price_minor > 0),
  offer_price_minor integer NOT NULL CHECK (offer_price_minor >= 0),
  currency text NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  duration_iso text NOT NULL CHECK (duration_iso = 'P1M'),
  eligible_states text[] NOT NULL CHECK (cardinality(eligible_states) > 0
    AND eligible_states <@ ARRAY['new_or_free', 'active', 'grace_or_billing_retry', 'expired']::text[]),
  -- What the store really charges, as a whole percent. It can differ from the target because stores only allow certain price
  -- points; the person is shown this number and the exact price, never the target.
  effective_percent integer GENERATED ALWAYS AS ((100 * (regular_price_minor - offer_price_minor) + regular_price_minor / 2) / regular_price_minor) STORED,
  sandbox_verified_at timestamptz NOT NULL,
  sandbox_evidence text NOT NULL CHECK (length(sandbox_evidence) BETWEEN 8 AND 200),
  recorded_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (platform, product_key, target_percent, territory),
  CHECK (offer_price_minor < regular_price_minor),
  -- The store discount may differ from the tier only by what store price points force: at most 2 points (one tier step)
  -- either way. A mistyped offer (for example 50% on the 10% tier) is refused instead of being sold.
  CHECK (abs((100 * (regular_price_minor - offer_price_minor) + regular_price_minor / 2) / regular_price_minor - target_percent) <= 2),
  CHECK ((platform = 'apple') = (mechanism = 'apple_promotional_offer'))
);

-- open when the platform has a verified offer for every one of the 22 cells (2 products x 11 tiers) in that territory.
-- A missing tier is never skipped silently: the whole campaign for that platform and territory stays blocked.
CREATE FUNCTION referral_campaign_status(p_platform text, p_territory text) RETURNS text LANGUAGE sql STABLE AS $$
  SELECT CASE WHEN (SELECT count(*) FROM referral_offer_mappings WHERE platform = p_platform AND territory = p_territory) = 22 THEN 'open' ELSE 'blocked' END
$$;

-- One row per reservation. owner_id is the referrer who earned the reward. The terms are a snapshot of what was shown.
CREATE TABLE referral_redemptions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id uuid NOT NULL REFERENCES user_profiles(owner_id) ON DELETE CASCADE,
  idempotency_key text NOT NULL CHECK (length(idempotency_key) BETWEEN 8 AND 100),
  -- The id of the latest credit grant when the reward was reserved: the reward's identity.
  credit_watermark bigint NOT NULL,
  platform text NOT NULL CHECK (platform IN ('apple', 'google')),
  product_key text NOT NULL CHECK (product_key IN ('pro_monthly', 'pro_plus_monthly')),
  territory text NOT NULL CHECK (territory ~ '^[A-Z]{2,3}$'),
  mechanism text NOT NULL CHECK (mechanism IN ('apple_promotional_offer', 'google_play_offer')),
  subscriber_state text NOT NULL CHECK (subscriber_state IN ('new_or_free', 'active', 'grace_or_billing_retry', 'expired')),
  target_percent integer NOT NULL CHECK (target_percent BETWEEN 10 AND 30),
  effective_percent integer NOT NULL CHECK (effective_percent BETWEEN 0 AND 100),
  store_product_id text NOT NULL,
  offer_ref text NOT NULL,
  regular_price_minor integer NOT NULL CHECK (regular_price_minor > 0),
  offer_price_minor integer NOT NULL CHECK (offer_price_minor >= 0),
  currency text NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  duration_iso text NOT NULL CHECK (duration_iso = 'P1M'),
  state text NOT NULL CHECK (state IN ('reserved', 'consumed', 'failed', 'released')),
  expires_at timestamptz NOT NULL,
  failure_reason text CHECK (failure_reason IN ('store_declined', 'user_cancelled', 'store_error', 'expired')),
  subscription_digest text CHECK (subscription_digest ~ '^[0-9a-f]{64}$'),
  -- The referrer's standing fell below the reward between reservation and confirmation (a refund): the store offer was
  -- already redeemed, so nothing is clawed back, but an operator can see it.
  standing_dropped boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  failed_at timestamptz,
  consumed_at timestamptz,
  released_at timestamptz,
  UNIQUE (owner_id, idempotency_key),
  CHECK (expires_at > created_at),
  CHECK (state <> 'failed' OR (failure_reason IS NOT NULL AND failed_at IS NOT NULL)),
  CHECK ((state = 'consumed') = (consumed_at IS NOT NULL)),
  CHECK ((state = 'released') = (released_at IS NOT NULL))
);
-- The "once" rule: for one reward an owner can have only one reservation that is still in play or already redeemed.
-- A released reservation frees the reward again.
CREATE UNIQUE INDEX referral_redemptions_one_per_reward ON referral_redemptions(owner_id, credit_watermark) WHERE state IN ('reserved', 'failed', 'consumed');
CREATE INDEX referral_redemptions_due ON referral_redemptions(expires_at) WHERE state IN ('reserved', 'failed');

-- Append-only log. A store event or reconciliation proof appears only as the SHA-256 of its id, never as the id itself.
CREATE TABLE referral_redemption_events (
  id bigserial PRIMARY KEY,
  owner_id uuid NOT NULL REFERENCES user_profiles(owner_id) ON DELETE CASCADE,
  redemption_id uuid NOT NULL REFERENCES referral_redemptions(id) ON DELETE CASCADE,
  event text NOT NULL CHECK (event IN ('reserved', 'confirmed', 'failed', 'released', 'reconciled_redeemed', 'offer_mismatch', 'duplicate_store_redemption', 'late_redemption_conflict')),
  event_digest text CHECK (event_digest ~ '^[0-9a-f]{64}$'),
  detail jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(detail) = 'object'),
  recorded_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX referral_redemption_events_digest ON referral_redemption_events(event_digest) WHERE event_digest IS NOT NULL;
CREATE INDEX referral_redemption_events_redemption ON referral_redemption_events(redemption_id, id);

CREATE FUNCTION referral_redemption_log(p_id uuid, p_owner uuid, p_event text, p_digest text, p_detail jsonb, p_at timestamptz) RETURNS void LANGUAGE sql AS $$
  INSERT INTO referral_redemption_events(owner_id, redemption_id, event, event_digest, detail, recorded_at) VALUES (p_owner, p_id, p_event, p_digest, p_detail, p_at)
$$;

CREATE FUNCTION referral_redemption_digest(p_scope text, p_value text) RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT encode(sha256(convert_to(p_scope || ':' || p_value, 'UTF8')), 'hex')
$$;

-- Reserve the reward for one store offer. Returns (outcome, redemption id):
--   reserved                       a new reservation; show its terms and start the store purchase
--   replayed                       the same idempotency key again: the same reservation, whatever its state
--   in_progress                    another request (for example from a second device) already holds this reward: that reservation
--   already_redeemed               this reward was redeemed already: that redemption
--   key_reused                     the key was used for a different request
--   not_eligible                   no credited friend, or nothing to redeem
--   invalid_product                annual plans and unknown products earn no referral reward
--   campaign_blocked               the platform does not have a verified offer for every tier in this territory
--   offer_unsupported              no verified offer for this exact tier, product and territory
--   subscriber_state_not_eligible  the store says this subscriber state cannot use the offer, or the state is not known
CREATE FUNCTION referral_redeem_reserve(p_owner uuid, p_key text, p_platform text, p_product text, p_territory text, p_subscriber_state text,
  p_ttl interval DEFAULT interval '1 hour', p_at timestamptz DEFAULT now()) RETURNS TABLE (out_outcome text, out_id uuid) LANGUAGE plpgsql AS $$
DECLARE
  r referral_redemptions%ROWTYPE;
  m referral_offer_mappings%ROWTYPE;
  pct integer;
  watermark bigint;
  new_id uuid;
BEGIN
  IF p_ttl < interval '1 minute' OR p_ttl > interval '24 hours' THEN RAISE EXCEPTION 'reservation lifetime out of range' USING ERRCODE = '22023'; END IF;
  IF p_key IS NULL OR length(p_key) NOT BETWEEN 8 AND 100 THEN RAISE EXCEPTION 'idempotency key out of range' USING ERRCODE = '22023'; END IF;
  PERFORM 1 FROM user_profiles WHERE owner_id = p_owner FOR UPDATE;
  IF NOT FOUND THEN RETURN QUERY SELECT 'not_eligible'::text, NULL::uuid; RETURN; END IF;
  -- The same lock the credit ledger takes, so the standing read below cannot change under this call.
  PERFORM 1 FROM referral_codes WHERE owner_id = p_owner FOR UPDATE;
  SELECT * INTO r FROM referral_redemptions WHERE owner_id = p_owner AND idempotency_key = p_key;
  IF FOUND THEN
    IF r.platform = p_platform AND r.product_key = p_product AND r.territory = p_territory THEN RETURN QUERY SELECT 'replayed'::text, r.id; ELSE RETURN QUERY SELECT 'key_reused'::text, r.id; END IF;
    RETURN;
  END IF;
  IF p_product NOT IN ('pro_monthly', 'pro_plus_monthly') OR p_platform NOT IN ('apple', 'google') THEN RETURN QUERY SELECT 'invalid_product'::text, NULL::uuid; RETURN; END IF;
  SELECT s.discount_percent INTO pct FROM referral_standing(p_owner) s;
  SELECT max(e.id) INTO watermark FROM referral_credit_events e WHERE e.owner_id = p_owner AND e.kind = 'grant';
  IF pct IS NULL OR pct < 1 OR watermark IS NULL THEN RETURN QUERY SELECT 'not_eligible'::text, NULL::uuid; RETURN; END IF;
  SELECT * INTO r FROM referral_redemptions WHERE owner_id = p_owner AND credit_watermark = watermark AND state IN ('reserved', 'failed', 'consumed');
  IF FOUND THEN
    RETURN QUERY SELECT CASE WHEN r.state = 'consumed' THEN 'already_redeemed' ELSE 'in_progress' END, r.id;
    RETURN;
  END IF;
  IF referral_campaign_status(p_platform, p_territory) <> 'open' THEN RETURN QUERY SELECT 'campaign_blocked'::text, NULL::uuid; RETURN; END IF;
  SELECT * INTO m FROM referral_offer_mappings WHERE platform = p_platform AND product_key = p_product AND territory = p_territory AND target_percent = pct;
  IF NOT FOUND THEN RETURN QUERY SELECT 'offer_unsupported'::text, NULL::uuid; RETURN; END IF;
  IF p_subscriber_state IS NULL OR NOT (p_subscriber_state = ANY (m.eligible_states)) THEN RETURN QUERY SELECT 'subscriber_state_not_eligible'::text, NULL::uuid; RETURN; END IF;
  INSERT INTO referral_redemptions(owner_id, idempotency_key, credit_watermark, platform, product_key, territory, mechanism, subscriber_state, target_percent, effective_percent,
    store_product_id, offer_ref, regular_price_minor, offer_price_minor, currency, duration_iso, state, expires_at, created_at, updated_at)
  VALUES (p_owner, p_key, watermark, p_platform, p_product, p_territory, m.mechanism, p_subscriber_state, pct, m.effective_percent,
    m.store_product_id, m.offer_ref, m.regular_price_minor, m.offer_price_minor, m.currency, m.duration_iso, 'reserved', p_at + p_ttl, p_at, p_at)
  RETURNING id INTO new_id;
  PERFORM referral_redemption_log(new_id, p_owner, 'reserved', NULL, jsonb_build_object('target_percent', pct, 'effective_percent', m.effective_percent), p_at);
  RETURN QUERY SELECT 'reserved'::text, new_id;
END $$;

-- Internal: settles a reservation as redeemed. The caller holds the row lock.
CREATE FUNCTION referral_redemption_consume(p_id uuid, p_event text, p_digest text, p_subscription_digest text, p_at timestamptz) RETURNS text LANGUAGE plpgsql AS $$
DECLARE
  r referral_redemptions%ROWTYPE;
  now_pct integer;
BEGIN
  SELECT * INTO r FROM referral_redemptions WHERE id = p_id;
  SELECT s.discount_percent INTO now_pct FROM referral_standing(r.owner_id) s;
  BEGIN
    UPDATE referral_redemptions SET state = 'consumed', consumed_at = p_at, released_at = NULL, updated_at = p_at, subscription_digest = p_subscription_digest,
      standing_dropped = COALESCE(now_pct, 0) < r.target_percent
    WHERE id = p_id;
  EXCEPTION WHEN unique_violation THEN
    -- A released reservation whose reward was reserved again: the store really did redeem this one, and the reward cannot be redeemed twice.
    PERFORM referral_redemption_log(p_id, r.owner_id, 'late_redemption_conflict', p_digest, '{}', p_at);
    RETURN 'late_redemption_conflict';
  END;
  PERFORM referral_redemption_log(p_id, r.owner_id, p_event, p_digest, jsonb_build_object('from_state', r.state, 'standing_dropped', COALESCE(now_pct, 0) < r.target_percent), p_at);
  RETURN 'consumed';
END $$;

-- A store-verified confirmation that the offer was redeemed (for example Apple OFFER_REDEEMED or a Google purchase that carries the offer).
-- Only DC-056's verified store-event path may call this. Returns: consumed | duplicate | already_consumed | offer_mismatch | late_redemption_conflict | not_found.
CREATE FUNCTION referral_redeem_confirm(p_id uuid, p_owner uuid, p_store_event_id text, p_offer_ref text, p_subscription_ref text, p_at timestamptz DEFAULT now()) RETURNS text LANGUAGE plpgsql AS $$
DECLARE
  r referral_redemptions%ROWTYPE;
  digest text := referral_redemption_digest('confirm', p_store_event_id);
  sub_digest text := CASE WHEN p_subscription_ref IS NULL THEN NULL ELSE encode(sha256(convert_to(p_subscription_ref, 'UTF8')), 'hex') END;
BEGIN
  SELECT * INTO r FROM referral_redemptions WHERE id = p_id AND owner_id = p_owner FOR UPDATE;
  IF NOT FOUND THEN RETURN 'not_found'; END IF;
  IF EXISTS (SELECT 1 FROM referral_redemption_events WHERE event_digest = digest) THEN RETURN 'duplicate'; END IF;
  IF r.offer_ref <> p_offer_ref THEN
    PERFORM referral_redemption_log(p_id, p_owner, 'offer_mismatch', digest, '{}', p_at);
    RETURN 'offer_mismatch';
  END IF;
  IF r.state = 'consumed' THEN
    -- A second, different store event for a reward that was already redeemed: the store allowed a second purchase. We cannot stop the
    -- store, so it is recorded for the operator and never counted twice.
    PERFORM referral_redemption_log(p_id, p_owner, 'duplicate_store_redemption', digest, '{}', p_at);
    RETURN 'already_consumed';
  END IF;
  RETURN referral_redemption_consume(p_id, 'confirmed', digest, sub_digest, p_at);
END $$;

-- The purchase did not complete (declined, cancelled, store error). It does NOT free the reward: only a store-verified
-- reconciliation after the offer expired does. Returns: failed | duplicate | already_consumed | not_found.
CREATE FUNCTION referral_redeem_fail(p_id uuid, p_owner uuid, p_reason text, p_at timestamptz DEFAULT now()) RETURNS text LANGUAGE plpgsql AS $$
DECLARE r referral_redemptions%ROWTYPE;
BEGIN
  IF p_reason NOT IN ('store_declined', 'user_cancelled', 'store_error') THEN RAISE EXCEPTION 'unknown failure reason' USING ERRCODE = '22023'; END IF;
  SELECT * INTO r FROM referral_redemptions WHERE id = p_id AND owner_id = p_owner FOR UPDATE;
  IF NOT FOUND THEN RETURN 'not_found'; END IF;
  IF r.state = 'consumed' THEN RETURN 'already_consumed'; END IF;
  IF r.state <> 'reserved' THEN RETURN 'duplicate'; END IF;
  UPDATE referral_redemptions SET state = 'failed', failure_reason = p_reason, failed_at = p_at, updated_at = p_at WHERE id = p_id;
  PERFORM referral_redemption_log(p_id, p_owner, 'failed', NULL, jsonb_build_object('reason', p_reason), p_at);
  RETURN 'failed';
END $$;

-- Reservations nobody completed move to failed. Returns how many. Safe to run from several workers.
CREATE FUNCTION referral_redeem_expire_due(p_at timestamptz DEFAULT now(), p_limit integer DEFAULT 100) RETURNS integer LANGUAGE plpgsql AS $$
DECLARE
  r record;
  n integer := 0;
BEGIN
  FOR r IN SELECT id, owner_id FROM referral_redemptions WHERE state = 'reserved' AND expires_at <= p_at ORDER BY expires_at LIMIT p_limit FOR UPDATE SKIP LOCKED LOOP
    UPDATE referral_redemptions SET state = 'failed', failure_reason = 'expired', failed_at = p_at, updated_at = p_at WHERE id = r.id;
    PERFORM referral_redemption_log(r.id, r.owner_id, 'failed', NULL, '{"reason":"expired"}', p_at);
    n := n + 1;
  END LOOP;
  RETURN n;
END $$;

-- Settles a reservation from the store's own answer (a verified read, not the app's word). p_observation: redeemed | not_redeemed.
-- not_redeemed releases the reward only when the reservation is failed or expired AND the store looked after the offer expired,
-- so a signature that is still valid cannot be used after the reward was handed out again.
-- Returns: consumed | released | too_early | not_failed | duplicate | already_consumed | late_redemption_conflict | not_found.
CREATE FUNCTION referral_redeem_reconcile(p_id uuid, p_owner uuid, p_observation text, p_observed_at timestamptz, p_proof_id text,
  p_subscription_ref text DEFAULT NULL, p_at timestamptz DEFAULT now()) RETURNS text LANGUAGE plpgsql AS $$
DECLARE
  r referral_redemptions%ROWTYPE;
  digest text := referral_redemption_digest('reconcile', p_proof_id);
  sub_digest text := CASE WHEN p_subscription_ref IS NULL THEN NULL ELSE encode(sha256(convert_to(p_subscription_ref, 'UTF8')), 'hex') END;
BEGIN
  IF p_observation NOT IN ('redeemed', 'not_redeemed') THEN RAISE EXCEPTION 'unknown observation' USING ERRCODE = '22023'; END IF;
  SELECT * INTO r FROM referral_redemptions WHERE id = p_id AND owner_id = p_owner FOR UPDATE;
  IF NOT FOUND THEN RETURN 'not_found'; END IF;
  IF EXISTS (SELECT 1 FROM referral_redemption_events WHERE event_digest = digest) THEN RETURN 'duplicate'; END IF;
  IF p_observation = 'redeemed' THEN
    IF r.state = 'consumed' THEN RETURN 'already_consumed'; END IF;
    RETURN referral_redemption_consume(p_id, 'reconciled_redeemed', digest, sub_digest, p_at);
  END IF;
  IF r.state = 'consumed' THEN RETURN 'already_consumed'; END IF;
  IF r.state = 'released' THEN RETURN 'duplicate'; END IF;
  IF r.state = 'reserved' AND r.expires_at > p_at THEN RETURN 'not_failed'; END IF;
  IF p_observed_at < r.expires_at THEN RETURN 'too_early'; END IF;
  UPDATE referral_redemptions SET state = 'released', released_at = p_at, updated_at = p_at WHERE id = p_id;
  PERFORM referral_redemption_log(p_id, p_owner, 'released', digest, '{}', p_at);
  RETURN 'released';
END $$;

-- A store notice can arrive before the app sends its purchase proof (DC-056 then stores it as 'unbound' and replays it
-- when the purchase is bound). The redemption it carries must survive that wait, or the reward would never be confirmed.
-- Only the reservation id (a random uuid) and the offer reference are kept: no owner, token or payload.
ALTER TABLE store_events ADD COLUMN redemption_id uuid;
ALTER TABLE store_events ADD COLUMN redemption_offer text CHECK (length(redemption_offer) BETWEEN 1 AND 200);
ALTER TABLE store_events ADD CONSTRAINT store_events_redemption_pair CHECK ((redemption_id IS NULL) = (redemption_offer IS NULL));
