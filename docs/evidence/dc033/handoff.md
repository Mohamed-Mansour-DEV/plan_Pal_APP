# DC-033 · Scrum report and presentation evidence

| Field | Value |
|---|---|
| Ticket | DC-033 |
| Owner | C |
| Reviewer | B |
| Dependencies | DC-025, DC-027, DC-028 (on `main`); DC-031, DC-032 (**open branches**, linked at their branch) |
| Branch | `c-dc-033`, from `main` at `72649c3` |
| Inputs | Repository files and git history only (see [evidence index](../../report/evidence-index.md)) |
| Scope boundary | Documents and one check script only. No product rule, stack, visual token, contract or acceptance threshold changed. |
| Status | **Not complete. Draft for review.** The evidence-backed parts are done. The Scrum-ceremony sections and the instruction mapping wait for records that are not in the repository (M1–M9). |

## Deliverables

| Path | Content |
|---|---|
| [docs/report/final-report.md](../../report/final-report.md) | Scrum report: scope forecast, actual delivery from git history, forecast vs actual, outcomes per capability, quality, release decision, unresolved issues, limits |
| [docs/report/presentation.md](../../report/presentation.md) | Eight slides: on-slide text, speaker notes and evidence per slide |
| [docs/report/evidence-index.md](../../report/evidence-index.md) | Every evidence item (E1–E5) with its source, plus the list of missing records |
| `docs/evidence/dc033/check-links.mjs` | Checks every link and `[E…]` reference in the three files |

## Acceptance

| Criterion | State |
|---|---|
| Every PDF instruction maps to evidence | **Not met.** The assignment PDF is not in the repository (M1). Report §1 holds the empty mapping table. |
| No invented meetings or metrics | Met for what is written. Sprint, daily, review and retrospective content is left as marked gaps (M4–M7). Effort figures are labelled forecast. Actuals come only from git history. |
| All core product capabilities appear in outcomes | Met: report §6, including capabilities not started. |
| Unresolved issues explicit | Met: report §7.2 and §7.3, from the DC-031 and DC-027 defect records. |
| Evidence links open | Met for repository and branch links: `check-links.mjs` PASS, 177 links and references. Checked offline against the fetched git refs, not by opening URLs in a browser. |
| Forecasts distinguished from actuals | Met: report rules at the top, §3.1 and §4.4. |
| PRs, tests and live demo linked | PRs and tests are linked. **No live demo exists** (no staging). The index (E5) and slide 5 say so. |

## Commands and results

| Command | Result | Log |
|---|---|---|
| `git fetch origin '+refs/heads/*:refs/remotes/origin/*'` then `node docs/evidence/dc033/check-links.mjs` | PASS, 177 checked, exit 0 | [check-links.log](logs/check-links.log) |
| The same check with 5 deliberately broken references (missing file, missing anchor, unknown PR, missing branch file, undefined evidence ID) | FAIL 5 of 5 caught, exit 1, then reverted | [check-links-negative.log](logs/check-links-negative.log) |
| `npm ci` | **Not run successfully.** This session had Node 22.23.5; the repository requires Node 24.21.0. So lint, typecheck and test were not run for this branch. | [npm-ci.log](logs/npm-ci.log) |

To verify on a team machine with Node 24.21.0: `npm ci && npm run lint && node docs/evidence/dc033/check-links.mjs`. The new `.mjs` file may fall under the ESLint config.

## Outcome demonstration

Open `docs/report/final-report.md`. Each figure carries an `[E…]` reference that resolves in the index to a file or branch link. The check script proves that the links resolve.

## Limits

- The test figures in the report are DC-031's recorded results on an open branch. They were not re-run here.
- Commit counts are repository activity. They don't show effort or individual contribution.
- Owner groups for DC-005, DC-006 and DC-030 come from branch names. For DC-027 and DC-037, no owner group is recorded.

## To finish (owner C)

1. Add the assignment PDF instructions to report §1 (M1).
2. Fill §4.1, §4.2, §4.4 and §5 from Jira exports and meeting notes (M3–M8). If a meeting was not held, write "not held".
3. Record the scope decision in §3.2 (M9).
4. Re-run `check-links.mjs` and lint, then update this handoff.

Publishing the report and presenting it are owner actions.
