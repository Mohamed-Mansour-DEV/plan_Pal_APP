-- DC-056 review follow-up: a store billing hold or pause gets its own lifecycle state, 'on_hold'.
-- It grants no access, exactly like 'expired', but the reconcile job keeps re-reading it, so a lost recovery
-- notification (Google SUBSCRIPTION_RECOVERED) cannot leave a paying user on Free until they restore by hand.
-- Existing rows are untouched: a hold stored as 'expired' before this migration stays 'expired', and the next
-- store notification or proof for it applies as usual. Migration 009 is not edited.
--
-- contract-approved: DC-056
-- Widening a CHECK needs DROP CONSTRAINT, which the expand-only lint refuses. It removes nothing an older build
-- reads: the new check accepts every value the old one did. No supported build ships entitlements (009 is part of the
-- unmerged DC-056 change and the feature is off by default), so no older build can meet an on_hold row. Reviewer: confirm.

ALTER TABLE store_subscriptions DROP CONSTRAINT store_subscriptions_state_check;
ALTER TABLE store_subscriptions ADD CONSTRAINT store_subscriptions_state_check
  CHECK (state IN ('pending','active','grace','canceled','refunded','on_hold','expired'));

ALTER TABLE store_events DROP CONSTRAINT store_events_mapped_state_check;
ALTER TABLE store_events ADD CONSTRAINT store_events_mapped_state_check
  CHECK (mapped_state IN ('pending','active','grace','canceled','refunded','on_hold','expired'));

DROP INDEX store_subscriptions_due;
CREATE INDEX store_subscriptions_due ON store_subscriptions(updated_at) WHERE state IN ('active','grace','canceled','pending','on_hold');
