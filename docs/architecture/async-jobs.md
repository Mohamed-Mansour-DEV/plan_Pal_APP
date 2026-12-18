# Asynchronous AI processing (DC-045)

## Flow

1. Creating a task, or changing its title, notes or consequence, inserts a `jobs`
   row **in the same transaction** (the outbox). `POST /api/v1/tasks/{id}/classify`
   does the same on request and answers `202 {job_id, status_url}`.
2. `npm run jobs:classification:worker` claims a job, calls the AI provider with no
   transaction open, and saves the result only if it still holds the job.
3. The client reads the task (web: 2, 4, 8, 16, then every 30 seconds while
   pending) or `GET /api/v1/jobs/{id}`. `DELETE /api/v1/jobs/{id}` cancels.

States: `queued`, `running`, `succeeded`, `failed`, `cancelled`.

## Rules

| Concern | Rule |
| --- | --- |
| Deduplication | One active job per owner and task (unique index). The same versions return the existing job; newer text replaces it. |
| Bounds | 50 active jobs per owner, 10,000 queued in total, 5 attempts. Saving a task never fails because of the queue. |
| Retries | Only retryable provider errors: about 30 s, 2 min, 8 min, 15 min, with jitter. |
| Crash | A running job has a lease (provider timeout + 40 s). When it expires the job is queued again. Only the current lease token can write. |
| Dead letter | `failed` rows keep their error for 30 days and are never retried automatically. |
| Stale context | A result is dropped if the task, goals, locks or (when used) availability changed. The job runs again with new versions. An existing priority is never replaced by a failure. |
| Fairness | One running job per owner; the owner served longest ago goes next. The global PostgreSQL advisory claim lock serializes claims and is suitable for this scale, not a large distributed worker pool. |
| Admission | Feature on, owner funded, AI consent, no account deletion in progress. Checked when queued, before the provider call, and again when saving. |

## Decisions that differ from the plan

- **PostgreSQL is the queue**, not the SQS queue provisioned by DC-044. The job and
  the change that causes it commit together, and no second delivery system has to
  be kept consistent. SQS stays unused until there is a reason to move.
- **Only classification is queued.** Voice transcription stays a direct request
  because the audio is deliberately never stored; planning is deterministic and
  calls no provider.
- **No per-minute provider budget here.** Quotas and billing are DC-056/058; until
  then only `CLASSIFICATION_ALLOWED_OWNERS` can create work.
- **Stale context at the last attempt is cancelled.** A stale answer is never
  saved. If the last attempt also finds stale context, the job ends in
  `cancelled` rather than `failed`; earlier stale attempts requeue immediately.

## Integration still needed

- Deployment: run the worker as its own process. It is not added to
  `compose.staging.yaml`, because classification is off there.
