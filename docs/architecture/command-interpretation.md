# Typed and spoken command drafts (DC-021)

**Outcome:** every supported command produces an editable action draft, and never an immediate change. A typed sentence, or a DC-020 transcript, goes to `POST /api/v1/commands/interpret` and comes back as a DC-002 `CommandDraft`. Executing a draft is DC-022's confirm step.

## Pipeline

1. **Checks:**

   | Check | On failure |
   |---|---|
   | Identity | 401 |
   | Commands enabled | 503 |
   | Owner funded | 429 `QUOTA_EXHAUSTED`; Free gets this before any read or provider call |
   | `CommandInterpret` body (1–2000 characters) | 422 |
   | One interpretation in flight per owner | 429 `RATE_LIMITED` |

2. **Snapshot.** A read-only, repeatable-read transaction loads:
   - the profile time zone and `schedule_version`;
   - the owner's own tasks, each with its block if it has one.

   That's all the command may refer to.
3. **Interpreter.** This uses the OpenAI Responses API with a **strict JSON schema** (`intent-schema.ts`):
   - `store: false`, **no tools**, a 20 s timeout and no retries.
   - The instructions (`prompt.ts`, version **`dc021-intent-1`**) give the server's reference time in the profile time zone.
   - The user's text is passed separately, as data.
   - The model returns only: an intent, the user's words for the target task, field values, local dates and times (with an "AM/PM unclear" flag), plan options, and ambiguities. **It is never given task ids.**
4. **Strict check.** Output that isn't exactly the schema (an extra field, an unknown intent, a malformed time, a refusal) becomes a draft with one question. It is never partially used. A timeout or provider error is a 503 and stores nothing.
5. **Deterministic resolution** (`resolve.ts`, pure). See the rules below.
6. **One `command_drafts` row** is inserted (10-minute TTL from the DC-002 column default) and returned, validated against the contract. Nothing else is written.

## Resolution rules

| Situation | Draft |
|---|---|
| Exactly one of the owner's tasks matches the words (exact title, then all words, then substring) | `payload` with that task's id and current version |
| Two or more tasks match (for example a duplicate title) | `payload: null`, `candidates` (max 10) and a "which one?" question |
| No task matches, or only a task in the wrong state (completing a completed task) | `payload: null`, with a question that says why |
| The model returns a task id | Used only if it is one of the owner's tasks. Any other id is **discarded and never copied** into the draft. |
| A day without a time, for a deadline | End of that local day, 23:59:59 (team rule from DC-009/DC-011) |
| A start time for schedule or reschedule | Computed in the **profile** time zone (`timezone_hint` never overrides it) |
| A missing time, unclear AM/PM, a skipped or repeated local time (clock change), an invalid date, or a time in the past | `payload: null` and a question. Never a guess. |
| Scheduling a task with no duration | Question: set the duration first. The block length always equals the task duration (DC-015 rule). |
| The block would end after the deadline | Draft kept, `late_acknowledged` **not** set, plus a `late` question. The user must acknowledge it in DC-022/DC-023. |
| "Schedule" a task that already has a block | Becomes `reschedule` (and vice versa), visible in the draft's intent |
| Delete, or anything outside the 8 intents | `intent: null` and a question. Deletion is deliberately not a command (Section 6). |
| "Plan my week" | `generate_plan` with the local week bounds. It is a **proposal request only**. |

## Configuration (server only)

| Variable | Meaning |
|---|---|
| `COMMANDS_ENABLED` | `true` to switch on. Empty or `false` means off. |
| `COMMANDS_ALLOWED_OWNERS` | Comma-separated account UUIDs. Must not be empty when on. |
| `OPENAI_API_KEY`, `OPENAI_MODEL_ID` | Required when on. `OPENAI_MODEL_ID` is the DC-010 interpretation model (NOT LIVE VERIFIED). |

## Shared decisions (to confirm with reviewer B)

1. **Paid gating:** off by default plus an owner allowlist, the same as DC-020, until DC-041 and DC-056/058 exist.
2. **The model never sees task ids.** Targets are matched by the server against the owner's tasks. Any model-supplied id must be one of the owner's, or it is discarded.
3. **Converting schedule ↔ reschedule** when the task's block state says otherwise. It's shown in the draft's intent, so the user sees what will happen.
4. **A late block keeps its draft** with a `late` question, and `late_acknowledged` stays unset until the user agrees (DC-022/DC-023).
5. **A day-only deadline means 23:59:59 local**, the same as the manual form.
6. **The in-flight limit is per API instance, in memory.**

## Limitations

- **The live model has not been run** (no funded key). All tests use a fake interpreter with the fixtures. The live accuracy target (20 of 24 spoken commands, Section 12) belongs to DC-025, and the same fixture sentences seed that corpus.
- **Title matching is lexical**: exact title, then all words, then substring. Synonyms ("the paper" for "Write report") produce a question rather than a guess.
- **Commands are English only** (Section 3 baseline).
- **Draft editing and confirmation are DC-022; the command panel is DC-023.**
