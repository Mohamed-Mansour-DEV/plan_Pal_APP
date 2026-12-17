# DC-002 contract decisions and integration boundaries

Status: local implementation for reviewer A. All concrete field names, encodings and defaults introduced by this contract remain reviewable engineering choices; none is represented as prior team approval. No product/stack/visual or acceptance-threshold change is intended.

## Source authority and coverage

The user assigned DC-002 on 2 November 2026. The supplied Blueprint Sections 3-8 define the core. Its explicit Section 18 contract additions, current list/classification additions and Section 21 clarifications also apply. The derived backlog preserves these additions. The index, PDF and advisor slide are navigation/coordination summaries and do not replace the Blueprint.

All 23 operations expanded from Section 8's combined method rows are included. Four list operations and eight job/consent/account-deletion operations bring the total to 35. The [generated inventory](endpoint-inventory.md) maps every operation to its source. The public verification and receipt path names are concrete proposals for Section 18's unnamed public/receipt interfaces.

The commercial sections were reviewed for boundaries: ordinary CRUD/lists, persistence, priorities and deterministic planning remain Free; provider-backed classification, interpretation and transcription require consent and funding. Subscription, referral, wallet, template and institution services belong to DC-055 onward and their named owners. This contract does not invent their unspecified endpoint inventories or implement those tickets. Future changes must extend this same contract set under the relevant tickets.

## Representations

- JSON Schema 2020-12; OpenAPI 3.1.0; UTF-8 JSON. Input objects reject undocumented fields, including client-supplied `owner_id`. Owner comes from the verified authentication context. IDs are UUIDs; UTC timestamps end in `Z`.
- Entity output fields are explicit; nullable values are sent as `null`. Create/patch input may omit optional editable fields. Omission preserves/defaults a value; explicit `null` clears only a nullable field. Strings are normalized at the client/handler boundary before strict validation; storage rejects leading/trailing whitespace in task/list titles. The schema validator itself never mutates or coerces input.
- `q` is the search text; `quadrant` is the Q1-Q4 filter. Pagination uses an opaque cursor over stable `(created_at,id)` order, limit 1-50. Cursor ownership/signature and actual ordering require DC-008 implementation, not only a string schema.
- Task creation without `list_id` uses the owner's Inbox. API `List.is_inbox` is an explicit output helper to identify the protected system list without depending on its display name. Archived lists and reorder use PATCH; there is no invented batch-reorder endpoint.
- Nonempty list deletion includes `target_list_id` and `expected_target_version` in the query alongside `expected_version`. Reassignment and deletion occur in one transaction under DC-008. Empty-list deletion does not require a destination. Inbox cannot be deleted or archived through a list action; account erasure can remove it with the account.
- `Task.classification_status` is the joined classification state. It is not a second independent database state; `task_contract_rows` exposes that read model. DC-008 must create a task plus its initial classification record atomically. The core migration does not enqueue jobs on inserts.
- The latest classification source vocabulary is `manual` / `evidence_policy`, superseding earlier illustrative `system/user` prose. Unresolved capture has source `null`. `manual_required` is distinct from a failed/pending provider job. Manual Q1-Q4 has `state=classified`, `source=manual`, and no fabricated model ID.
- PATCH operations use `expected_version` and require a real editable change. Task status changes represent completion/reopening. Schedule writes carry expected task/schedule versions; a block patch/delete also carries its block version. A failed optimistic predicate must become 409 in its future handler.
- Goals/responsibilities are normalized owned tables, exposed as arrays in the profile. At most five **active** entries in each collection. Inactive history may remain; duplicate IDs are rejected by the semantic validator and database keys.
- Additional textual bounds not numerically specified in the source (goal titles 120/descriptions 2000, explanation 2000, reason code 100, query 200, cursor 2048, idempotency key 200) are documented defensive engineering proposals for review, not new approved product quotas. No task-count, schedule-count, price, paid allowance or free-AI allocation is introduced.

## Time, plans and commands

