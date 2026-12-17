-- DC-040 account erasure lifecycle: request channel and idempotency on receipts,
-- an erasure log (tombstones) that blocks resurrection and is replayed after a
-- restore, and an audit trail that holds no personal data.

-- A tombstone identifies an erased account by the SHA-256 of its owner UUID.
-- It holds no email, name or task content. The digest is only useful to match
-- an owner UUID that is already known, which is what restore replay needs.
CREATE FUNCTION dc040_owner_digest(owner uuid) RETURNS text LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE
  RETURN encode(sha256(convert_to(lower(owner::text), 'UTF8')), 'hex');

ALTER TABLE account_deletion_receipts
  ADD COLUMN channel text NOT NULL DEFAULT 'in_app' CHECK (channel IN ('in_app','public_web')),
  ADD COLUMN idempotency_key text CHECK (idempotency_key IS NULL OR (length(idempotency_key) BETWEEN 1 AND 200 AND idempotency_key ~ '^[A-Za-z0-9._:-]+$')),
  ADD COLUMN updated_at timestamptz NOT NULL DEFAULT now();
-- One in-app request per owner and idempotency key. Public requests are keyed by
-- their single-use verification token instead.
CREATE UNIQUE INDEX account_deletion_receipts_owner_key ON account_deletion_receipts(owner_id, idempotency_key)
  WHERE owner_id IS NOT NULL AND idempotency_key IS NOT NULL;
CREATE INDEX account_deletion_receipts_pending ON account_deletion_receipts(state, requested_at) WHERE state <> 'completed';

-- The idempotency key used when a verification token was redeemed, so a retry
-- with the same token and key replays the receipt and a different key is refused.
ALTER TABLE deletion_verification_tokens
  ADD COLUMN idempotency_key text CHECK (idempotency_key IS NULL OR (length(idempotency_key) BETWEEN 1 AND 200 AND idempotency_key ~ '^[A-Za-z0-9._:-]+$')),
  ADD CHECK ((used_at IS NULL) = (idempotency_key IS NULL) OR purpose = 'read_receipt');
CREATE INDEX deletion_verification_tokens_receipt ON deletion_verification_tokens(receipt_id, purpose);

-- Erasure log. No foreign key to receipts: a restored backup may predate the
-- receipt, and the log must still apply.
CREATE TABLE account_erasure_tombstones (
  owner_digest text PRIMARY KEY CHECK (owner_digest ~ '^[a-f0-9]{64}$'),
  receipt_id uuid NOT NULL,
  erased_at timestamptz NOT NULL DEFAULT now()
);

-- Audit trail: receipt, step and row counts only. Never owner IDs, emails or content.
CREATE TABLE account_erasure_audit (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  receipt_id uuid NOT NULL,
  event text NOT NULL CHECK (event IN ('requested','verification_issued','verified','sessions_revoked','stopped',
    'provider_account_deleted','data_erased','completed','receipt_delivery_failed','tombstone_replayed')),
  detail jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(detail) = 'object'),
  recorded_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX account_erasure_audit_receipt ON account_erasure_audit(receipt_id, id);

-- An erased owner can never be recreated, even by a request that was already in
-- flight or by a worker that still holds the owner ID.
CREATE FUNCTION dc040_block_erased_owner() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM account_erasure_tombstones WHERE owner_digest = dc040_owner_digest(NEW.owner_id)) THEN
    RAISE EXCEPTION 'Account was erased' USING ERRCODE = 'PE410';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER block_erased_owner BEFORE INSERT ON user_profiles FOR EACH ROW EXECUTE FUNCTION dc040_block_erased_owner();

-- Restore replay: erase every profile (and, by cascade, every owned row) that
-- the erasure log names, and close the matching receipts. Safe to run repeatedly.
CREATE FUNCTION dc040_replay_erasures() RETURNS integer LANGUAGE plpgsql AS $$
DECLARE
  erased integer;
BEGIN
  WITH gone AS (
    DELETE FROM user_profiles p USING account_erasure_tombstones t
    WHERE t.owner_digest = dc040_owner_digest(p.owner_id)
    RETURNING t.receipt_id
  ) INSERT INTO account_erasure_audit(receipt_id, event) SELECT receipt_id, 'tombstone_replayed' FROM gone;
  GET DIAGNOSTICS erased = ROW_COUNT;
  UPDATE account_deletion_receipts r SET state = 'completed', completed_at = t.erased_at, owner_id = NULL, updated_at = now()
  FROM account_erasure_tombstones t WHERE r.receipt_id = t.receipt_id AND r.state <> 'completed';
  DELETE FROM deletion_verification_tokens v USING account_erasure_tombstones t
  WHERE v.receipt_id = t.receipt_id AND v.purpose = 'verify_request';
  RETURN erased;
END $$;
