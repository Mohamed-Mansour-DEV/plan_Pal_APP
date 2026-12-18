-- DC-059: qualified referral ledger.
-- A referrer earns a reversible discount credit for each friend whose FIRST verified paid subscription stays
-- unrefunded through the vesting window. Every transition is one SQL function, so the API, a worker and an
-- operator all go through the same atomic rules. The ledger holds no email, name, token or store receipt:
-- a friend appears in the credit ledger only as the SHA-256 digest that the erasure log already uses.
--
-- Policy (config/store-offer-plan.v1.json, referralPolicy, DC-055): 10% for one qualified friend, +2 points for
-- each further friend, capped at 30% (11 friends). The vesting window (14 days, unrefunded) is the DC-055
-- PROPOSAL and is awaiting owner confirmation: change it only by replacing referral_vest_interval().
-- Erasure: friend rows cascade from user_profiles(owner_id); referrer rows cascade too. A friend who erases their
-- account loses the link; credit already granted to the referrer stays in the referrer's ledger.

CREATE FUNCTION referral_discount_percent(qualified integer) RETURNS integer LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE AS $$
  SELECT CASE WHEN qualified < 1 THEN 0 ELSE LEAST(30, 10 + 2 * (qualified - 1)) END
$$;

CREATE FUNCTION referral_vest_interval() RETURNS interval LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$ SELECT interval '14 days' $$;

-- One code per referrer. Unambiguous alphabet, no 0/O/1/I/L.
CREATE TABLE referral_codes (
  owner_id uuid PRIMARY KEY REFERENCES user_profiles(owner_id) ON DELETE CASCADE,
  code text NOT NULL UNIQUE CHECK (code ~ '^[A-HJKMNP-Z2-9]{10}$'),
  created_at timestamptz NOT NULL DEFAULT now()
);

-- Which paid friend counts: the first verified paid subscription of an account, ever. One row per friend, so a
-- friend can never qualify twice, and one store subscription can never belong to two accounts.
CREATE TABLE referral_first_paid (
  owner_id uuid PRIMARY KEY REFERENCES user_profiles(owner_id) ON DELETE CASCADE,
  subscription_ref text NOT NULL UNIQUE CHECK (length(subscription_ref) BETWEEN 8 AND 200),
  paid_at timestamptz NOT NULL,
  recorded_at timestamptz NOT NULL DEFAULT now()
);

-- One friend, one referrer: the friend's owner_id is the primary key. owner_id here is the FRIEND. The referrer is reached
-- only through the referral code (referral_codes.owner_id), so erasure by owner_id is complete: erasing a referrer deletes
-- their code, which deletes every attribution made with it. A friend cannot be their own referrer: referral_attribute refuses it.
CREATE TABLE referral_attributions (
  owner_id uuid PRIMARY KEY REFERENCES user_profiles(owner_id) ON DELETE CASCADE,
  code text NOT NULL REFERENCES referral_codes(code) ON DELETE CASCADE,
  state text NOT NULL CHECK (state IN ('attributed','pending','vested','reversed','rejected')),
  held boolean NOT NULL DEFAULT false,
  hold_reason text CHECK (hold_reason IN ('burst','reciprocal')),
  subscription_ref text UNIQUE,
  paid_at timestamptz,
  vests_at timestamptz,
  vested_at timestamptz,
  closed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (held = (hold_reason IS NOT NULL)),
  CHECK ((state IN ('pending','vested')) = (subscription_ref IS NOT NULL AND vests_at IS NOT NULL) OR state IN ('reversed','rejected'))
);
CREATE INDEX referral_attributions_code ON referral_attributions(code, created_at);
CREATE INDEX referral_attributions_due ON referral_attributions(vests_at) WHERE state = 'pending';

