# Account erasure and public request flow (DC-040)

A person can delete their account in the app (web and native) or, without signing in, through the public web page. Both paths end in the same server-side lifecycle. The lifecycle is recorded per receipt in an audit trail that holds no personal data.

## Lifecycle

```
requested -> sessions revoked -> processing -> sign-in account deleted -> owned data erased -> completed
```

| Step | In-app request | Public request |
|---|---|---|
| Proof of identity | Signed-in session plus a fresh password sign-in of the same account, at most 5 minutes old (`amr` claim, `REAUTHENTICATION_MAX_AGE_SECONDS`). | Single-use link emailed to the account address. It is valid for 30 minutes and bound to its purpose. Only its SHA-256 hash is stored. |
| Session revocation | `revokeAllSessions` (Supabase global sign-out, DC-036). Both request tokens must then fail verification. If any token still verifies, or the provider cannot be reached, the receipt stays `requested`, a `stopped` audit event is written and nothing is erased (`503`). | The provider account is deleted, which removes every session and refresh token. `accountExists` must then answer "no" before any data is erased. |
| Provider account | `DELETE /auth/v1/admin/users/{id}`, then the API checks that the account is gone. If this fails, the receipt stays `processing`. `npm run jobs:account:erasure` finishes it later. | Same. |
| Data erasure | One transaction. It locks the profile row, counts owned rows, writes the tombstone, deletes `user_profiles` (cascades) and then every table that has an `owner_id` column, read from the live schema. It checks that zero owned rows remain; otherwise it rolls back. | Same. |
| Queued work | `jobs` rows are owned rows. Queued and running jobs are deleted in the same transaction. Their count is recorded as `queued_jobs_cancelled`. A worker that later writes for the owner fails: the tombstone trigger rejects a new `user_profiles` row (`PE410`, mapped to `401`). | Same. |
| Receipt | `202 DeletionReceipt`. If mail is configured, a receipt-status link is emailed (valid 30 days). | The verification email also contains the receipt-status link. |

The flow never erases data while the account can still sign in or still has a live session.

## Endpoints (DC-002 contract, unchanged)

| Method | Path | Auth | Notes |
|---|---|---|---|
| POST | `/api/v1/account/deletion` | Account JWT + `reauthentication_token` | Idempotent per owner and `idempotency_key`. |
| POST | `/api/v1/account/deletion-requests` | Public | Always `202` with the fixed acknowledgment. Limited per IP (5 per 15 minutes) and per email digest (3 per hour). |
| POST | `/api/v1/account/deletion-requests/verify` | Public, emailed token | The same token with the same key replays the receipt. The same token with another key answers `409`. |
| GET | `/api/v1/account/deletion-requests/{receipt_id}` | Receipt-scoped bearer token | Every mismatch answers the same `404`. |

Web pages: `/delete-account`, `/delete-account/confirm#token=…`, `/delete-account/receipt?id=…#token=…`, `/account-deleted`, and the "Delete account" section on `/account`. Tokens travel in the URL fragment, so they never reach servers or logs. The page removes the fragment from the address bar after reading it. Native: the "Delete account" section in Settings.

## Migration `004_dc040_account_erasure.sql`

- `account_deletion_receipts`: `channel`, `idempotency_key`, `updated_at`; unique `(owner_id, idempotency_key)`.
- `deletion_verification_tokens`: `idempotency_key` of the redemption.
- `account_erasure_tombstones(owner_digest, receipt_id, erased_at)`: the erasure log. `owner_digest` is the SHA-256 of the owner UUID.
- `account_erasure_audit(receipt_id, event, detail)`: lifecycle evidence with row counts only.
- Trigger `block_erased_owner` on `user_profiles` and the function `dc040_replay_erasures()`.

## Retention map

| Store | What happens at erasure | Kept afterwards | Personal data kept |
|---|---|---|---|
| `user_profiles`, `profile_goals`, `profile_responsibilities`, `task_lists`, `tasks`, `classifications`, `classification_history`, `classification_inputs`, `availability`, `schedule_blocks`, `plan_proposals`, `command_drafts`, `execution_records`, `consents`, `jobs`, and any later table with `owner_id` | Deleted in the erasure transaction. | Nothing. | None. |
| Supabase Auth user, sessions and refresh tokens | Deleted through the admin API before data erasure. | Whatever the provider keeps under its own terms (owner to confirm). | Provider-side only. |
| `account_deletion_receipts` | `owner_id` set to `NULL`, `state='completed'`. | Receipt ID, channel, dates. Retained as compliance evidence; the owner sets the period. | None. |
| `account_erasure_audit` | New events appended. | Event names, steps and row counts. | None. |
| `account_erasure_tombstones` | One row written. | Kept at least as long as the oldest backup that predates the erasure. | Owner UUID digest only; it matches a UUID that is already known and cannot be reversed to an email. |
| `deletion_verification_tokens` | Unused confirmation links deleted. | Hashes until expiry; then the job removes them. | None (hashes only). |
| Unverified public requests | Not erased: nothing was confirmed. | Removed by the job after 7 days. | Owner UUID until removed. |
| Database backups | Not edited. | Until they expire under the owner's backup schedule (owner-blocked). | Yes, until expiry. A restore replays the erasure log (below). |
| Device storage (web `sessionStorage`/`localStorage`, native secure store) | Cleared by the client after a successful request. | Nothing. | None. |
| App-store subscriptions | Not cancelled. Both the UI and the emails say so. | Store-side. | Store-side. |

