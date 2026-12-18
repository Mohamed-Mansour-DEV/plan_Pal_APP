# Qualified referral ledger (DC-059) — operator guide

Ticket SCRUM-94. Owner B, reviewer A. Code: `apps/api/src/modules/referral/`, migration `db/migrations/009_dc059_referral_ledger.sql`.

## What it does

A user has one referral code (10 characters, no 0/O/1/I/L). A friend attaches a code once. When the friend's **first verified paid subscription** is recorded, the credit is *pending* for 14 days. If it is not refunded by then, a vesting run turns it into a credit for the referrer. A refund before vesting cancels it; a refund after vesting reverses the credit. Every transition is a SQL function, so two API replicas cannot double-credit.

Referrer discount after n qualified friends: `min(30, 10 + 2*(n-1))` percent (n=0: 0). Same formula and cap as `config/store-offer-plan.v1.json` (DC-055); a test pins both.

## States of an attribution

`attributed` (code attached, friend not paid) → `pending` (first paid, waiting 14 days) → `vested` (credit granted) → `reversed` (refunded after vesting). A refund while `pending`, or a refund of any kind, closes it: a refunded friend can never qualify again. `rejected` is an operator decision.

## Rules enforced in the database

- One referrer per friend; one code per user; one first paid subscription per friend; a subscription reference is used once.
- Self referral and attaching a code after the friend already paid are refused.
- A credit is keyed by the friend's erasure digest: one grant and at most one reversal per friend. Replays return `duplicate`.
- Holds: more than 10 attributions on one code in 24 h (`burst`), or two users who used each other's codes (`reciprocal`). A held attribution never vests until an operator approves it.
- Erasure: a friend who erases their account does not remove the referrer's earned credit (the ledger is keyed by digest); an erased referrer loses their rows with the account. A refund that arrives after the friend erased still reverses the credit: the credit event keeps a SHA-256 of the store subscription reference (not the reference itself).

## Operator commands (psql on the production database)

```sql
SELECT referral_vest_due();                    -- vest everything whose 14 days passed; returns the number vested. Run at least hourly.
SELECT * FROM referral_attributions WHERE held; -- attributions waiting for review
SELECT referral_review('<friend-uuid>', 'approve');  -- or 'reject' (no credit)
SELECT referral_standing('<referrer-uuid>');    -- qualified count, discount percent, pending count
SELECT * FROM referral_audit WHERE owner_id = '<uuid>' ORDER BY id;
```

No scheduler is wired yet: until a worker calls `ReferralLedger.vestDue()`, the operator runs the first command.

## Integration contract for DC-056 (not built yet)

DC-056 must call, after verifying the store receipt: `ledger.recordFirstPaid(friend, subscriptionRef, paidAt)` and on a verified refund `ledger.recordRefund(subscriptionRef)`. These are internal methods; **no HTTP route exposes them**, so a client cannot claim a payment. Attaching a code is `ledger.attribute(friend, code)`; DC-056 or the API route ticket decides where it is exposed.

## Proposed, awaiting owner confirmation

14-day window; burst threshold (10 per 24 h); annual plans earn no credit; stacking beyond the 30 % cap is not allowed. These are defaults from the DC-055 proposal, not approved values. Change them by editing `referral_vest_interval()` / the burst constant in a new migration.

## Not done

No real store receipts or sandbox purchases (DC-056 missing); no public API route, contract or mobile UI; no scheduler; tested on PostgreSQL 16 locally, CI runs 18; no AWS.
