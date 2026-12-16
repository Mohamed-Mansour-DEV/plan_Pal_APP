# DC-040 — Account erasure and public request flow

Branch `arda-dc-040`, based on `arda-dc-036` (`cc10925`). Tested commit `b69d4f18b8b13f86944dbae9bb7c9e15e615e463`. Owner B, reviewer A.

The design, retention map and restore procedure are in [docs/architecture/account-erasure.md](../../architecture/account-erasure.md).

## Behavior

- **In-app deletion, web:** the "Delete account" section is on `/account`. It explains what is deleted and what is kept. It asks for the password and for a confirmation checkbox. A separate, memory-only auth client signs in again to get the proof, so the stored session is never replaced. After a `202`, this browser signs out and clears its storage, then opens `/account-deleted`.
- **In-app deletion, native:** the "Delete account" section is in Settings. `NativeIdentity.deleteAccount` does the same steps. On success, the secure store and the account cache are cleared and the sign-in screen shows the outcome.
- **Public web path:** `/delete-account` gives the same acknowledgment for every email. The emailed `/delete-account/confirm#token=…` link deletes the account after one button press. Retrying with the same token replays the same idempotency key. `/delete-account/receipt?id=…#token=…` shows the status. Tokens stay in the URL fragment and are removed from the address bar. The sign-in page footer links to `/delete-account`.
- **Server:** the lifecycle is `requested -> sessions revoked -> processing -> provider account deleted -> data erased -> completed`. Every session is revoked first through `revokeAllSessions`. If any request token still verifies, the flow stops with `503` and erases nothing. Data is erased in one transaction across every table that has `owner_id`, including queued and running `jobs`. A zero-rows check runs before commit. A tombstone blocks the owner from coming back. The audit trail holds events and row counts, with no personal data.
- **Recovery:** `npm run jobs:account:erasure` finishes receipts left in `processing` after a provider outage. It also removes public requests not verified within 7 days, and expired links. `npm run db:erasure:export` and `npm run db:erasure:replay` reapply the erasure log after a restore.

## Endpoints and migration

- The DC-002 contract operations are now implemented. The contract is unchanged; `contracts:check` reports 77 schemas and 35 operations.
  - `POST /api/v1/account/deletion` (`requestAccountDeletion`)
  - `POST /api/v1/account/deletion-requests` (`requestPublicDeletion`)
  - `POST /api/v1/account/deletion-requests/verify` (`verifyPublicDeletion`)
  - `GET /api/v1/account/deletion-requests/{receipt_id}` (`getDeletionReceipt`)
- `db/migrations/004_dc040_account_erasure.sql` adds:
  - receipt channel, idempotency key and `updated_at`;
  - the token redemption key;
  - `account_erasure_tombstones` and `account_erasure_audit`;
  - the `block_erased_owner` trigger and `dc040_replay_erasures()`.
- `scripts/contracts/test-db.mjs` now expects four migrations.
- `infra/supabase/dc040-account-lookup.sql` is owner-applied, and only to the Supabase project. It is not an application migration.
- CI runs `npm run test:deletion:db`.

## Verification

| Check | Result |
| --- | --- |
| Root `lint`, `typecheck`, `test`, `build` | Pass. Test files 31 passed, 1 skipped (32). Tests 554 passed, 3 skipped (557). |
| `contracts:check`, `test:contracts` | Pass. 77 schemas, 35 operations; 50 tests. |
| `test:contracts:db` | 39 checks passed. Migrations 001–004 applied and replayed. |
| `test:integration` | 12 files, 265 tests passed. |
| `test:identity` | 7 files, 79 tests passed, including the new `account-erasure.test.mjs`. |
| `test:identity:db`, `profile`, `tasks`, `availability`, `planner`, `apply`, `schedule`, `classification` DB suites | 35, 10, 8, 6, 7, 21, 7 and 23 tests passed. |
| `test:deletion:db` (new) | 8 tests passed against local PostgreSQL, with loopback Supabase Auth, admin and mail stand-ins. |
| `test:e2e` | First run: 46 passed, 1 failed, 3 skipped. All 6 new `account-deletion.spec.ts` tests passed. The failure was `voice.spec.ts:122` (DC-020): the fake microphone gave "The recording could not be used". DC-040 has no code on that path, and the same test failed once during development. Rerun on the same commit: 47 passed, 3 skipped. |
| `typecheck:mobile` | Pass. |
| Mobile Jest, iOS and Android presets | 16 suites. 121 passed, 3 skipped (124). The skips are the existing DC-035 Android back-button cases under the iOS preset. |