-- Append-only credit ledger. owner_id is the REFERRER. A friend appears only as a digest. At most one grant and
-- one reversal per friend, which is what makes the credit "once".
CREATE TABLE referral_credit_events (
  id bigserial PRIMARY KEY,
  owner_id uuid NOT NULL REFERENCES user_profiles(owner_id) ON DELETE CASCADE,
  friend_digest text NOT NULL CHECK (friend_digest ~ '^[0-9a-f]{64}$'),
  -- SHA-256 of the store subscription reference: lets a refund reverse the credit even after the friend erased their account.
  subscription_digest text NOT NULL CHECK (subscription_digest ~ '^[0-9a-f]{64}$'),
  kind text NOT NULL CHECK (kind IN ('grant','reversal')),
  qualified_after integer NOT NULL CHECK (qualified_after >= 0),
  discount_percent_after integer NOT NULL CHECK (discount_percent_after BETWEEN 0 AND 30),
  reason text NOT NULL CHECK (reason IN ('vested','refund')),
  recorded_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (friend_digest, kind),
  UNIQUE (subscription_digest, kind)
);
CREATE INDEX referral_credit_events_owner ON referral_credit_events(owner_id, id);

-- Audit trail: what happened and why, never who the counterpart was. owner_id is the subject of the event.
CREATE TABLE referral_audit (
  id bigserial PRIMARY KEY,
  owner_id uuid NOT NULL REFERENCES user_profiles(owner_id) ON DELETE CASCADE,
  event text NOT NULL CHECK (event IN ('code_created','attributed','attribution_refused','held','first_paid','vested','refunded','credit_reversed','review_approved','review_rejected')),
  detail jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(detail) = 'object'),
  recorded_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX referral_audit_owner ON referral_audit(owner_id, id);

CREATE FUNCTION referral_log(p_owner uuid, p_event text, p_detail jsonb DEFAULT '{}', p_at timestamptz DEFAULT now()) RETURNS void LANGUAGE sql AS $$
  INSERT INTO referral_audit(owner_id, event, detail, recorded_at) VALUES (p_owner, p_event, p_detail, p_at)
$$;

-- The referrer's current standing, from the ledger only.
CREATE FUNCTION referral_qualified_count(p_referrer uuid) RETURNS integer LANGUAGE sql STABLE AS $$
  SELECT (count(*) FILTER (WHERE kind = 'grant') - count(*) FILTER (WHERE kind = 'reversal'))::integer
  FROM referral_credit_events WHERE owner_id = p_referrer
$$;

-- A friend redeems a referral code. Returns: attributed | held | unknown_code | self_referral | already_paid | already_attributed.
-- Expected refusals are returned, not raised, so their audit rows are kept.
CREATE FUNCTION referral_attribute(p_friend uuid, p_code text, p_at timestamptz DEFAULT now()) RETURNS text LANGUAGE plpgsql AS $$
DECLARE
  referrer uuid;
  used_code text := upper(btrim(p_code));
  reason text;
