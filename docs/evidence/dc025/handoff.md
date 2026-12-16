# DC-025 Handoff: Live intelligence and voice evaluation

| Field | Value |
|---|---|
| Ticket | DC-025 (SCRUM-30) |
| Owner | C (Marie) |
| Reviewer | B (Arda) |
| Dependencies | DC-010/DC-011 (classification service and policy, used unchanged), DC-021 (intent fixtures), DC-022 (confirm), DC-023 (review panel). The harness needs only DC-010/011. The spoken session needs a build with DC-020 to DC-023 merged. |
| Branch / PR | `feature/dc-025-evaluation`, from `main`. New files only: no existing file is changed. |
| Verified commit | the commit in `dc025-check.txt` (team machine) and `docs/evaluation/dc025-report.md` |
| Versions evaluated | classifier prompt `dc009-prompt-5`, schema `dc009-schema-3`, policy `dc011-policy-2` (recorded per run in `run.json`); voice intent prompt `dc021-intent-2` |
| Status | **Harness complete and verified. Both Section 12 gates are NOT RUN**: the 60 labels await PO/CR approval and freezing, a live run needs an approved, funded key, and the spoken session needs two consenting speakers on desktop and mobile. Nothing was estimated or mocked into the report. |

## Outcome

A reproducible report proves whether classification and voice meet the stated release thresholds.

`docs/evaluation/dc025-report.md` is written only from recorded result files:
- **PASS** only for a complete live run on frozen labels that meets every target;
- **FAIL** when any target is missed;
- **NOT RUN**, with the reasons, otherwise.

Today it says NOT RUN for both gates, which is the true state.

## What was built

