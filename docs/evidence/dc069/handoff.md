# DC-069 handoff: organization identity and seat permissions

Owner B (built by C on B's behalf), reviewer C. Base: `main` at 414457d (after merging DC-060, DC-058 and DC-063). Dependencies DC-007 (identity) and DC-056 (entitlements, not coupled: seats are membership counts).

**Scope: complete in code.** Organizations, memberships, invitations and seat limits, the four-role matrix, tenant-bound endpoints and database-level seat and last-owner guards, with real-PostgreSQL tests. Nothing is simulated or missing for this ticket. Not included (listed in the runbook): email delivery, client UI, renaming, deleting an organization that still has other members, organization-paid access, and moving organization members between shards.

## Acceptance evidence

| Acceptance | Test (`npm run test:organizations:db`, 40 tests, two API-replica pools) | Result |
| --- | --- | --- |
| Cross-tenant ID substitutions fail | every organization route with a foreign organization id; foreign member/invitation/transfer target paired with the caller's own organization; foreign id answers identically to a made-up id | 404, nothing changed |
| Expired invitations fail | expiry in the past equals an unknown token (same status and body) | pass |
| Replayed invitations fail | second use by another person, by the same person, from the other replica; revoked token; a token kept by a removed admin | 404 |
| Concurrent last-seat acceptance activates at most one member | 8 simultaneous acceptances over 2 replicas for 1 free seat, 5 rounds; also 4 simultaneous uses of one token | at most 1 success; losers 409 `SEAT_LIMIT_REACHED` and stay pending |
| Last owner cannot leave without transfer | leave, remove, demote refused (409 `LAST_OWNER_REQUIRED`); two owners leaving at once leave one; transfer then leave works; erasure promotes a successor, tested both with direct SQL and through the real `AccountErasure` service (longest-standing admin promoted; the empty organization is removed after its last person is erased) | pass |
| Administration cannot reach task content | owner, admin and billing cannot read, list or delete a member's task; foundation test scans the module for task tables | pass |
| Matrix | each role by action over HTTP; unit table pinned in `tests/foundation/organizations.test.ts` (8 tests) | pass |

Also: contracts regenerated (96 schemas, 50 operations, `docs/architecture/api.yaml`), `deletion-db` classification extended (organization tables follow erasure through foreign keys, no task link), `compat:check` unaffected (migration only adds objects).

## Files

`db/migrations/015_dc069_organizations.sql`, `apps/api/src/modules/organizations/{permissions,service,route}.ts`, `apps/api/src/app.ts`, contract files (`definitions.mjs`, `validation.mjs`, fixtures, tests, generated schema and docs), `tests/organizations-db/*`, `tests/foundation/organizations.test.ts`, `vitest.organizations-db.config.ts`, CI step, `docs/runbooks/organizations.md`.

Notes for the reviewer: the ownership-transfer body field is `new_owner_id` because the API rejects any body field named `user_id` ("ownership is assigned by the server"). Migration 015 follows main's 012 (DC-060), 013 (DC-058) and 014 (DC-063).

## Review fixes (PR #87)

1. **Migration renumbered to 015.** `main` already has 012 (DC-060), 013 (DC-058) and 014 (DC-063). `013_dc069_organizations.sql` became `015_dc069_organizations.sql`; the version list in `scripts/contracts/test-db.mjs` keeps one assertion ending `..., '014_dc063_revenue_reporting.sql', '015_dc069_organizations.sql'`. CI step for `test:organizations:db` kept next to main's new steps.
2. **Lowering the seat limit** now answers 422 `VALIDATION_ERROR` "The seat limit cannot be lower than the people already seated." (no new error code). A join into a full organization still answers 409 `SEAT_LIMIT_REACHED`. Both paths are tested (4 members, PATCH to 2; accept into a full organization).
3. **Dead paid-create option removed.** `requirePaidToCreate` and the `gate` option are gone from `OrganizationService`; nothing referenced them (no test, no route). Paid activation and contract quantity belong to DC-070 (stated in the runbook).
4. This handoff and the PR description are updated for migration 015 and the counts below.

Extras:

* **a. Owned-organization cap (5)** now also applies to ownership transfer and to promotion to owner in `changeRole`, serialized by a lock on the target's profile row. Tests: transfer to a person who owns 5 is refused (422, nothing changed); promotion of such a person is refused; a transfer under the cap still works.
* **b. DC-046 owner move.** `organizations`, `organization_members` and `organization_invitations` are listed in `EXCLUDED_TABLES` as control-plane tables (they have no `owner_id`, so the schema-guard test could not see them). The runbook notes that they live in one global database. The scale-db owner-move tests pass.
* **c. Erasure succession through the real service.** New test drives `AccountErasure.requestInApp` with stub sessions and provider admin (no network): erasing the owner promotes the longest-standing admin, erasing the rest removes the organization.
* **d. Invitation retention.** `jobs:retention` (`purgeExpired`) now deletes invitations of every state 24 hours after expiry, in bounded batches. The migration adds index `organization_invitations_expiry (expires_at, id)` so the purge reads the expired prefix. One test covers pending, revoked and accepted rows and keeps a live invitation.

## Review fixes, round 2 (PR #87)

5. **Owner moves no longer strip organization roles.** Memberships cascade from `user_profiles`, and `purgeMovedOwner` deletes that row on the source, which deleted the person's memberships and fired succession (organizations handed on or deleted). `moveOwner` now refuses a person who belongs to any organization before anything is copied, and `purgeMovedOwner` refuses one too, checking under a lock on the profile row so a join in flight cannot slip past; it now runs in its own transaction (pool or idle connection). New scale-db test: move refused, purge refused through a pool and a connection, roles and rows unchanged.
6. **Invitations follow their creator.** A trigger revokes a person's pending invitations when they leave or are removed, and those their new role could not have created when they are demoted (including the former owner on transfer, who loses their admin invitations). The invitation list shows `created_by` (contract regenerated: still 96 schemas, 50 operations). Five tests, including a removed admin whose kept token now answers 404.
7. **Succession respects the ownership cap where it can.** Heirs who already own 5 are passed over while anyone else remains; only a sole remaining heir at the cap is promoted, so an organization is never left ownerless. A foundation test pins the trigger's `5` to `MAX_OWNED_ORGANIZATIONS`. Two tests.
8. **The last person can leave.** An owner who is the only member may leave, which deletes the organization and its invitations (the only way to close one, and it frees a place under the cap). Pending invitations, then the organization row, are locked in the order acceptance takes them: a join in flight either completes first (leaving answers 409) or finds its invitation gone (404); acceptance also maps a vanished organization to 404 rather than 500. Four tests, one racing leave against accept over two replicas.
9. **Smaller:** `list()` reads all organizations in one query instead of one per row. The runbook's manual 90-day purge line is replaced by the retention job, and its shards paragraph is rewritten. The "two owners leave at once" test now keeps a third member, since a second owner who is the only person left may now leave and close the organization.

Migration 015 changed in place (two triggers, succession order). It is not on `main` yet; a local database that applied the earlier version needs to be recreated.

## Open product questions (behaviour unchanged on purpose)

* Several owners per organization stay allowed, and one owner may remove another.
* An invitation stays a bearer token: whoever holds it can join with the invited role, and it is not tied to an email address (7-day expiry, revocable).
* Billing can still set `seat_limit` through the seats endpoint; how seats are priced and who may change them is for DC-070/071 (cap raises at the free base of 5 once funded budgets attach to seats).
* A billing contact occupies a seat like any member.
* On owner erasure, succession can fall through to a plain member. The alternative under discussion: promote only an admin or billing contact, and if only plain members remain, leave the organization ownerless and flagged for support.

## Verification

Round 1 (PR author, real PostgreSQL 16 in a throwaway Docker container on 127.0.0.1): `lint`, `typecheck`, `build`, `test:startup` (6), `test:compat` (27), `compat:check`, `contracts:check` (96 schemas, 50 operations), `test:contracts` (65), `security:scan` (0 findings), `npm test` (965 passed, 3 skipped); database suites `test:contracts:db` (39), `test:organizations:db` (29), deletion (20), identity (35), profile (13), compat (7), usage (67), entitlements (55), security (5), redemption (50), referral (29), revenue (21), consent (9), jobs (31), scale (24); `test:integration` (319).

Round 2 (PostgreSQL 16 on 127.0.0.1; Node 22, since Node 24 could not be installed in that environment, run with `--engine-strict=false`): `lint`, `typecheck`, `build`, `contracts:check` (96 schemas, 50 operations), `compat:check`, `security:scan` (0 findings), `npm test` (966 passed, 3 skipped; one timing-sensitive transcription test failed once under load and passed on rerun and in isolation), `test:organizations:db` (40, three runs), `test:scale:db` (25), `test:contracts:db` (39), deletion (20), identity (35), security (5), compat (7), jobs (31), `test:integration` (319) after `db:migrate` and `db:seed`. Not rerun in round 2: profile, usage, entitlements, redemption, referral, revenue and consent database suites (untouched by this round).