### Restore rehearsal

1. Before and after each backup, run `npm run db:erasure:export -- <file>`. Keep the latest export with every backup, and keep it longer than the backup.
2. After a restore, run `npm run db:erasure:replay -- <file>`. It loads every tombstone and calls `dc040_replay_erasures()`. That deletes each restored account the log names and closes its receipts. It can run more than once.
3. The trigger then stops any request still in flight from recreating an erased owner.

`tests/deletion-db` rehearses this. It copies the database before any erasure (`CREATE DATABASE … TEMPLATE`, standing in for a backup) and erases three accounts. It exports the log, replays it into the copy, and checks that zero owned rows remain. A second replay must change nothing, and an unrelated owner must be untouched. A real provider backup and restore drill belongs to DC-030 and DC-050.

## Configuration (server only, owner-supplied)

| Variable | Purpose |
|---|---|
| `SUPABASE_SECRET_KEY` | The project's secret (service-role) key. The API uses it only for the admin user API and the lookup function. It is never sent to a browser, and it is never used for request authentication (DC-003 keeps the publishable key). |
| `DELETION_MAIL_URL`, `DELETION_MAIL_TOKEN`, `DELETION_MAIL_FROM` | An HTTPS mail relay that accepts `POST {from,to,subject,text}` with a bearer token. |
| `PUBLIC_WEB_ORIGIN` | The origin used in emailed links. It must use HTTPS, except on loopback. |

Every group is optional. A group that is only partly set fails startup and names the variables, never their values. If the admin key is missing, in-app deletion answers `503`. If admin, mail or origin is missing, the public paths answer `503`. Nothing is faked.

The project administrator must apply `infra/supabase/dc040-account-lookup.sql` to the Supabase project, not to the application database. Only `service_role` can execute it.

## Shared decisions (to confirm with reviewer A)

1. **Re-authentication is a fresh password sign-in proven by the `amr` claim** (at most 5 minutes old) and sent as `reauthentication_token`. Clients use a second, memory-only auth client, so the stored session is never replaced.
2. **In-app deletion is synchronous where possible.** The `202` receipt is `completed` on success, or `processing` after a provider failure. The `jobs:account:erasure` command finishes `processing` receipts. Scheduling it is a deployment task (DC-030/DC-044).
3. **Owner tables are discovered from the live schema** (every base table with `owner_id`, except receipts). A future owner table is therefore erased without a code change, and the zero-rows check proves it.
4. **Tombstones use SHA-256 of the owner UUID** and have no foreign key, so they still apply to a restore that predates the receipt.
5. **Public requests give one answer for every email.** The account lookup runs through a service-role-only SQL function in Supabase. Mail delivery failures are audited, not reported to the requester.
6. **Rate limits are per API instance and held in memory** (same as DC-020). A shared limiter is owner infrastructure.
7. **The mail provider is a generic HTTPS relay.** The owner chooses the provider; the API holds no provider SDK.
8. **The web footer of the sign-in page links to `/delete-account`.** This is the public path that store listings can point to.

## Owner-blocked

- The real Supabase project: `SUPABASE_SECRET_KEY` and the lookup function. The admin calls have been verified only against a loopback stand-in. Supabase's handling of the new `sb_secret_` keys in the `Authorization` header needs a live check.
- A real mail provider and sender domain (`DELETION_MAIL_*`).
- The public domain (`PUBLIC_WEB_ORIGIN`) and publication of the public page in the store listings.
- The backup schedule and retention period, and the receipt retention period.
- A schedule for `npm run jobs:account:erasure`.

## Limitations

- After a provider outage, a receipt stays `processing` until the job runs. The sessions are already revoked, so the account cannot be used meanwhile.
- Data is erased only after the provider account is confirmed deleted. A tombstoned owner with a live provider account can therefore only appear if the Supabase Auth project itself is restored from a backup. The API then answers that account with `401`, and a public request for it is acknowledged without action. The owner's restore runbook must delete such accounts again. The erasure log gives the digests to match.
