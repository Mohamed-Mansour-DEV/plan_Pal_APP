# DC-033 · Scrum report and presentation evidence

This handoff uses the fields of the blueprint handoff template ([SCRUM-42](https://ostimteknik-team-l4qhdkpe.atlassian.net/browse/SCRUM-42)).

| Field | Value |
|---|---|
| Ticket and specification version | DC-033 ([SCRUM-38](https://ostimteknik-team-l4qhdkpe.atlassian.net/browse/SCRUM-38)), Owner C, Reviewer B, estimate 10 h. Report outline: SCRUM-59. Slide outline: SCRUM-60. |
| Single final outcome | An evidence-backed assignment package that describes the work and its outcomes accurately |
| Repository, base commit and branch | Project-SENG/plan_Pal_APP, base `main` at `72649c3`, branch `c-dc-033`, PR [#51](https://github.com/Project-SENG/plan_Pal_APP/pull/51) |
| Upstream contract/design versions | DC-025, DC-027, DC-028 on `main`. DC-031 and DC-032 on open branches, linked at their branch tips (listed in `baseline-refs.txt`). |
| Changed paths and migrations | New files only: `docs/report/` (3 files) and `docs/evidence/dc033/`. No migration, product code, rule, token, contract or threshold changed. |
| Status | **Draft, not complete.** Every evidence-backed part is done and tested. The remaining gaps need records that exist in neither the repository nor Jira (M1, M4–M10). |

## Deliverables

| Path | Content |
|---|---|
| [final-report.md](../../report/final-report.md) | Report in the blueprint's 12-section outline, plus §0 instruction mapping |
| [presentation.md](../../report/presentation.md) | 8 slides in the SCRUM-60 order: presenter, on-slide text, speaker notes, evidence |
| [evidence-index.md](../../report/evidence-index.md) | Evidence E1–E7 with sources, and the list of missing records |
| `jira-snapshot.json` | Jira state on 17 Dec 2026 00:55 (+03:00): sprints, 83 issues (owner, reviewer, estimate, status), comment dates and authors. Comment text stays in Jira. The SCRUM-43 summary is withheld. |
| `pr-list.json` | GitHub pull requests read 17 Dec 2026 01:00 (+03:00): number, state, and head branch where git or GitHub showed it |
| `baseline-refs.txt` | The 47 branch tips the git figures are computed from (this ticket's own branches excluded) |
| `check-links.mjs` | Checks that every link and `[E…]` reference resolves: files, branch files, Jira keys, and PRs (must be in `pr-list.json`; a merged PR also needs its merge commit in git) |
| `report.test.mjs` | 8 tests that recompute every git, Jira, PR and DC-031 figure and check the outline and the honesty rules |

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
| `git fetch origin '+refs/heads/*:refs/remotes/origin/*'` then `node --test docs/evidence/dc033/report.test.mjs` | 8 passed, 0 failed | [report-test.log](logs/report-test.log) |
| The same test after 7 deliberate errors, one at a time: wrong W50 commit count, wrong forecast hours, wrong unit test count, gap without an ID, slide renumbered, unknown PR link, e2e skips removed | Each error made the test fail, and the file was restored after each | [report-test-mutations.log](logs/report-test-mutations.log) |
| `node docs/evidence/dc033/check-links.mjs` | PASS | [check-links.log](logs/check-links.log) |
| `npm ci` | **Refused here.** Node 22.23.5; the repository requires 24.21.0. | [npm-ci.log](logs/npm-ci.log) |
| `npm run lint` | To be run by C on Node 24 and recorded in the PR description | — |

## Review round 1 (B) and how each point was handled

| Point | Change |
|---|---|
| PR description did not match the branch | The branch now holds every file listed. The new description fills in PR #51 and the lint result. |
| Slides 5 and 6 overstated (web and commands "done"; "each with a regression test") | The checked version had already replaced those lines. Slide 5 shows the demo with stand-in limits, and slide 7 lists the gates. No "done" marks or regression-test claim remain. |
| E2 out of date (DC-037 handoff, DC-040 and DC-044 PRs) | Snapshot retaken at 17 Dec 01:00. E2 adds DC-037 handoff and PR #50, DC-040 fix PRs #52 and #54, a DC-044 row (PR #49), and PRs #4, #15, #27, #29, #37, #45. Report counts updated: 10 open branches, 13 tickets with no trace, 279 commits. |
| PR check was weak | PR links are checked against `pr-list.json`, read from GitHub. A merged PR must also have its merge commit in git. |
| `final-report.md` e2e result | Now "90 passed, 2 skipped", with the earlier parallel runs (87 passed / 3 failed; 68 passed / 7 failed) |
| Undated commit counts | §4.2 states the snapshot time, and observations say "at snapshot time" |
| SCRUM-43 summary names a tool | Withheld in the snapshot; a test checks it |
| M1, M4–M10 | Still open: they need the team's answer. The evidence index has a "Team answer" column for C to fill with the record or "none". |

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
