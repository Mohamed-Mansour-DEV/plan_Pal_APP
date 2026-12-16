# DC-025 Live intelligence and voice evaluation report

Generated 2026-12-16T02:15:29.569Z from commit `592f378fe0c4ffee16f55ae950d744fdfac99391` by `tests/evaluation/write-report.ts`. Every number below comes from a recorded result file; a gate without complete live results is NOT RUN.

| Gate (Blueprint Section 12) | Result |
| --- | --- |
| Classification (live extractor and classifier, frozen holdout) | NOT RUN |
| Voice (24 real spoken commands) | NOT RUN |
| **Release evaluation gate** | **NOT RUN** |

## 1. Classification

### Labels

Dataset `tests/evaluation/classification/cases.json`: 60 synthetic cases (no real users), development 20 (16 clear, 4 ambiguous), holdout 40 (8 per quadrant, 8 ambiguous). Content SHA-256 `d884a10487bb8e7a695daaf49901a8b6591842172acbecc32eafc9c2747c9f7e`.

**Not frozen.** The proposed labels still need PO and CR approval (`approved_label` on every case, then `freeze-labels.ts`). No holdout result can count until then.

### Holdout run

NOT RUN: no holdout run was recorded (`run-classification.ts --mode live --split holdout`).

### Development run (tuning only; never counted)

NOT RUN.

### Disagreements

No run recorded.

## 2. Voice commands

NOT RUN: no spoken session was recorded (see `tests/evaluation/voice/protocol.md`).

## 3. Automated checks that support the gates

| Check | Command | Result |
| --- | --- | --- |
| DC-025 harness tests | `node node_modules\vitest\vitest.mjs run tests/foundation/evaluation-harness.test.ts` | passed (Tests  32 passed (32)) |
| DC-025 typecheck | `node node_modules\typescript\bin\tsc -p tests/evaluation/tsconfig.json --noEmit` | passed |
| DC-025 lint | `node node_modules\eslint\bin\eslint.js tests/evaluation tests/foundation/evaluation-harness.test.ts` | passed |
| DC-025 evidence scripts syntax | `node --check docs/evidence/dc025/mutation-check.mjs` | passed |
| DC-025 mutation check | `node docs/evidence/dc025/mutation-check.mjs` | passed (25/25 mutations caught) |
| Offline wiring run (60 cases, never counts as live) | `node --import tsx tests/evaluation/run-classification.ts --mode offline --split all` | passed (CLASSIFICATION GATE: NOT_RUN) |
| Full unit suite | `npm test` | passed (Tests  586 passed \| 3 skipped (589)) |
| DC-011 locks, approaching deadlines and context refresh (PostgreSQL) | `npm run test:classification:db` | not run here (no DATABASE_URL) |

## 4. Limitations

- The cases are synthetic personas written for this evaluation; they test the policy and extractor on realistic wording, not on real users' data.
- The labels encode the Blueprint Section 4 policy as PO and CR read it; a different reading changes the expected quadrant, which is why they are approved and frozen before the holdout run.
- One holdout run measures one model and prompt version; a change to either needs a new run (the old result does not carry over).
- Voice results depend on the speakers, microphones and rooms used; they are recorded but not representative of every accent or environment.
- The write check covers the database rows a command could change for the evaluation account; it does not observe other accounts.
