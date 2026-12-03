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
| `goal_matches` | `goal_id` must be one of the user's **active, owned** goals. The quote must be found in the task. It must share **at least two** meaningful words with the goal title/description (one if the goal has only one); generic task words like "run", "send" or "plan" don't count. Nothing in the quote's clause may work against the goal ("cancel", "quit", "stop", "withdraw", "no longer"…). At most 5. |
| `critical_obligation`, `explicit_low_impact`, `time_sensitive_consequence` | `true` or `false` only when a verified quote's clause contains **un-negated** wording that shows it (word lists in `flags.ts`) and no un-negated wording for the opposite. "Picking wallpaper is not required" can never support `critical_obligation = true`, and "no late fee" can't support `time_sensitive_consequence = true`. Otherwise the flag is `null`, never a guessed `true`/`false`. `evidence` lists the supporting quotes and their field. |
| `deadline_candidate` | The model only points at a phrase. Code resolves it in the user's timezone. It counts as the task's deadline only with a deadline cue ("by", "due", "no later than", "deadline") **and** when its clause isn't about another event ("the office closes Friday") or another person's action ("the vendor must pay by Friday"), and when the action isn't negated ("Do not send the build by Friday"; reminders like "don't forget to" still count). Those dates are kept as context, and the adapter asks only if the task has no clear deadline of its own. Without a time, the deadline is 23:59:59 local, converted to UTC. If there are two different deadlines, the adapter asks. |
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
3. **Goal support is lexical and conservative.** It needs 2 shared words, and a synonym the text doesn't use ("jog" for "marathon") is rejected, not guessed. Some real links are therefore missed (e.g. "Spanish lesson" for "Learn Spanish"); adding a goal description adds words to match on.
7. **Flag evidence word lists** (`flags.ts`) decide which quotes can support each flag. They're intentionally strict, and new wording needs adding there.
4. **Responsibilities** are context for the model but not citable as goal matches. The contract has no responsibility match field.
5. **`dateOrder`.** Without a preference, dates like 03/04 always produce a question.
6. **Skipped context** = no active goals and no responsibilities.

## Limitations
- Date and duration phrases are English only. Anything else becomes a question.
- The deadline relationship uses clause and keyword rules, so unusual phrasing may produce an extra question. It never produces a wrong deadline silently.
- Model questions are passed on as plain, capped text.
- No retries in the adapter. The job runner uses `error.retryable`.
