# DC-009: Classification / evidence adapter

Turns a task's text plus the user's context into **DC-002 `Evidence`**, with every value traceable to the exact words of the task. The adapter never invents goals or deadlines, and it **does not assign quadrants**. The deterministic policy in **DC-010** derives important, urgent and the quadrant from this evidence.

```
classifyEvidence({ task, context, now }, { provider, config }) → AdapterResult
```

## Output

| Result field | What it is |
|---|---|
| `evidence` | Exactly `contracts.schema.json#/$defs/Evidence`. Validated against the shared schema in `contract.test.ts`. |
| `trace` | The verified text spans (field + offsets) behind every evidence value |
| `questions` | Clarifying questions; their text is also in `evidence.ambiguities` |
| `rejected` | Every model claim that failed verification, and why |
| `meta` | Prompt/schema version, task and context version, model, idempotency key |

`status` is `ok` or `needs_clarification` on success, or a failure (`refused`, `timeout`, `incomplete`, `malformed_output`, `provider_error`, `invalid_input`). Failures carry `error.contractCode`, which maps onto the DC-002 `ErrorEnvelope` (`PROVIDER_UNAVAILABLE` / `VALIDATION_ERROR`).

## How each Evidence field is produced

| Evidence field | Rule (all checks are code, not the model) |
|---|---|
| `goal_matches` | `goal_id` must be one of the user's **active, owned** goals. The quote must be found in the task. The quote must share a meaningful word with the goal title/description (generic task words like "run", "send" or "plan" don't count). At most 5. |
| `critical_obligation`, `explicit_low_impact`, `time_sensitive_consequence` | `true` only with at least one verified quote. An unsupported "yes" becomes `null`. `evidence` lists the quotes and their field. |
| `deadline_candidate` | The model only points at a phrase. Code resolves it in the user's timezone. It counts as the task's deadline only with a deadline cue ("by", "due", "no later than", "deadline") **and** when its clause isn't about another event ("the office closes Friday"). Without a time, the deadline is 23:59:59 local, converted to UTC. If there are two different deadlines, the adapter asks. |
| `duration_candidate_minutes` | Parsed from the quoted phrase. Must be 15–480. Ranges, vague phrases or conflicting values produce a question. |
| `ambiguities` | Text of every clarifying question |

Citable text: `title`, `notes` and `consequence` (DC-002 `Task.consequence`).

## Integration

```ts
import { classifyEvidence, contextFromProfile, taskFromContract } from "./modules/classification/index.js";

const result = await classifyEvidence(
  { task: taskFromContract(task), context: contextFromProfile(profile), now: new Date() },
  { provider, config },
);
// result.evidence → DC-002 Evidence, handed to DC-010
```

The adapter has no database access and performs no writes. Entitlement is checked upstream (DC-008). The caller persists results and drops one if `meta.taskVersion` is stale.

## Decisions to confirm (shared)
1. **Deadline without a time = end of local day (23:59:59) in UTC.** The contract needs an instant, and the text often gives only a day.
2. **Flag definitions** for `critical_obligation`, `explicit_low_impact` and `time_sensitive_consequence` are in `prompt.ts`. Align them with Section 4 if it words them differently.
3. **Goal support is lexical and conservative.** A synonym the text doesn't use ("jog" for "marathon") is rejected, not guessed.
4. **Responsibilities** are context for the model but not citable as goal matches. The contract has no responsibility match field.
5. **`dateOrder`.** Without a preference, dates like 03/04 always produce a question.
6. **Skipped context** = no active goals and no responsibilities.

## Limitations
- Date and duration phrases are English only. Anything else becomes a question.
- The deadline relationship uses clause and keyword rules, so unusual phrasing may produce an extra question. It never produces a wrong deadline silently.
- Model questions are passed on as plain, capped text.
- No retries in the adapter. The job runner uses `error.retryable`.
