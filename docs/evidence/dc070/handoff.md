# DC-070 handoff: institutional administration and contract lifecycle

Owner A (built by C on A's behalf), reviewer C. Stacked on DC-069 (`c-dc-069`, PR #87): this branch contains DC-069 as reviewed in #87 (f3b470d) plus DC-070. Merge DC-069 first.

**Scope: complete in code.** Contracts, invoice claims, finance operator controls with audit, grace and suspension, seat ceiling, and web screens for organization setup, invitations, roles, seats, contract and invoices. Items the ticket leaves to the owner are covered by a labelled **simulated** stand-in: the contract policy (`docs/evidence/dc070/simulated/contract-policy.json`). Credentials stay outside source: the only configuration is `FINANCE_OPERATOR_IDS`.

## Acceptance evidence

| Acceptance | Test | Result |
| --- | --- | --- |
| Unpaid client claims cannot activate a contract | `tests/organizations-db/contracts.test.mjs` (49 tests in the suite, two replica pools): claim keeps `pending`; owner, admin, billing and strangers get 404 on every finance route; new members refused 409 `CONTRACT_INACTIVE`; only operator verification activates; double and concurrent decisions: one wins | pass |
| Billing role cannot read private tasks | billing reads contract and claims; a member's task is 404 for owner, admin and billing and absent from lists; foundation tests scan the module and the web screens for task endpoints | pass |
| Seat changes respect contract quantity | limit above quantity refused; finance cannot lower quantity below seated members; lowering the quantity lowers the limit; last-seat race with 6 acceptances over 2 replicas fills exactly the quantity | pass |
| Expiry and grace appear accurately | `days_to_end`/`days_to_grace_end` (11 and 25 for a term 10 days and 1 hour out), grace after the end date, expired after grace, zero grace days, renewal needs new terms and a verified invoice (the new period stays `pending` until then); web wording tested for every state | pass |

Also: every finance decision audited and append-only (including after the operator's erasure); erasure classification for the three new tables; contracts regenerated (116 schemas, 62 operations); web screens follow the API permission matrix (`tests/foundation/institution.test.ts` compares them role by role).

## Files

`db/migrations/016_dc070_contracts.sql`, `apps/api/src/modules/organizations/{contracts,contract-route}.ts` (+ permissions, service error mapping), `apps/api/src/{app,server}.ts`, contract files, `apps/web/src/features/institution/*`, `RoutePage.tsx`, `tests/organizations-db/contracts.test.mjs`, `tests/foundation/institution.test.ts`, classification and hardening tests, `.env.example`, `docs/runbooks/institution-contracts.md`.

Reviewer notes: migration 016 replaces two DC-069 trigger functions (`CREATE OR REPLACE`, no drops). The finance routes answer 404 to non-operators on purpose. Web screens are not yet covered by an end-to-end browser test.

## Review fixes (reviewer A, 19 December)

1. **Rebuilt on the current DC-069 and `main`.** This branch held an older copy of the DC-069 commit (`0a17297`, migration 013). It now has DC-069 as reviewed in #87 (`f3b470d`, migration 015, seat-limit 422, no dead paid-create option, owner cap on transfer, invitation purge), and `main` at `eb59f9d` (DC-058, DC-061, DC-063).
   * The migration is renamed to `016_dc070_contracts.sql` (content unchanged). The order is 012 DC-060, 013 DC-058, 014 DC-063, 015 DC-069, 016 DC-070.
   * The contract files were regenerated (116 schemas, 62 operations), with the DC-061 referral routes kept.
2. **Bug: renewal opened the new period without a verified invoice.** After a contract had been verified once, `PUT /finance/organizations/{id}/contract` with a new period kept the stored status `active`. The new period was therefore active and admitted members, although nobody had claimed or verified an invoice for it. The old test missed this because it verified a claim on a contract that was already active.
   * Fix: new period terms (a different start or end) put an `active` contract back to `pending` and clear `activated_at`. A later reinstatement then also returns to `pending`.
   * Changing only the quantity or the grace days inside the same period keeps the contract as it is.
   * Tests:
     * the renewal test now asserts `pending`, `admits_new_members: false` and 409 `CONTRACT_INACTIVE` before verification;
     * new: a new period while suspended, then reinstated, comes back `pending`;
     * new: an amendment inside the same period stays active.
   * The test terms use one fixed period per file, because `Date.now()` on every call made each call a new period.
   * Mutations: not resetting the status fails 1 test; keeping the old activation fails 2.
3. **Owner moves:** the three DC-070 tables are listed in `EXCLUDED_TABLES` as control-plane tables, like the DC-069 tables.

Checks after the fixes (Windows 11, Node 24, PostgreSQL 18):
* These pass: lint, typecheck, build, compat:check, contracts:check, security:scan, test:startup, test:contracts and test:compat.
* npm test: 977 passed, 3 skipped.
* All 23 DB suites pass, including organizations (49), contracts (39 checks), deletion (20), scale (24) and redemption (65).