BEGIN
  -- Raises PE410 for an erased account (the DC-040 tombstone trigger).
  INSERT INTO user_profiles(owner_id) VALUES (p_friend) ON CONFLICT DO NOTHING;
  -- Serializes this friend's attribution against this friend's first payment.
  PERFORM 1 FROM user_profiles WHERE owner_id = p_friend FOR UPDATE;
  SELECT owner_id INTO referrer FROM referral_codes WHERE code = used_code;
  IF referrer IS NULL THEN
    PERFORM referral_log(p_friend, 'attribution_refused', '{"reason":"unknown_code"}', p_at);
    RETURN 'unknown_code';
  END IF;
  IF referrer = p_friend THEN
    PERFORM referral_log(p_friend, 'attribution_refused', '{"reason":"self_referral"}', p_at);
    RETURN 'self_referral';
  END IF;
  IF EXISTS (SELECT 1 FROM referral_first_paid WHERE owner_id = p_friend) THEN
    PERFORM referral_log(p_friend, 'attribution_refused', '{"reason":"already_paid"}', p_at);
    RETURN 'already_paid';
  END IF;
  IF EXISTS (SELECT 1 FROM referral_attributions WHERE owner_id = p_friend) THEN
    PERFORM referral_log(p_friend, 'attribution_refused', '{"reason":"already_attributed"}', p_at);
    RETURN 'already_attributed';
  END IF;
  -- One referrer's attributions are counted one at a time.
  PERFORM 1 FROM referral_codes WHERE owner_id = referrer FOR UPDATE;
  IF (SELECT count(*) FROM referral_attributions WHERE code = used_code AND created_at > p_at - interval '24 hours') >= 10 THEN
    reason := 'burst';
  ELSIF EXISTS (SELECT 1 FROM referral_attributions x JOIN referral_codes c ON c.code = x.code WHERE x.owner_id = referrer AND c.owner_id = p_friend) THEN
    reason := 'reciprocal';
  END IF;
  INSERT INTO referral_attributions(owner_id, code, state, held, hold_reason, created_at, updated_at)
  VALUES (p_friend, used_code, 'attributed', reason IS NOT NULL, reason, p_at, p_at);
  PERFORM referral_log(p_friend, 'attributed', '{}', p_at);
  IF reason IS NOT NULL THEN
    PERFORM referral_log(referrer, 'held', jsonb_build_object('reason', reason), p_at);
    RETURN 'held';
  END IF;
  RETURN 'attributed';
END $$;

-- The store says this friend's first paid subscription is verified. Returns: pending | recorded | duplicate | not_first | already_credited.
-- pending: an attribution now waits for the vesting window. recorded: no attribution to start. duplicate: the same
-- event again. not_first: this account already had a first paid subscription, so nothing qualifies.
CREATE FUNCTION referral_first_paid(p_friend uuid, p_ref text, p_paid_at timestamptz, p_at timestamptz DEFAULT now()) RETURNS text LANGUAGE plpgsql AS $$
DECLARE
  inserted integer;
  moved integer;
BEGIN
  INSERT INTO user_profiles(owner_id) VALUES (p_friend) ON CONFLICT DO NOTHING;
  PERFORM 1 FROM user_profiles WHERE owner_id = p_friend FOR UPDATE;
  -- A store subscription that already earned a credit (its first owner may have erased their account since) can never earn a second one.
  IF EXISTS (SELECT 1 FROM referral_credit_events WHERE subscription_digest = encode(sha256(convert_to(p_ref, 'UTF8')), 'hex') AND kind = 'grant') THEN
    RETURN 'already_credited';
  END IF;
  INSERT INTO referral_first_paid(owner_id, subscription_ref, paid_at, recorded_at) VALUES (p_friend, p_ref, p_paid_at, p_at) ON CONFLICT (owner_id) DO NOTHING;
  GET DIAGNOSTICS inserted = ROW_COUNT;
  IF inserted = 0 THEN
    IF (SELECT subscription_ref FROM referral_first_paid WHERE owner_id = p_friend) = p_ref THEN RETURN 'duplicate'; END IF;
    RETURN 'not_first';
  END IF;
  UPDATE referral_attributions SET state = 'pending', subscription_ref = p_ref, paid_at = p_paid_at,
    vests_at = p_paid_at + referral_vest_interval(), updated_at = p_at
  WHERE owner_id = p_friend AND state = 'attributed';
  GET DIAGNOSTICS moved = ROW_COUNT;
  PERFORM referral_log(p_friend, 'first_paid', jsonb_build_object('attributed', moved = 1), p_at);
  RETURN CASE WHEN moved = 1 THEN 'pending' ELSE 'recorded' END;
END $$;

