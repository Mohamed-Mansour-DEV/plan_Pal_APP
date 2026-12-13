# Classification lifecycle (DC-011)

DC-011 lets the user resolve uncertainty (clarify) or override the classification (priority locks). Later refreshes respect that decision. It builds on the DC-010 policy (`docs/architecture/classification-policy.md`) and the DC-002 contracts. Product rules, stack, visual tokens and thresholds are unchanged.

## Endpoints (DC-002 operations, unchanged contracts)

| Operation | Route | Request | Response |
|---|---|---|---|
| `patchPriority` | `PATCH /api/v1/tasks/{id}/priority` | `PriorityPatch` | `200 Classification` |
| `clarifyTask` | `POST /api/v1/tasks/{id}/clarify` | `ClarifyRequest` | `200 ClarifyResult {task, classification}` |

Both use the team `route()` helper: contract validation of request and response, the verified owner, one transaction. Errors: `404` for another owner's task, `409 VERSION_CONFLICT` for a stale `expected_version`, `422 VALIDATION_ERROR` with a specific message. `expected_version` is the **task** version; both endpoints increment it.

## Priority: independent dimension locks

| Request | Effect on that dimension |
|---|---|
| `important: v` (or `urgent: v`) | sets the value **and locks it** |
| `quadrant: Qn` | sets and locks **both** dimensions (`source = manual`) |
| `important_lock: true` (no value) | locks the current value (`422` if there is none yet) |
| `important_lock: false` (no value) | **return to automatic**: the lock is removed and the policy decides again |
| a value with `<dimension>_lock: false` | `422`: contradictory |
| no real change | `422` (DC-002: a PATCH needs a real change) |

Each dimension is locked or unlocked on its own. An automatic refresh, a clarification, a task edit or a context change re-evaluates only the **unlocked** dimension. A lock is never overwritten.

## Clarification answers

Only questions **currently open** for the task can be answered (stored per task when the policy runs). Answers use a fixed grammar, interpreted by code; no provider is ever called (`interpretAnswer`, `packages/domain/classification/clarification.ts`).

| Question id | Accepted answers | Effect |
|---|---|---|
| `importance.goal_or_responsibility` | an active goal's id or exact title; `none` | sets `task.goal_id` |
| `importance.consequence`, `importance.conflict` | `important` / `not important` | stated importance |
| `urgency.deadline` | a date; `none` | sets `task.due_at`; `none` = no deadline and nothing time-sensitive |
| `urgency.deadline_conflict` | a date | sets `task.due_at`; the date in the text is no longer used |
| `evidence.(ambiguous_date\|unclear_deadline\|conflicting_deadlines).N` | a date; `none` / `not a deadline` | a date replaces the text's deadline; `none` dismisses it |
| `urgency.consequence_timing`, `evidence.consequence_date.N` | a date; `none` | the consequence's time; `none` = not time-sensitive |
| `urgency.duration`, `evidence.unclear_duration.N` | 15–480 minutes (`90`, `90 min`, `1.5 hours`) | sets `task.duration_minutes` |
| `urgency.conflict`, `urgency.consequence_conflict` | `urgent` / `not urgent` | stated urgency |
| `urgency.availability` | — | `422`: add availability in the planner |

Dates: `YYYY-MM-DD` means the end of that local day (23:59:59, the same rule as DC-009). `YYYY-MM-DDTHH:MM` is a local time. A UTC instant ends in `Z`. Impossible dates are rejected. The user's time zone and DST are respected.

## Refresh and context invalidation

| Trigger | What happens |
|---|---|
| `PATCH /tasks/{id}` changes `due_at`, `duration_minutes`, `goal_id` or `status` | re-evaluated **in the same transaction** (history cause `task_edit`) |
| `PATCH /tasks/{id}` changes `title`, `notes` or `consequence` | the stored evidence is **outdated**: the classification is `stale`, its open questions are cleared, and nothing is re-evaluated until DC-010 extracts again. Text-based answers are reset then. See *Outdated evidence* below. |
| `PATCH /me` (goals, timezone, …) | the team code marks classifications stale or advances `context_version`; they are refreshed on access or by the job |
| `GET /tasks/{id}`, `GET /tasks` | **page access**: due classifications are refreshed first (list: at most 100 per request) |
| `npm run jobs:classification:refresh` | **daily maintenance**: every due classification, one short transaction each |
| time passes | `refresh_due_at` = the earliest of: a deadline/consequence time entering the 48h window; a bound inside the window passing; +24h when the capacity rule was used (`nextRefreshAt`) |

"Due" means: an open task, a policy-managed classification (`classified` or `needs_clarification` with a `policy_version`), current evidence, and `stale`, or `context_version` behind the profile, or `refresh_due_at <= now`.

The deterministic policy re-runs over the **stored** evidence plus the stored answers, with availability read in the same transaction. It never calls a provider, so a refresh costs nothing and behaves the same on every plan.

An automatic change is made visible. The explanation starts with `Updated automatically: Q2 Schedule → Q1 Do first.`, reason code `lifecycle.updated_automatically` is added, and a history record is written. When the outcome doesn't change, `classified_at` is kept and no history is written.

