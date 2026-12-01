# DC-008 handoff

Arda Fuat Gürel (B). Reviewer A. Jira SCRUM-14. This branch starts at DC-007 commit 0d77f40 (PR #9), which includes the shared shell, contracts and managed identity. It uses migrations 001 and 002 in order.

Verified accounts can create, search, filter, read, edit, complete, reopen and delete their own tasks. Inbox is the default. Private lists can be created, renamed, reordered and archived. Deleting a nonempty list requires an owned destination and reassigns its tasks in the same transaction. Stale writes return 409. Missing or foreign resources return 404.

Local checks passed: npm run lint, npm run typecheck, and 6 DC-008 plus 10 DC-007 PostgreSQL tests. The database suites ran via Node with the existing ignored local environment file and isolated fresh databases. DC-008 tests exercise real API handlers with test identities, including concurrent edits, stable pagination, private lists, rollback on a stale or archived destination, and deletion of existing schedule and classification rows. For reproduction with a loopback DATABASE_URL, run npm run test:tasks:db.

Task creation uses manual_required when the application cannot verify paid entitlement and reserve funded quota. No provider job is created in that case. Paid classification depends on the entitlement and quota integrations (DC-056 and DC-065). The task and list UI and full schedule integration are tracked in downstream tickets including DC-012 and DC-015.

PR #10 review follow-up: the shared request validator rejects version-only task/list PATCH bodies, task requests with null list_id, and page sizes outside 1–50 before starting a database transaction. Added PostgreSQL route regressions for these cases and for foreign goal references on create and patch. All 8 task database checks and 68 identity checks passed locally after integrating DC-007 commit 6873433. The identity suite checks the encoded paths against the registered task endpoint.