Intervals are half-open `[start,end)`. Adjacent windows/blocks are valid; exclusion constraints reject overlap for the same owner while allowing the same times for different owners. Plan ranges are at most 31 **local calendar days**, including DST transitions; they are not blindly limited to 31x24 UTC hours. The semantic helper receives the authenticated profile timezone, never the untrusted command hint.

An omitted plan range means the current local week; omitted `include_Q3`/`include_Q4` mean false and omitted replan IDs mean none. These defaults are handler responsibilities. Supplied from/to must occur together. Proposal/draft expiry defaults to ten minutes in storage. Actual TTL checking, selected-placement membership, snapshot versions, availability, duration, deadline/gap policy, locks, ownership, no-partial-apply and replay behavior must be checked transactionally by DC-015/016/017/022. The database exclusion is only one part of that proof; no planner implementation is claimed here.

Typed/spoken drafts support create, edit, complete, reopen, schedule, reschedule, unschedule and generate-plan only. No spoken deletion. Payloads are typed by intent. An unresolved draft has `payload=null` and at least one question. PATCH-ed payload must be checked against the stored intent; candidate selection must resolve to an owned task. Interpretation and preview never mutate task/schedule state. Confirming a plan command returns a proposal, never an applied plan.

## Idempotency and errors

The primary replay key is `(owner_id,idempotency_key)`. Compute `payload_hash` from a canonical representation including the operation and semantic payload. Store the successful result in the **same transaction** as the domain write. Retain the record at least 24 hours. Same key/hash returns the recorded result; different hash returns 409 `IDEMPOTENCY_KEY_REUSED`. A successful replay must be returned before rechecking the now-changed task versions/expired preview, otherwise a network retry would incorrectly fail. A failed/uncommitted operation must not be advertised as a successful replay. C's shared conventions should define canonical serialization and error-to-HTTP mapping during integration.

401 = `UNAUTHENTICATED`; 404 = `NOT_FOUND` for absent/inaccessible resources; 409 = version/time/stale/expiry/idempotency conflict; 422 = schema/domain validation or missing AI consent; 429 = service rate limit/funded quota; 503 = provider unavailable. All use `{error:{code,message,fieldErrors?,requestId,reset_at?}}`. `reset_at` is only included if known. Normalize Fastify validation errors to this shape. The reusable error schema and OpenAPI responses constrain HTTP/code associations.

## Jobs, consent and deletion

Async classify/transcription/planning may return 202 with an owned job reference; the normal schema-valid synchronous response is also documented. Queued/running/cancelled jobs expose no success result. Failed jobs expose a structured error; succeeded jobs expose a matching result kind. Attempt count is bounded. Cancellation is a best-effort owned state transition; it cannot undo already processed provider work. Funding, consent, source/context versions and erasure must be rechecked at job execution by DC-045/065.

Multipart audio is a real file field. The textual example is explicitly a synthetic multipart placeholder. The API must bound actual bytes and decoded duration (30-second capture), allow only compatible formats and avoid raw-audio persistence/logging. Size/codec configuration is taken from the reviewed provider/capture adapter, not invented by this task. Schema string validation does **not** validate binary duration/codec or prove microphone support.

Consent grants/revokes are versioned; denying consent preserves the manual product. No account, entitlement, model ID or token is fabricated by this package. Authenticated account deletion requires reauthentication and idempotency. Public requests return the same generic acknowledgment regardless of whether an account exists. Verification uses an expiring, single-use, purpose-bound token delivered through the verified channel; receipt polling requires a separate receipt-scoped bearer capability. Tokens are stored hashed. Exact token expiry, delivery provider and retention/erasure policy are DC-040 integration decisions; no public API is exposed until those controls exist. This schema is not a replacement for identity/privacy implementation.

## Database and adapter boundaries

The migration targets a **new empty database** and PostgreSQL 15+ with `btree_gist`. It was locally executed on PostgreSQL 18.6. Do not apply it blindly to an existing C baseline with existing tables/migrations; reconcile migration numbering, table naming, existing-data Inbox backfill and extension provisioning first.