## Outdated evidence (review PR #16)

After a title, notes or consequence edit, the stored evidence describes the **old** text. A result built from it must never look current:

| Action while the evidence is outdated | Result |
|---|---|
| `PATCH /priority` | The lock applies at once (value, quadrant and history). The policy is **not** run on the old evidence. The classification stays `stale = true` with reason code `lifecycle.awaiting_reclassification`, unless **both** dimensions are locked: then nothing depends on the evidence, so it is current (`stale = false`, `source = manual`). Unlocking one again makes it stale again. |
| `POST /clarify` | `409 VERSION_CONFLICT`: "The task's text changed, so its questions are out of date…". Nothing changes. |
| page access, daily job, structured edits | skipped: nothing is re-evaluated from old evidence |
| DC-010 classifies the new text | the result is current again (`stale = false`), locks are respected, and the outdated flag and text-based answers are reset |

Hand-prioritised tasks are not affected: their result never came from extracted evidence.

## Hand-prioritised tasks

A task with no provider extraction (Free plan, or `manual_required`) stays manual. Setting both dimensions gives `classified` with `source = manual`, and setting one keeps `manual_required` with that value. Returning a dimension to automatic clears its value. No automatic classification is invented and no job is enqueued.

## History (bounded)

`classification_history.snapshot = {cause, previous, current}`, where previous and current hold the dimensions, quadrant, state, source, locks and reason codes. Causes are `ai_classification`, `user_priority`, `clarification`, `task_edit`, `access_refresh` and `scheduled_refresh`. Only a change of outcome or locks is recorded. The newest **20** records per task are kept (`HISTORY_LIMIT`); older ones are deleted in the same transaction.

## Calendar

A quadrant change **never moves a block** (Blueprint 4.5). The lifecycle code doesn't write `schedule_blocks`. The test "a saved block keeps its times and version…" checks start, end, version, source and lock through every path.

## Concurrency

- Lock order on every path: `user_profiles` (`lockProfile`) → `tasks` → `classifications` → `classification_inputs`. This is the same order as task editing, profile editing and DC-010.
- User writes check `expected_version` against the task version, so of two concurrent changes exactly one wins and the other gets `409`.
- Both endpoints increment the task version, so a DC-010 provider result that started before the user's decision is discarded as `stale`. It never overwrites a lock.
- The job and access refresh never increment the task version, so a refresh never makes the user's next save fail. They lock in the same order, so they serialize with user writes.

## Policy version

`policy_version` is now `dc011-policy-2`. For every input DC-010 could already receive, the result is identical; the new version records that the policy also accepts the user's stated answers. Stored `dc010-policy-1` results stay valid and are re-labelled when they are next refreshed.

## Storage (migration `003_dc011_classification_lifecycle.sql`)

`classification_inputs` holds one row per task, with the same owner and FK cascade as `classifications`. DC-002 `Classification` has `additionalProperties: false`, so this state can't be added as columns there. The row holds:

- the policy inputs DC-010 derived from the text: consequence times and the timing and duration questions;
- the open questions;
- the user's answers: no deadline, no time-sensitive consequence, stated importance and urgency, consequence time, and which text-derived dates the user replaced;
- `evidence_outdated` and `refresh_due_at`.

There are two partial indexes, for due refreshes and for stale rows.

## Shared decisions to record

1. **Task version as `expected_version`** for `clarifyTask` and `patchPriority`. Both increment it.
2. **Clarify is provider-free.** DC-002 marks `clarifyTask` `paid: true`. DC-011 never calls a provider for it, so it costs nothing on any plan. In practice only provider-classified tasks have open questions; a Free-plan task is hand-prioritised and gets `422 This task has no open questions`. Whether to also gate the route by plan is a product decision.
3. **Stated importance/urgency is evidence, not a lock.** It decides the dimension as the user said, but "return to automatic" only removes locks. Answers about dates found in the old text (which date is the deadline, when the consequence happens) are reset by the new extraction after a text edit; answers about the task itself (goal, importance, urgency, no deadline) stay.
4. **"none" to the deadline question** means no deadline and nothing time-sensitive (rule 5), so the same question isn't asked again.
5. **Access refresh on `GET /tasks`** is bounded to 100 classifications per request. The daily job covers the rest.
6. **Job scheduling** (cron or platform scheduler) is a deployment task (DC-030/DC-044). DC-011 provides the idempotent command.
7. **Clarify after a text edit** returns `409 VERSION_CONFLICT` (the questions are out of date), and a priority change keeps the classification stale unless both dimensions are locked (review PR #16).

## Limitations

- A text edit leaves the classification stale until DC-010 runs again; DC-011 doesn't re-extract. Which trigger runs DC-010 after an edit (queue/worker) is outside this ticket.
- Free-text answers aren't interpreted. The client offers the documented choices.
- DC-014 and DC-015 aren't merged. Availability and saved blocks are read through the DC-010 ports, so the DC-010 closure gate still applies.
- Explanations are English only.
