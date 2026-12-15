# DC-021 Handoff: Typed and spoken intent drafts

| Field | Value |
|---|---|
| Ticket | DC-021 |
| Owner | C (Marie) |
| Reviewer | B (Arda) |
| Dependencies | DC-002 (contract: `interpretCommand`, `CommandDraft`, `command_drafts` table, all unchanged), DC-008 (tasks), DC-020 (spoken text arrives as a transcript) |
| Branch | `feature/dc-021-command-drafts`, stacked on `feature/dc-020-voice-capture` (both edit the same lines of `app.ts` and `server.ts`) |
| Verified commit | see `verification.json` → `commit` |
| Prompt version | **`dc021-intent-1`** (`apps/api/src/modules/commands/intent-schema.ts`) |
| Status | Ready for review. Automated evidence is complete. The live model has not been run (no funded key); live accuracy is DC-025. |

## Outcome

All supported commands produce an editable action draft, never an immediate change.

`POST /api/v1/commands/interpret` takes typed text, or a DC-020 transcript, and returns a DC-002 `CommandDraft`:
- an intent, with a payload ready for DC-022;
- **or** candidates plus questions, when anything is unclear.

The only row it ever writes is the draft itself.

## Deliverables

| Deliverable | Location |
|---|---|
| `commands/interpret` endpoint | `apps/api/src/modules/commands/route.ts` (+ `store.ts`, `config.ts`) |
| Constrained interpreter adapter | `provider.ts`: Responses API, strict JSON schema, `store:false`, no tools, 20 s, no retries |
| Output schema and **prompt version** | `intent-schema.ts` (`PROMPT_VERSION = 'dc021-intent-1'`), `prompt.ts` |
| Deterministic resolution: owned candidates, ambiguity questions, exact local dates | `resolve.ts` (pure), `local-time.ts` |
| **Intent fixtures** | `tests/fixtures/commands/intent-fixtures.ts`: 26 sentences, with the model output and the expected draft for each |
| Tests | `tests/foundation/command-resolve.test.ts` (38), `tests/foundation/commands-route.test.ts` (10), `tests/integration/commands/interpret.test.ts` (34, PostgreSQL) |
| Wiring | `app.ts` (`commands` option, route), `server.ts` (config, off by default), `.env.example` |
| Design and shared decisions | `docs/architecture/command-interpretation.md` |
| Evidence | `docs/evidence/dc021/` |

## Acceptance criteria → evidence

| Acceptance criterion | Verified by |
|---|---|
| Every supported intent fixture produces the correct draft | `command-resolve.test.ts` › "intent fixtures": 26 fixtures, all 8 intents with a payload, each also valid against the DC-002 `CommandDraft` schema. `interpret.test.ts` runs every fixture through the real endpoint and PostgreSQL. Outcome demo: 26/26. |
| Duplicate title asks for a selection | Fixtures "duplicate title asks the user to choose" and "duplicate titles are resolved before anything else is decided": both candidates and a `task` question; candidates capped at 10 |
| Ambiguous time asks a question | Fixtures "ambiguous time (no am/pm)", "missing time", "a time in the past"; clock-change tests (a skipped and a repeated local time in America/New_York); invalid date |
| Model-supplied foreign ID rejected | Fixture "model-supplied foreign id is rejected"; for every intent, the foreign id never appears in the draft; on PostgreSQL, **another owner's real task id** is rejected and never stored, and matching only sees the owner's tasks |
| Interpretation writes no tasks or blocks | `interpret.test.ts` › "interpretation wrote nothing but drafts": tasks, blocks, profiles (including `schedule_version`), plan proposals, execution records and classifications are all identical after every fixture; exactly one `command_drafts` row per call. Mutation check: a hidden task write is caught. |
| Strict payload schema and expiry | Every draft is validated against `interpretCommand` before it is returned; the stored TTL is exactly 600 s (DC-002 default); model output that isn't exactly the schema becomes a question, never a partial action |
| Exact local dates | Server reference time and the **profile** time zone; `timezone_hint` is ignored for computation (the PostgreSQL fixtures send `America/New_York` and still get Istanbul instants); a day-only deadline is 23:59:59 local |
| Paid only | Off by default (503); Free gets 429 `QUOTA_EXHAUSTED` before any database read or provider call |

## Test commands

```
npm run build
npm run typecheck
npm run lint
npm test
npx vitest run tests/foundation/command-resolve.test.ts --reporter=verbose
npx vitest run tests/foundation/commands-route.test.ts --reporter=verbose
node --import tsx docs/evidence/dc021/outcome-demo.ts
# PostgreSQL (CI runs it in "npm run test:integration"; locally with a loopback DATABASE_URL):
npm run db:migrate
npx vitest run --config vitest.integration.config.ts tests/integration/commands
```

The actual results are in the `*.log` files and `verification.json` (written by `collect-evidence.ps1`), in the CI run for the PR, and in `sandbox-precheck-2026-12-15.md` (including mutation checks).

## Shared decisions (to confirm with B)

1. Paid gating: off by default plus `COMMANDS_ALLOWED_OWNERS`, the same as DC-020.
2. The model never sees task ids; the server matches targets against the owner's tasks and discards any other id.
3. schedule ↔ reschedule follows the task's block state, and is visible in the draft's intent.
4. A late block keeps its draft with a `late` question; `late_acknowledged` stays unset until the user agrees (DC-022/DC-023).
5. A day-only deadline means 23:59:59 local.
6. The in-flight limit is per instance.

Full text: `docs/architecture/command-interpretation.md`.

## Limitations

- **The live model has not been run** (no funded key). The fake interpreter replays the fixtures; the live 20/24 target is DC-025.
- **Matching is lexical**: no synonyms. Unknown words produce a question.
- **English only.**
- **Time helpers are module-local**: `commands/local-time.ts` uses the same method as the web planner's helpers; merging them into one shared helper is a follow-up, so no shared domain file changes here.
- **Editing and confirming drafts is DC-022; the command panel is DC-023.**

## Handoff fields

| Field | Value |
|---|---|
| What changed | New `commands` module + route; 3 small edits each in `app.ts` and `server.ts`; `.env.example` |
| Contracts changed | No |
| Migration | None (`command_drafts` already exists in 002) |
| New env vars | `COMMANDS_ENABLED` (default off), `COMMANDS_ALLOWED_OWNERS`; uses the existing `OPENAI_API_KEY` and `OPENAI_MODEL_ID` |
| New npm scripts | None |
| CI | No workflow change: the unit tests run in `npm test`, the PostgreSQL test in the existing `npm run test:integration` step |
| Risks | Enabling commands sends the user's command text (not task ids or titles) to the provider for listed owners. Keep it off until DC-041 and DC-056/058. |
| Follow-ups | DC-022 confirm/patch (versions, TTL, idempotency); DC-023 panel; DC-025 live evaluation with these sentences as a seed |
