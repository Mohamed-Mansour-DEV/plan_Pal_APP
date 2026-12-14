# SCRUM-23 / DC-017 — Atomic plan application

Group B implementation by one Codex session. Group A reviews. Dependency DC-016 at `090a842ecadc574673d6973ba0df7500533fa8ce`. The tested revision, paths and command results are in [verification.json](verification.json).

## Behavior

POST /api/v1/plans/{id}/apply uses DC-002 PlanApply and returns 200 AppliedPlan with the saved blocks and schedule version. The route transaction takes the profile lock, checks owner/key replay first, then checks the owned proposal, expected version and expiry, then membership, profile/context/schedule versions, the complete open task set and versions, and every recorded availability ID/version. New windows are covered by the schedule version. It locks open tasks and eligible classifications in DC-016 order.

The service processes selected placements in proposal order. Each write follows a priority and start-time check, DC-015 duration, availability, overlap and deadline checks, and a gap check within the containing window. Later checks see earlier writes. Only unlocked auto rows can be updated. Replacements keep their IDs and advance their block version. Any failure rolls back the whole transaction. Nonempty selections advance schedule_version once.

The SHA-256 input is a JSON array of operation, lowercase proposal UUID, expected version and sorted lowercase placement UUIDs. The existing execution_records primary key scopes retries to an owner. The result is stored with the writes and replayed even after expiry. Migration 002 supplies the 24-hour retention floor. No cleanup job was added. Apply migrations 001, 002 and 003 in order. No migration, contract, dependency, UI or provider change.

## PostgreSQL evidence

Numbers follow [the verbose run](logs/test-apply-db.log).

| Test | Proof |
| --- | --- |
| 1 | Persisted block IDs, identical and reordered retries, replay at expiry, one schedule increment and one record. |
| 2 | Reusing a key with different selection, version or proposal returns 409 IDEMPOTENCY_KEY_REUSED and preserves state. |
| 3 | Foreign proposal, unknown placement, injected owner and incorrect expected version fail. Selecting only the second placement saves one block. |
| 4 | Injected clock at the exact expiry returns 409 EXPIRED_PROPOSAL without writes. |
| 5–10 | Window version, window removal, deselected task version, profile, context and schedule changes each reject the batch. Direct SQL isolates each dependency. |
| 11 | The second deadline fails after the first insert. Nothing survives and the same key can succeed after correction. |
| 12 | A classification-only quadrant change rejects the batch. Restoring the quadrant allows a stale fully locked priority. |
| 13 | Manual and locked rows are protected. Only the selected unlocked automatic replacement moves. |
| 14–16 | Two sessions queue on the owner lock for each race. Identical retries share a result, distinct keys have one winner, and manual versus automatic yields one manual block or both automatic blocks. |
| 17 | A larger gap rejects the second placement and rolls back the first. |
| 18 | Empty selection replays without a schedule bump. |
| 19 | A start earlier than the proposal's generation time fails even before expiry. |
| 20 | With the real clock, a plan-now preview whose first start equals its generation time applies. |
| 21 | An expired proposal with a stale dependency returns EXPIRED_PROPOSAL. |

## Decisions for shared review

- DC-002 has no classification version or stored quadrant toggles. Apply uses DC-016 eligibility and requires the selected task's current quadrant to match the deterministic prefix of its saved explanation. Both locks still override stale/context flags. Same-quadrant policy changes are invisible. Confirm with Group A and DC-011. If explanation formatting changes, provide structured priority metadata or update the check together.
- Confirm treating selection as a set and an empty selection as a successful recorded no-op. DC-002 permits an empty array. A changed open task set invalidates the preview even when the changed task is unselected.
- Starts are checked against the proposal's `created_at`, not the apply clock. DC-016 places the first block at generation time, so a clock check would reject every plan-now preview. The 10-minute TTL bounds how far a saved start can lag behind the clock. DC-016 window boundaries reset gaps.
- A classification change on an unselected task is not detected, because automated reclassification does not bump the task version. Detecting it needs a classification version from DC-011/DC-016.
- Writers must follow the owner-lock and version protocol. The suite uses disposable local PostgreSQL databases and simulated verified identities. Large-batch throughput and live provider behavior were outside scope.
