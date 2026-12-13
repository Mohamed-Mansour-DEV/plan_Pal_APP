# SCRUM-20 · DC-014 availability and time normalization

Group B implemented this ticket for review by Group A. It is published as PR #18 (https://github.com/Project-SENG/plan_Pal_APP/pull/18). Branch `arda-dc-014` starts at origin/main `6fa0194a55292f045c0c48fe4408256da60564cf`. The evidence in this folder was recorded at commit `ef77049` (see verification.json); log paths are shown as `<repo>`.

## Inputs and scope

- Blueprint sections 3–8 and DC-014. The DC-002 API, endpoint inventory, decisions and shared validator at this base agree on UTC-only inputs. The contracts package last changed at `13b0e5a`. DC-007 profile persistence came from `0d77f40`, DC-008 tasks from `8f9703e` and the DC-011 lifecycle from `a1ec25f`.
- The API registers GET and POST /api/v1/availability and DELETE /api/v1/availability/{id}. The shared route helper passes the profile timezone into DC-002 range validation and preserves already formatted UTC fractions. Both classification paths read one statement snapshot of the profile version and ordered windows.
- Migration order remains 001, 002, 003. No new migration, contract, lockfile, visual or provider changes. PostgreSQL's existing owner exclusion constraint enforces half-open intervals. Mutations lock the profile and increment schedule_version only on success.
- See verification.json for the changed paths, runtime, commands, actual results and matching logs. No UI was changed or captured.

## Acceptance demonstration

Run the commands in verification.json from the repo root. DB suites require a loopback DATABASE_URL with scratch database creation rights. The availability suite migrates its disposable database with the real runner, injects authenticated HTTP requests and drops the database on teardown.

| Requirement | Evidence |
| --- | --- |
| UTC and week bounds | tests/domain/time.test.ts checks Istanbul year rollover, microseconds, local Monday, 167/169-hour Berlin weeks and a skipped Monday midnight (Tehran, 22 March 2021). A scan of every IANA zone for each week of 2015-2030 produced no failures. |
| DST clarification | The same suite rejects missing times and requires earlier/later for repeated times in Berlin, New York and Lord Howe. |
| Half-open ownership and versions | The first availability DB test creates adjacent windows out of order, reads intersecting windows, permits a different owner at the same time, rejects foreign deletion with 404 and stale deletion with 409. |
| Overlap and validation | The first three DB tests cover sequential and concurrent overlap, one 201 and one 409, authentication, invalid UTC and reversed intervals. |
| Timezone changes | The fourth DB test changes Istanbul to Berlin, reads the unchanged deadline and window, and checks both DST directions for the 31-local-day limit. |
| Saved blocks | A window cannot be deleted while any saved block intersects it (TIME_CONFLICT). This is stricter than containment: a block spanning two adjacent windows blocks deletion of either. The fifth DB test rejects removal of an intersected window, permits removing an untouched adjacent window and compares the complete surviving block row. CI runs this suite (`npm run test:availability:db`). |
| DC-010 integration | The last DB test runs classifyTask through the default availability port. A 90-minute goal task five days out starts in Q2 with 120 minutes free. Reserving 60 minutes changes it to Q1 with urgency.capacity_warning. An intervening window creation invalidates the pending save. A fresh read restores Q2. |

## Limitations and downstream work

- ISO Monday midnight is the chosen week boundary. The blueprint does not specify a first weekday. Local helpers reject gaps and require explicit fold choices before submission. Existing routes accept only UTC instants, so callers must resolve local form inputs before sending them. No local-time fields were added.
- Week bounds never fail: a repeated Monday midnight uses its first occurrence, and a skipped one starts at the first instant after the gap. Only user-entered local times are strict.
- The strict local-time helper (apps/api/src/modules/domain/time.ts) is not yet called by any route. The classification date resolver (apps/api/src/modules/classification/dates.ts) still resolves gaps and repeated hours itself; this ticket does not change classification behaviour. DC-015 and the UI should use the strict helper for local form input.
- Shared response formatting (normalizeDates in apps/api/src/modules/domain/http.ts) now passes through strings that already end in Z. Classification timestamps built with utc() are returned as ...SSZ instead of ...SS.000Z, and availability returns microsecond fractions. Both match the DC-002 UTCInstant pattern and all contract tests pass, but timestamp precision differs between endpoints.
- Schedule endpoints belong to DC-015. Tests seed saved blocks directly in PostgreSQL. Future block writers must take the same owner lock, check containment and advance schedule_version in the transaction. Direct SQL outside that protocol can bypass application checks.
- Identity and the extraction provider are simulated in the integration suite. No live provider requests were made. Three gated live tests remain skipped. No additional upstream DC-014 suite was supplied.
- The locked npm install reported nine moderate vulnerabilities and one critical vulnerability, plus an esbuild install-script warning. Dependency remediation requires separate review.
