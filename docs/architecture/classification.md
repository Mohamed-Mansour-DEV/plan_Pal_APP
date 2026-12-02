# DC-009: Classification / evidence adapter

Takes the task text and the user's context and returns **schema-valid, traceable evidence**: importance and urgency signals, goal matches and date candidates. Every item points to an exact span of the task text. Nothing is accepted just because the model said it.

```
classifyEvidence({ task, context, now }, { provider, config }) → AdapterResult
```

## Where this goes in the repo

| This package | Your monorepo (suggested) |
|---|---|
| `apps/api/src/modules/classification/*` | server-only module |
| `tests/integration/classification/*`, `tests/evaluation/classification/live.test.ts` | fixture tests / live run |
| `types.ts` input types | replace with imports from `packages/contracts` (DC-002) where equivalents exist |
| `FailureResult.error` | map onto the DC-002 **error envelope** at the API boundary |
| `test/fixtures.ts` | swap for the DC-002 two-account fixtures |

Dependencies: `openai` (Responses API) and `ajv` (validates locally against the same JSON Schema the provider gets). Dev: `vitest`, `typescript`.

```bash
npm install
npm run typecheck
npm test            # 96 tests, no network
npm run test:live   # optional: needs OPENAI_API_KEY and CLASSIFIER_MODEL
```

## How the caller wires it in (not part of DC-009)

```ts
// Inside the job that DC-008 creates ONLY for an entitled, funded paid operation:
const task = await tasks.getOwned(ownerId, taskId);          // DC-008
const context = await profile.getClassifierContext(ownerId); // DC-007
const result = await classify({ task, context, now: new Date() });
// Persisting `result` (and checking result.meta.taskVersion against the current
// task version to drop stale results) is the caller's job.
```

The adapter never loads or writes data, and it never checks entitlement. Free/manual tasks get `manual_required` from DC-008 and never reach this code.

## Design

| Concern | How it's handled | File |
|---|---|---|
| Server-only | Has a browser guard, reads the key only from server env, and has no default model | `adapter.ts`, `index.ts` |
| Constrained schema | A strict `json_schema` is sent to the provider **and** checked again locally with Ajv | `schema.ts` |
| Prompt version | `PROMPT_VERSION` and `SCHEMA_VERSION` go into every result's `meta` and into the idempotency key | `versions.ts` |
| Quoted spans | The quote must be found in the title or notes (only whitespace and typographic punctuation are normalised; matching is case-sensitive). Returns `field/start/end` | `quotes.ts` |
| Owned goal IDs | `goal_id` must be in the context's goals **and** owned by the task's owner. Foreign goals never reach the prompt | `verify.ts`, `prompt.ts` |
| No made-up deadlines | The model only points at a phrase; `dates.ts` resolves it in the user's timezone. Zero or several readings → **question** | `dates.ts` |
| Quadrant invariant | The quadrant is derived in code from the two signals. The model never outputs it. A `yes` with no verified quote becomes `unknown` | `verify.ts` |
| Prompt injection | No `tools` in the request, delimiter spoofing neutralised, strict schema, every claim checked, and no DB imports (enforced by a test) | `prompt.ts`, `provider.ts`, tests |
| Failures | `refused`, `timeout`, `incomplete`, `malformed_output`, `provider_error`, `invalid_input`, each with `retryable`. Never throws | `provider.ts`, `adapter.ts` |
| Traceability | `meta`: prompt/schema version, task version, context version, model, response ID, idempotency key. `rejected[]` lists every dropped claim and why | `adapter.ts` |

## Shared decisions to record (assumptions made here)

These came up while implementing. Per the scope boundary, confirm them with B instead of treating them as settled:

1. **Classification = important/urgent booleans → quadrant.** This is inferred from DC-002's "quadrant/boolean invariant". If Section 8 says otherwise, adjust `Signal`/`Quadrant` and the schema.
2. **Quadrant names** (`Q1_important_urgent`, …) are placeholders. Map them to the DC-002 enum.
3. **Only goals count as citable evidence.** Responsibilities go to the model as context but can't be matched.
4. **`dateOrder` preference.** DC-007 doesn't list one. Without it, `03/04`-style dates always become questions. Option: add it to planning preferences.
5. **Date rules:** a date with no year → nearest occurrence (ask if that's in the past); `next <weekday>` → always ask; a bare weekday that is today → ask; a time-only phrase that has already passed today → ask.
6. **Model questions** are passed on as plain, capped text (at most 2, 200 chars).
7. **Retries** are left to the job runner (`maxRetries: 0`, `retryable` flag on each failure).
8. **Data minimisation:** only the title, notes, owned goal titles and responsibilities are sent. No list names, owner IDs or other preferences.