-- A refund or chargeback for that subscription. Returns: reversed | credit_reversed | duplicate | not_referred | unknown.
-- reversed: it never earned credit. credit_reversed: granted credit was taken back. Safe to repeat.
CREATE FUNCTION referral_refund(p_ref text, p_at timestamptz DEFAULT now()) RETURNS text LANGUAGE plpgsql AS $$
DECLARE
  a referral_attributions%ROWTYPE;
  g referral_credit_events%ROWTYPE;
  digest text := encode(sha256(convert_to(p_ref, 'UTF8')), 'hex');
  referrer uuid;
  qualified integer;
BEGIN
  SELECT * INTO a FROM referral_attributions WHERE subscription_ref = p_ref FOR UPDATE;
  IF NOT FOUND THEN
    -- The friend may have erased their account after the credit vested: the credit event still knows the subscription by its digest.
    SELECT * INTO g FROM referral_credit_events WHERE subscription_digest = digest AND kind = 'grant';
    IF FOUND THEN
      PERFORM 1 FROM referral_codes WHERE owner_id = g.owner_id FOR UPDATE;
      IF EXISTS (SELECT 1 FROM referral_credit_events WHERE subscription_digest = digest AND kind = 'reversal') THEN RETURN 'duplicate'; END IF;
      qualified := referral_qualified_count(g.owner_id) - 1;
      INSERT INTO referral_credit_events(owner_id, friend_digest, subscription_digest, kind, qualified_after, discount_percent_after, reason, recorded_at)
      VALUES (g.owner_id, g.friend_digest, digest, 'reversal', qualified, referral_discount_percent(qualified), 'refund', p_at);
      PERFORM referral_log(g.owner_id, 'credit_reversed', jsonb_build_object('reason', 'refund', 'qualified_after', qualified, 'friend_erased', true), p_at);
      RETURN 'credit_reversed';
    END IF;
    IF EXISTS (SELECT 1 FROM referral_first_paid WHERE subscription_ref = p_ref) THEN RETURN 'not_referred'; END IF;
    RETURN 'unknown';
  END IF;
  IF a.state IN ('reversed','rejected') THEN RETURN 'duplicate'; END IF;
  IF a.state = 'pending' THEN
    UPDATE referral_attributions SET state = 'reversed', closed_at = p_at, updated_at = p_at WHERE owner_id = a.owner_id;
    PERFORM referral_log(a.owner_id, 'refunded', '{"credit":false}', p_at);
    RETURN 'reversed';
  END IF;
  SELECT owner_id INTO referrer FROM referral_codes WHERE code = a.code FOR UPDATE;
  UPDATE referral_attributions SET state = 'reversed', closed_at = p_at, updated_at = p_at WHERE owner_id = a.owner_id;
  qualified := referral_qualified_count(referrer) - 1;
  INSERT INTO referral_credit_events(owner_id, friend_digest, subscription_digest, kind, qualified_after, discount_percent_after, reason, recorded_at)
  VALUES (referrer, dc040_owner_digest(a.owner_id), encode(sha256(convert_to(a.subscription_ref, 'UTF8')), 'hex'), 'reversal', qualified, referral_discount_percent(qualified), 'refund', p_at);
  PERFORM referral_log(a.owner_id, 'refunded', '{"credit":true}', p_at);
  PERFORM referral_log(referrer, 'credit_reversed', jsonb_build_object('reason', 'refund', 'qualified_after', qualified), p_at);
  RETURN 'credit_reversed';
END $$;

-- Grants the credit for every pending friend whose window has passed and who is not held for review.
-- Returns how many were granted. Several workers may run it at once: SKIP LOCKED gives each friend to one of them,
-- and one referrer's credits are numbered one at a time.
CREATE FUNCTION referral_vest_due(p_at timestamptz DEFAULT now(), p_limit integer DEFAULT 100) RETURNS integer LANGUAGE plpgsql AS $$
DECLARE
  a referral_attributions%ROWTYPE;
  referrer uuid;
  qualified integer;
  inserted integer;
  granted integer := 0;