Logs are in [logs/](logs/). Paths are scrubbed to `<repo>`. The database URL and password do not appear in them.

## Acceptance mapping

| Acceptance item | Proof |
| --- | --- |
| Both request paths work | `deletion-db`: in-app lifecycle to `completed`, and public request, email, confirm and receipt. `account-deletion.spec.ts`: web pages for both paths. `identity-navigation.test.tsx` and `identity.test.ts`: native Settings flow. |
| Other users cannot request deletion for a target | `deletion-db`: B's session with A's proof answers `401`. Naming `owner_id` answers `422`. Stale (>5 min) or invalid proofs answer `401`. In every case, no receipt is written and both accounts are intact. The public path mails only the account address and answers the same for unknown emails. Receipt reads need the receipt-scoped token, and a wrong token answers `404`. |
| Deleted data absent from active stores | `deletion-db`: zero owned rows in every table with `owner_id`, while the other owner's counts are unchanged. Audit row counts match the counts before erasure, including `queued_jobs_cancelled`. |
| Account cannot sign in | `deletion-db`: the provider user is gone, password sign-in fails, and all three tokens (phone, browser, re-authentication) answer `401`. Inserting the profile again raises `PE410`. A surviving session stops the flow before any erasure. |
| Restore rehearsal reapplies tombstones | `deletion-db`: a pre-erasure copy is restored and the exported log is replayed. 3 accounts are erased, the replay is idempotent, an unrelated owner is untouched, and the export holds no personal data. |
| Retention exceptions disclosed | Retention map in `account-erasure.md`. The same text appears on the public page and in the web and native sections. It covers backups until expiry, the anonymous receipt and audit, and app-store subscriptions. The emails repeat the subscription exception. |

## Owner-blocked and not run

- **Supabase project:** `SUPABASE_SECRET_KEY` and the lookup function. The admin calls are verified only against a loopback stand-in. The handling of `sb_secret_` keys in `Authorization` needs a live check.
- **Mail:** a real mail relay and sender (`DELETION_MAIL_URL`, `DELETION_MAIL_TOKEN`, `DELETION_MAIL_FROM`).
- **Public domain:** the domain (`PUBLIC_WEB_ORIGIN`) and the store-listing link to `/delete-account`.
- **Retention periods:** the backup schedule and retention, and the receipt retention period.
- **Job schedule:** scheduling `jobs:account:erasure` (DC-030/DC-044).
- **Backup drill:** a provider backup and restore drill (DC-030/DC-050).

Without these settings, deletion answers `503`. Nothing is faked in production code.

## Decisions for shared review

These are listed in `account-erasure.md`, "Shared decisions":

1. Re-authentication uses the `amr` claim, at most 5 minutes old, from a memory-only client.
2. The in-app request is synchronous, and a job finishes it after an outage.
3. Owner tables are discovered from the live schema.
4. Tombstones are SHA-256 of the owner UUID, with no foreign key.
5. The public path gives the same answer for every email, using a service-role-only lookup.
6. Rate limits are kept in memory, per instance.
7. Mail goes through a generic HTTPS relay.
8. The sign-in footer links to `/delete-account`.

## Limits

- Rate limits are per API instance.
- A receipt stays `processing` until the job runs after a provider outage. Sessions are already revoked by then.
- If the Supabase Auth project is restored from a backup, deleted provider accounts must be deleted again by the owner's runbook.
- `voice.spec.ts` is flaky under load. It is pre-existing DC-020 behavior and outside this ticket.