Composite foreign keys protect owned task/list/goal/block references. These are integrity checks, not an authentication layer. An application role can still read other owners if its queries are wrong; token validation, owner-scoped SQL and cross-account HTTP rejection belong to DC-003 and domain handlers. No RLS or live Supabase integration is claimed. The SQL fixture identities are synthetic UUIDs, not registered Supabase accounts.

JSONB snapshots/payloads must be validated with the shared schemas before writes; PostgreSQL type checks do not fully validate nested JSON. DC-011 must implement and bound classification change history; its retention setting and write/prune behavior are not implemented by a contract table. DC-015 must protect schedule/availability mutation invariants and bump `schedule_version` under the same owner transaction lock; the migration alone does not ensure containment, gap policy or late acknowledgments.

Fastify's default validator setup must be reconciled with JSON Schema 2020-12 using a compatible Ajv 2020 compiler (or a reviewed conversion to the baseline's dialect). Also configure response validation/serialization consistently; do not assume draft-07 defaults understand `dependentRequired`. The local tests compile and validate these schemas with Ajv 2020; they do not prove C's eventual Fastify adapters are configured correctly. The custom compiler/serializer boundary is documented in [Fastify's validation reference](https://fastify.dev/docs/latest/Reference/Validation-and-Serialization/).

The contract tests run under the specified Vitest stack. The local task-specific [configuration](../../vitest.contracts.config.mjs) limits discovery to this task using the upstream Vitest 5.1.0 installation and shared lockfile. Vitest's supported top-level alias/configuration arrangement is described in the [official configuration reference](https://main.vitest.dev/config/).

## DC-001 integration — 8 November 2026

Base: Erny branch commit `d62968c`. The root workspace/lockfile and Vitest 5.1.0 are adopted; no replacement API, web or migration runner is added; the upstream CI gains three DC-002 checks. Additional contract validation dependencies are pinned in the shared lockfile. The JavaScript contract workspace's typecheck command checks source syntax; runtime schema correctness is covered by the 48 contract tests, not a claim of static TypeScript coverage.

The DC-001 runner accepts three-digit migration prefixes. DC-002 is therefore `002_dc002_contract_baseline.sql`, following `001_dc001_baseline.sql`. DC-001 currently creates only `app_metadata`, so table names do not overlap. Both migrations were verified together against d62968c; synchronize any later upstream migration before merge.

`npm run test:contracts:db` reads a loopback-only DATABASE_URL, creates its own random scratch database, invokes the unchanged DC-001 runner twice (initial migration and replay), loads the synthetic fixtures, checks constraints/concurrent writes, and removes only that scratch database. It does not migrate the application's configured database. The role must have CREATEDB and extension permissions. No preparation credential file is needed.

The adapted database harness passed all 39 checks on PostgreSQL 18.6 using the actual DC-001 runner, including migration replay, owner isolation, quadrant constraints and concurrent conflicts. Fresh-checkout results are recorded in docs/evidence/dc002/verification.json. Independent reviewer A acceptance remains pending; no earlier standalone result is substituted for these integration checks. START-HERE and other unavailable source references have not been invented.

## DC-039 addition: idempotent task creation (17 December 2026, proposed by A, for review by B and C)

`POST /tasks` accepts an optional `idempotency_key` (`TaskCreateRequest` = `TaskCreate` plus the key). It follows the rules above: the same key and fields return the recorded task, the same key with other fields returns 409 `IDEMPOTENCY_KEY_REUSED`, and the record is stored in the same transaction as the task. Requests without a key behave as before. `TaskCreate` itself is unchanged because command payloads use it and have their own key. No migration is needed: `execution_records` already exists.

The record holds a copy of the new task. Deleting the task empties that copy, so its title and notes do not stay behind; only the used key and its hash remain. Sending that key again returns 409 `IDEMPOTENCY_KEY_REUSED`, not the deleted task. The DC-046 job `jobs:retention` removes records after `retain_until` (at least 24 hours).

Input objects reject unknown fields, so an API without this change answers 422 to a client that sends the key. Deploy the API before the web and native clients.
