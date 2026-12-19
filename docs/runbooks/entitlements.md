# Runbook: subscription entitlements (DC-056)

Design: `docs/architecture/entitlements.md`. Never paste a receipt, token, signed payload or key into a ticket, log or chat.

## Turn it on

1. Apply migrations 010 and 011 (`npm run db:migrate`).
2. Set `STORE_PRODUCTS` (`apple:<product id>=pro,google:<product id>=pro_plus,...`). Product ids come from the owner's store setup (DC-055 is blocked on them). A product that is not listed grants nothing.
3. Set `ENTITLEMENTS_ENABLED=true` on the API and on the classification worker (same value). Until a real store adapter exists, nothing can be verified, so every account stays Free unless it is on an allow-list.
4. Real Apple and Google adapters, their credentials and the store webhook URLs are not delivered yet (handoff, "Needs real store access"). `STORE_TEST_ADAPTER_SECRET` turns on the signed TEST double for local work. The API and the reconcile job refuse it (startup error naming only `STORE_TEST_ADAPTER_SECRET`) unless `PLANPAL_ENV` is exactly `local` or `test` and `NODE_ENV` is not `production`. An unset or any other name (staging, production, a typo) refuses. It is also refused when `ENTITLEMENTS_ENABLED` is not `true`.
5. Schedule `npm run jobs:entitlements:reconcile` (suggest every 15 minutes). It needs the same variables and `DATABASE_URL`.

## Questions you will get

* **"I paid and have no access."** `GET /entitlements` for that account (through support tooling, not by reading the tables to a user). Check `state` and `access_until`. `pending`: the store has not confirmed payment. Ask the user to open the app and use Restore. If the purchase was made without the account's binding token, it cannot be linked by design: the user must contact the store about the purchase and buy again in the signed-in app.
* **"I changed phones."** The same account sees the same entitlement on any device. Sign in and use Restore if the store proof is needed.
* **"I deleted my account but I am still billed."** Deleting the account does not cancel the store subscription. The user must cancel in the App Store or Google Play. A purchase cannot be moved to a new account.
* **"My subscription ended but I can still use AI."** Access ends at `period_end` or `grace_end` by the database clock, even without a notification. If it is later, check that `ENTITLEMENTS_ENABLED` and the allow-lists are as expected: an account on `COMMANDS_ALLOWED_OWNERS` or `TRANSCRIPTION_ALLOWED_OWNERS` keeps access by that list.

## Checks (read only)

```sql
-- counts by state, no personal data
SELECT platform, state, count(*) FROM store_subscriptions GROUP BY 1, 2 ORDER BY 1, 2;
-- how events were treated in the last day
SELECT platform, outcome, count(*) FROM store_events WHERE received_at > now() - interval '1 day' GROUP BY 1, 2;
```

Many `unbound` events that stay `unbound` mean purchases that were never linked to an account (a missing binding token). Many `stale` events are normal after an outage: stores resend old messages.

## Incidents

* **Webhook failing signature checks** (`401`): wrong or rotated store credentials or certificates in the adapter. Do not disable verification. Stores retry, and reconciliation repairs what was missed.
* **Store unreachable** (`503`): no state changes. Access stays as last verified until `period_end` or `grace_end`. Reconcile resumes by itself.
* **Wrong access for one account**: fix it by getting the right store event or reconcile to run, never by editing rows. If a row must be corrected by hand, record why in the incident log. `owner_id` must never be updated.