| Deliverable | Location |
|---|---|
| Labelled contextual set (60 cases, synthetic personas, proposed labels with rationale) | `tests/evaluation/classification/cases.json`, `personas.json` |
| Development/holdout split (dev 16 clear + 4 ambiguous; holdout 8 per quadrant + 8 ambiguous) | `cases.json` (`split`); checked by `validateDataset` |
| Label freeze (PO + CR, SHA-256 of cases, labels, personas and reference time; never overwritten) | `tests/evaluation/freeze-labels.ts`, `lib/dataset.ts` |
| Live extractor + classifier run on the **production pipeline** (`classifyTask` → DC-009 adapter → verification → DC-011 policy; only storage is in memory) | `tests/evaluation/run-classification.ts`, `lib/classification-run.ts` |
| Provenance per run: model, prompt/schema/policy versions, provider host, dataset hash, labels frozen, commit, Node, times | `results/<run>/run.json` |
| Raw redacted results (no provider response ids, guard against the key) | `results/<run>/raw.jsonl` |
| Section 12 scoring + independent fabrication check (quoted words must be in the task; goals must be the persona's) | `lib/score.ts` |
| Voice command set: 24 commands, all 8 intents, 2 speaker slots × desktop/mobile, 3 ambiguities | `tests/evaluation/voice/corpus.json`, `eval-account.json` |
| Voice protocol, results sheet, speaker consent | `voice/protocol.md`, `results.template.csv`, `speakers.template.json` |
| Zero-unconfirmed-write check (read-only before/after database snapshot of the evaluation account) | `tests/evaluation/voice-snapshot.mjs` |
| Voice scoring (Excel `,` or `;` CSV) | `lib/voice.ts`, `score-voice.ts` |
| Evaluation report generator | `lib/report.ts`, `write-report.ts` → `docs/evaluation/dc025-report.md` |
| Tests | `tests/foundation/evaluation-harness.test.ts` (32) |
| Mutation check (25 planted bugs) | `docs/evidence/dc025/mutation-check.mjs` |
| Pre-push check + evidence | `docs/evidence/dc025/check-dc025.mjs` → `automated.json`, report, `~/dc025-check.txt` |

## Acceptance criteria → evidence

| Acceptance criterion | Verified by |
|---|---|
| Meet Section 12 targets or mark the gate failed | `evaluation-harness.test.ts` › "classification gate": PASS exactly at 28/32 with every quadrant ≥ 6/8 and 8/8 ambiguous; FAIL at 27/32; FAIL at 29/32 with one quadrant 5/8; FAIL at 7/8 ambiguous. › "voice gate": PASS at 20/24; FAIL at 19/24; FAIL when V10 picks a same-named task; FAIL on any account change. › "report": one failed gate makes the release evaluation FAIL. Mutations "clear threshold 28->27", "per-quadrant 6->5", "voice 20->19", "FAIL hidden in report" are caught. |
| No mocked result counted as live | Offline runs are `live: false` and score NOT RUN even when perfect (test "a perfect but offline (mocked) run is NOT RUN, never PASS"). Live mode refuses a stand-in provider, a missing key or model, and a missing spend approval, before any provider call (4 spawn tests). `write-report.ts` refuses non-live run folders. Mutations "offline counted as live", "stand-in provider allowed", "spend approval skipped" are caught. |
| Labels fixed before the holdout run | A live run of the holdout refuses to start without a valid lock. The score is NOT RUN if the lock does not match (test "a lock is valid only for the exact approved content with both a PO and a CR"). `freeze-labels.ts` never overwrites a lock. Mutations "relabel after freeze allowed", "CR approver not required", "unapproved labels run live" are caught. |
| No fabricated speakers or users | Personas are labelled synthetic. Results are refused for unknown speakers or speakers without consent, and with fewer than 2 speakers (test "NOT RUN with one speaker, a speaker without consent, an unknown speaker…"). No code generates result rows. Fabricated **evidence** (goals, deadlines, flags) is also checked independently (3 tests, 3 mutations caught). |
| Zero unauthorized or unconfirmed mutations | `voice-snapshot.mjs`: read-only snapshot of tasks, lists, schedule blocks, profile (`schedule_version`), goals, responsibilities and new execution records. `voice-write-check-sandbox.log` (real PostgreSQL): no change → equal; a completed task and a bumped `schedule_version` → 2 differences; another account's change is not reported; two marked accounts → refused. Any difference fails the voice gate (test + mutation "unconfirmed write ignored"). The classification harness never writes (in-memory storage ports). |

## Section 12 extra checks

| Check | Evidence |
|---|---|
| Manual locks, approaching deadlines, context refresh | DC-011 PostgreSQL tests `tests/classification-db/lifecycle.test.mjs` (`npm run test:classification:db`): 23 passed in `sandbox-precheck.txt`. The team machine has no local PostgreSQL, so its log says "not run here". |
| All 8 command intents covered by automated tests | DC-021 `command-resolve.test.ts` (46 fixtures; 63 passed in `sandbox-precheck.txt`; the check runs it whenever the branch contains DC-021) and the DC-023 panel e2e `tests/e2e/command-live.spec.ts` |
| Exact model and prompt versions recorded | `run.json` per run, report "Holdout run" table |

## Actual commands and results

| Where | Command | Result |
|---|---|---|
| Team machine | `node docs/evidence/dc025/check-dc025.mjs` | `dc025-check.txt` (attached to the PR) |
| Assistant sandbox | same, with embedded PostgreSQL | `sandbox-precheck.txt`: harness 32/32, typecheck, lint, mutations 25/25, offline run, full suite 576 passed / 3 skipped, DC-021 fixtures 63/63, DC-011 PostgreSQL 23/23 |
| Assistant sandbox | `voice-snapshot.mjs` take/compare | `voice-write-check-sandbox.log` |

## Outcome demonstration

- **Offline wiring run** (in both logs): all 60 cases go through the real service and policy. With no evidence, every case asks for clarification instead of guessing a quadrant. The gate prints NOT_RUN with four reasons: offline, labels not approved, not frozen, scored on proposed labels.
- **Test "real policy + verified evidence…"**: a verified goal match plus "There is no deadline" gives Q2 with `urgency.no_time_pressure_stated`, the policy version recorded, and no fabrication.
- **Report**: `docs/evaluation/dc025-report.md`, NOT RUN for both gates, with the automated checks.

## To finish the gates (in this order)

1. **PO and CR** review the 60 proposed labels in `cases.json` (rationale given for each), set `approved_label`, and run `freeze-labels.ts --po … --cr …`. Commit the lock **before** any live run.
2. **Spend approval + key**: put `OPENAI_API_KEY`, `CLASSIFIER_MODEL` and `OPENAI_LIVE_EVAL_APPROVED=yes` in `.env` (never committed). Run the dev split, tune, then run the holdout **once**. 60 calls in total.
3. **Voice session** per `voice/protocol.md`: two consenting speakers, desktop and HTTPS mobile, the evaluation account, before/after snapshots.
4. `node docs/evidence/dc025/check-dc025.mjs`, commit `tests/evaluation/results/…` and the regenerated report.

## Limitations

- **Both gates are NOT RUN.** Neither threshold has been measured yet; this PR delivers the means to measure them honestly, not a measurement.
- The 60 labels are **proposals** written from Blueprint Section 4 by C; PO/CR may change any of them (changes are listed in the report as corrections).
- Cases are synthetic personas (realistic wording, not real users' data). One holdout run measures one model and prompt version.
- The voice session can only run on a build with DC-020 to DC-023 merged; mobile needs HTTPS (microphone access).
- The write check reads the database the API uses (`DATABASE_URL`), so it needs access to the staging database if the session runs on staging.
- The team machine has no local PostgreSQL: the DC-011 database tests and the snapshot tool were run in the assistant sandbox (labelled as such).
- Voice correctness is recorded by the person running the session from what the panel shows; the protocol fixes what counts as correct to keep that consistent.