BEGIN
  FOR a IN
    SELECT * FROM referral_attributions WHERE state = 'pending' AND NOT held AND vests_at <= p_at
    ORDER BY vests_at, owner_id LIMIT p_limit FOR UPDATE SKIP LOCKED
  LOOP
    SELECT owner_id INTO referrer FROM referral_codes WHERE code = a.code FOR UPDATE;
    qualified := referral_qualified_count(referrer) + 1;
    INSERT INTO referral_credit_events(owner_id, friend_digest, subscription_digest, kind, qualified_after, discount_percent_after, reason, recorded_at)
    VALUES (referrer, dc040_owner_digest(a.owner_id), encode(sha256(convert_to(a.subscription_ref, 'UTF8')), 'hex'), 'grant', qualified, referral_discount_percent(qualified), 'vested', p_at)
    ON CONFLICT DO NOTHING;
    GET DIAGNOSTICS inserted = ROW_COUNT;
    IF inserted = 0 THEN
      -- This subscription or friend already earned a credit: close this attribution so it cannot stall the batch.
      UPDATE referral_attributions SET state = 'rejected', closed_at = p_at, updated_at = p_at WHERE owner_id = a.owner_id;
      PERFORM referral_log(a.owner_id, 'attribution_refused', '{"reason":"already_credited"}', p_at);
      CONTINUE;
    END IF;
    UPDATE referral_attributions SET state = 'vested', vested_at = p_at, updated_at = p_at WHERE owner_id = a.owner_id;
    PERFORM referral_log(referrer, 'vested', jsonb_build_object('qualified_after', qualified, 'discount_percent', referral_discount_percent(qualified)), p_at);
    granted := granted + 1;
  END LOOP;
  RETURN granted;
END $$;

-- Fraud review decision for a held attribution. Returns: approved | rejected | not_held | not_found.
CREATE FUNCTION referral_review(p_friend uuid, p_decision text, p_at timestamptz DEFAULT now()) RETURNS text LANGUAGE plpgsql AS $$
DECLARE
  a referral_attributions%ROWTYPE;
  qualified integer;
BEGIN
  IF p_decision NOT IN ('approve','reject') THEN RAISE EXCEPTION 'Decision must be approve or reject' USING ERRCODE = '22023'; END IF;
  SELECT * INTO a FROM referral_attributions WHERE owner_id = p_friend FOR UPDATE;
  IF NOT FOUND THEN RETURN 'not_found'; END IF;
  IF NOT a.held THEN RETURN 'not_held'; END IF;
  IF p_decision = 'approve' THEN
    UPDATE referral_attributions SET held = false, hold_reason = NULL, updated_at = p_at WHERE owner_id = a.owner_id;
    PERFORM referral_log(a.owner_id, 'review_approved', jsonb_build_object('reason', a.hold_reason), p_at);
    RETURN 'approved';
  END IF;
  UPDATE referral_attributions SET state = 'rejected', held = false, hold_reason = NULL, closed_at = p_at, updated_at = p_at WHERE owner_id = a.owner_id;
  PERFORM referral_log(a.owner_id, 'review_rejected', jsonb_build_object('reason', a.hold_reason), p_at);
  RETURN 'rejected';
END $$;

-- The referrer's standing.
CREATE FUNCTION referral_standing(p_referrer uuid) RETURNS TABLE (qualified integer, discount_percent integer, pending integer, held integer) LANGUAGE sql STABLE AS $$
  SELECT referral_qualified_count(p_referrer), referral_discount_percent(referral_qualified_count(p_referrer)),
    (SELECT count(*)::integer FROM referral_attributions x JOIN referral_codes c ON c.code = x.code WHERE c.owner_id = p_referrer AND x.state = 'pending'),
    (SELECT count(*)::integer FROM referral_attributions x JOIN referral_codes c ON c.code = x.code WHERE c.owner_id = p_referrer AND x.held)
$$;
