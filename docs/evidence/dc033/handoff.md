# DC-033 · Scrum report and presentation evidence

This handoff uses the fields of the blueprint handoff template ([SCRUM-42](https://ostimteknik-team-l4qhdkpe.atlassian.net/browse/SCRUM-42)).

| Field | Value |
|---|---|
| Ticket and specification version | DC-033 ([SCRUM-38](https://ostimteknik-team-l4qhdkpe.atlassian.net/browse/SCRUM-38)), Owner C, Reviewer B, estimate 10 h. Report outline: SCRUM-59. Slide outline: SCRUM-60. |
| Single final outcome | An evidence-backed assignment package that describes the work and its outcomes accurately |
| Repository, base commit and branch | Project-SENG/plan_Pal_APP, base `main` at `72649c3`, branch `c-dc-033` |
| Upstream contract/design versions | DC-025, DC-027, DC-028 on `main`. DC-031 and DC-032 on open branches, linked at their branch tips (listed in `baseline-refs.txt`). |
| Changed paths and migrations | New files only: `docs/report/` (3 files) and `docs/evidence/dc033/`. No migration, product code, rule, token, contract or threshold changed. |
| Status | **Draft, not complete.** Every evidence-backed part is done and tested. The remaining gaps need records that exist in neither the repository nor Jira (M1, M4–M10). |

## Deliverables

| Path | Content |
|---|---|
| [final-report.md](../../report/final-report.md) | Report in the blueprint's 12-section outline, plus §0 instruction mapping |
| [presentation.md](../../report/presentation.md) | 8 slides in the SCRUM-60 order: presenter, on-slide text, speaker notes, evidence |
| [evidence-index.md](../../report/evidence-index.md) | Evidence E1–E7 with sources, and the list of missing records |
| `jira-snapshot.json` | Jira state on 16 Dec 2026 22:55 (+03:00): sprints, 83 issues (owner, reviewer, estimate, status), comment dates and authors. Comment text stays in Jira. |
| `baseline-refs.txt` | The 44 branch tips the git figures are computed from |
| `check-links.mjs` | Checks that every link and `[E…]` reference resolves (files, branch files, PRs, Jira keys) |
| `report.test.mjs` | 7 tests that recompute every git, Jira and DC-031 figure and check the outline and the honesty rules |

## Acceptance criterion → actual evidence

| Criterion | Evidence | State |
|---|---|---|
| Every PDF instruction maps to evidence | Report §0, from the SCRUM-53 summary | **Partial.** The PDF wording is still needed (M1). |
| No invented meetings or metrics | Events with no record are written as "no record" (§4.1, §5, §10). Effort is forecast only; actuals come from git and Jira. Test 7 checks this. | Met for what is written |
| All core product capabilities appear in outcomes | Report §11.2, including capabilities not started | Met |
| Unresolved issues explicit | Report §11.1 and §11.4 | Met |
| Evidence links open | Test 1 (`check-links.mjs`): 0 broken | Met offline. Links are checked against git and the Jira snapshot, not opened in a browser. |
| Forecasts distinguished from actuals | Report rules, §1.2, §4.3; slides 3 and 4 | Met |
| PRs, tests and live demo linked | PRs and tests are linked. **No live demo exists**; this is stated in §11.5 and on slide 5. | Met, with that limit |

## Commands run → exact result

| Command | Result | Log |
|---|---|---|
| `git fetch origin '+refs/heads/*:refs/remotes/origin/*'` then `node --test docs/evidence/dc033/report.test.mjs` | 7 passed, 0 failed | [report-test.log](logs/report-test.log) |
| The same test after 5 deliberate errors, one at a time: wrong W50 commit count, wrong forecast hours, wrong unit test count, gap without an ID, slide renumbered | Each error made the test fail (fail 1), and the file was restored after each | [report-test-mutations.log](logs/report-test-mutations.log) |
| `node docs/evidence/dc033/check-links.mjs` | PASS | [check-links.log](logs/check-links.log) |
| `npm ci` | **Refused.** Node 22.23.5 here; the repository requires 24.21.0. So `npm run lint` was not run on the two `.mjs` files. | [npm-ci.log](logs/npm-ci.log) |

## What remains incomplete

- **M1:** exact PDF wording for §0.
- **M4–M7:** any sprint plans, daily logs, sprint reviews or retrospectives kept outside Jira. If none exist, the report already says "no record". Do not fill these sections in afterwards from memory.
- **M8:** actual hours. **M9:** the scope decision. **M10:** the Customer Representative's name.
- Lint on a Node 24 machine.

## External access and configuration blockers

- No GitHub push access from this session, so the branch was not pushed.
- Confluence returned 403 to the connector.

## Reviewer and review outcome

Reviewer B. Not yet reviewed.

## Next concrete action

C runs these on Node 24, then opens the PR:

```
npm ci
npm run lint
node --test docs/evidence/dc033/report.test.mjs
```

Then C fills M1 and M9 and asks the team for M4–M8 and M10.

Jira status changes and publication are owner actions.
