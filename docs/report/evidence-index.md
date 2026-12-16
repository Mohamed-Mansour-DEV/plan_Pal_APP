# DC-033 evidence index

Every claim in [final-report.md](final-report.md) and [presentation.md](presentation.md) points to an entry here. Each entry names the source it comes from.

- **Repository baseline:** `main` at `72649c3` (merge of PR #42, 16 December 2026).
- **Open branches:** evidence that exists only on an open branch is linked on GitHub at that branch and marked *open branch*. It is not on `main` and is not accepted.
- **Missing records:** anything this repository does not hold is listed under **Missing records** at the end. It is not invented here.

The link check `node docs/evidence/dc033/check-links.mjs` checks every link in this file, the report and the slides. It checks local paths in the working tree, and branch links against the fetched branch.

## E1. Management and scope

| ID | Evidence | What it shows |
|---|---|---|
| E1.1 | [Feasibility study](../management/Plan-Pal-Feasibility-Study.md) | Forecast capacity (300 h gross / 210 h practical over four weeks), blueprint baseline 1,126 h (1,408 h with reserve), conditional NO-GO for the full blueprint, proposed coursework scope. Presented by the Scrum Master on 7 Nov 2026. The approval table is unsigned. |
| E1.2 | [Source review](../architecture/source-review.md) | The seven source files the team worked from (blueprint, backlog, advisor slides, instructor PDF), with hashes. Records 74 backlog tasks and A/B/C ownership. |
| E1.3 | [DC-002 decisions](../architecture/dc002-decisions.md) | Which blueprint sections define the product contract (Sections 3–8, 18, 21). |
| E1.4 | Jira keys in handoffs, e.g. [DC-014 (SCRUM-20)](../evidence/dc014/handoff.md), [DC-004 (SCRUM-9)](../evidence/dc004/handoff.md) | A Jira project `SCRUM` holds the tickets. Its content (sprints, statuses, history) is **not** in the repository. |

## E2. Delivered work by ticket

Status key: **main**: merged to `main` at `72649c3`. **open**: branch exists, not merged. "Gate open" means the ticket's own handoff says an acceptance item is still unmet.

| Ticket | Title | Group (impl → review) | PR / branch | Status | Evidence |
|---|---|---|---|---|---|
| DC-001 | Shared foundation | B (with SM continuation) | [#2](https://github.com/Project-SENG/plan_Pal_APP/pull/2), #3 | main; live model gate simulated only | [CI verification](../evidence/dc001/ci-verification-2026-11-07.md), [verification.json](../evidence/dc001/verification.json) |
| DC-002 | Domain and API contract | B → A | `arda-dc-002-integration` | main | [handoff](../evidence/dc002/handoff.md), [api.yaml](../architecture/api.yaml) |
| DC-003 | Managed identity | B → A | [#5](https://github.com/Project-SENG/plan_Pal_APP/pull/5) | main | [identity contract](../architecture/dc003-identity-contract.md) |
| DC-004 | Design tokens and components | A | [#6](https://github.com/Project-SENG/plan_Pal_APP/pull/6) | main | [handoff](../evidence/dc004/handoff.md), [tokens.json](../design/tokens.json) |
| DC-005 | Screen specification and flow map | A (branch name) | [#7](https://github.com/Project-SENG/plan_Pal_APP/pull/7) | main | [screen-spec.md](../design/screen-spec.md), [screen-flows.md](../design/screen-flows.md) |
| DC-006 | Responsive application shell | A (branch name) | [#8](https://github.com/Project-SENG/plan_Pal_APP/pull/8), [#11](https://github.com/Project-SENG/plan_Pal_APP/pull/11) | main | commit history (no handoff file) |
| DC-007 | Profile and planning context | B → A | [#9](https://github.com/Project-SENG/plan_Pal_APP/pull/9) | main | [handoff](../evidence/dc007/handoff.md) |
| DC-008 | Tasks and private lists | B → A | [#10](https://github.com/Project-SENG/plan_Pal_APP/pull/10) | main | [handoff](../evidence/dc008/handoff.md) |
| DC-009 | Classification adapter | C → B | [#12](https://github.com/Project-SENG/plan_Pal_APP/pull/12) | main (handoff only on the feature branch) | [classification.md](../architecture/classification.md), [handoff (feature branch)](https://github.com/Project-SENG/plan_Pal_APP/blob/feature/dc-009-classification-adapter/docs/evidence/dc009/handoff.md) |
| DC-010 | Eisenhower classifier | C → B | [#14](https://github.com/Project-SENG/plan_Pal_APP/pull/14) | main (3 review rounds) | [handoff](../evidence/dc010/handoff.md) |
| DC-011 | Clarification, override, refresh | C → B | [#16](https://github.com/Project-SENG/plan_Pal_APP/pull/16) | main | [handoff](../evidence/dc011/handoff.md) |
| DC-012 | Task capture and detail | A → C | `arda-dc-012` | main | [handoff](../evidence/dc012/handoff.md) |
| DC-013 | Live priority matrix | A → C | [#17](https://github.com/Project-SENG/plan_Pal_APP/pull/17) | main | [README](../evidence/dc013/README.md) |
| DC-014 | Availability and time normalization | B → A | [#18](https://github.com/Project-SENG/plan_Pal_APP/pull/18) | main | [handoff](../evidence/dc014/handoff.md) |
| DC-015 | Transactional manual scheduling | B → A | [#19](https://github.com/Project-SENG/plan_Pal_APP/pull/19) | main | [handoff](../evidence/dc015/handoff.md) |
| DC-016 | Automatic planning engine | B → A | [#20](https://github.com/Project-SENG/plan_Pal_APP/pull/20) | main | [handoff](../evidence/dc016/handoff.md) |
| DC-017 | Atomic plan application | B → A | [#21](https://github.com/Project-SENG/plan_Pal_APP/pull/21) | main | [handoff](../evidence/dc017/handoff.md) |
| DC-018 | Manual weekly planner | A → C | [#22](https://github.com/Project-SENG/plan_Pal_APP/pull/22) | main (C review follow-up recorded) | [handoff](../evidence/dc018/handoff.md) |
| DC-019 | Automatic plan review | A → C | [#23](https://github.com/Project-SENG/plan_Pal_APP/pull/23), [#24](https://github.com/Project-SENG/plan_Pal_APP/pull/24) | main | [handoff](../evidence/dc019/handoff.md) |
| DC-020 | Voice capture and transcription | C → B | [#26](https://github.com/Project-SENG/plan_Pal_APP/pull/26) | main; live provider and real device pending | [handoff](../evidence/dc020/handoff.md), [device checklist](../evidence/dc020/live-device-checklist.md) |
| DC-021 | Typed and spoken intent drafts | C → B | [#25](https://github.com/Project-SENG/plan_Pal_APP/pull/25) | main; live model not run | [handoff](../evidence/dc021/handoff.md) |
| DC-022 | Confirmed command execution | B → A | `arda-dc-022` | main | [handoff](../evidence/dc022/handoff.md) |
| DC-023 | Voice and typed command UI | A → C | [#28](https://github.com/Project-SENG/plan_Pal_APP/pull/28) | main | [handoff](../evidence/dc023/handoff.md) |
| DC-024 | Today and searchable workspace | A → C | [#30](https://github.com/Project-SENG/plan_Pal_APP/pull/30) | main | [handoff](../evidence/dc024/handoff.md) |
| DC-025 | Live intelligence and voice evaluation | C → B | [#31](https://github.com/Project-SENG/plan_Pal_APP/pull/31), [#39](https://github.com/Project-SENG/plan_Pal_APP/pull/39) | main; **both gates NOT RUN** | [handoff](../evidence/dc025/handoff.md), [report](../evaluation/dc025-report.md) |
| DC-026 | Planner invariant and race verification | B → A | [#32](https://github.com/Project-SENG/plan_Pal_APP/pull/32), [#35](https://github.com/Project-SENG/plan_Pal_APP/pull/35), [#38](https://github.com/Project-SENG/plan_Pal_APP/pull/38) | main | [handoff](../evidence/dc026/handoff.md) |
| DC-027 | Complete end-to-end verification | not recorded | [#41](https://github.com/Project-SENG/plan_Pal_APP/pull/41) | main (CI run #197: 90 e2e passed) | [handoff](../evidence/dc027/handoff.md), [defect register](../evidence/dc027/defect-register.md) |
| DC-028 | Visual and accessibility acceptance | A → C | [#34](https://github.com/Project-SENG/plan_Pal_APP/pull/34), [#42](https://github.com/Project-SENG/plan_Pal_APP/pull/42) | main; **PO feedback missing** | [handoff](../evidence/dc028/handoff.md), [acceptance record](../design/acceptance/README.md) |
| DC-029 | Privacy, provider limits, access hardening | B → A | [#33](https://github.com/Project-SENG/plan_Pal_APP/pull/33) into a stacked branch | open branch | [handoff (arda-dc-029)](https://github.com/Project-SENG/plan_Pal_APP/blob/arda-dc-029/docs/evidence/dc029/handoff.md) |
| DC-030 | Staging setup, backup and runbook | C (branch name) | [#36](https://github.com/Project-SENG/plan_Pal_APP/pull/36) | main; **no staging deployment** | [runbook](../runbooks/staging.md), [script test](../evidence/dc030/scripts-local-test.md) |
| DC-031 | Release reliability and quality report | B → A | `arda-dc-031` (PR #44) | open branch; **release BLOCKED** | [release-quality report](https://github.com/Project-SENG/plan_Pal_APP/blob/arda-dc-031/docs/evidence/dc031/release-quality-report.md), [defect decisions](https://github.com/Project-SENG/plan_Pal_APP/blob/arda-dc-031/docs/evidence/dc031/defect-register.md) |
| DC-032 | Usability and help | A → C | `ahmet-dc-032` | open branch; **usability sessions NOT RUN** | [handoff (ahmet-dc-032)](https://github.com/Project-SENG/plan_Pal_APP/blob/ahmet-dc-032/docs/evidence/dc032/handoff.md) |
| DC-035 | Native application foundation | A → C | `arda-dc-035` | open branch | [handoff (arda-dc-035)](https://github.com/Project-SENG/plan_Pal_APP/blob/arda-dc-035/docs/evidence/dc035/handoff.md) |
| DC-036 | Native identity and recovery | B → A | `arda-dc-036` (PR #40) | open branch | [handoff (arda-dc-036)](https://github.com/Project-SENG/plan_Pal_APP/blob/arda-dc-036/docs/evidence/dc036/handoff.md) |
| DC-037 | Native core screens (tests on branch) | not recorded | `m-dc-037` | open branch, no handoff file | branch only |
| DC-038 | Native audio recording | C | `c-dc-038` | open branch, no handoff file | branch only |
| DC-040 | Account erasure and public request | B → A | `arda-dc-040` | open branch | [handoff (arda-dc-040)](https://github.com/Project-SENG/plan_Pal_APP/blob/arda-dc-040/docs/evidence/dc040/handoff.md) |
| DC-041 | AI consent and SDK privacy manifest | B → A | `arda-dc-041` | open branch | [handoff (arda-dc-041)](https://github.com/Project-SENG/plan_Pal_APP/blob/arda-dc-041/docs/evidence/dc041/handoff.md) |

No repository trace was found for DC-034, DC-039 or anything after DC-041. The backlog has 74 tasks (E1.2).

## E3. Quality and release gates

| ID | Evidence | What it shows |
|---|---|---|
| E3.1 | [DC-031 release-quality report](https://github.com/Project-SENG/plan_Pal_APP/blob/arda-dc-031/docs/evidence/dc031/release-quality-report.md) (open branch) | Section 12 release decision: **BLOCKED**, 16 Dec 2026. Automated results at `7a1d7db`: 757 unit, 319 integration, 182 DB-suite tests, 39 contract DB checks, 90 e2e passed. Planner gate PASS. Classification, voice, visual/usability and staging operations gates block. |
| E3.2 | [DC-031 performance sample](https://github.com/Project-SENG/plan_Pal_APP/blob/arda-dc-031/docs/evidence/dc031/performance-sample.md) (open branch) | Local only: worst API p95 27.2 ms, worst UI interaction p95 73.7 ms. Not measured on staging. |
| E3.3 | [DC-031 defect decisions](https://github.com/Project-SENG/plan_Pal_APP/blob/arda-dc-031/docs/evidence/dc031/defect-register.md) (open branch) | No critical defect found in tested scope. D31-01/02 fixed. D31-07 blocks release. I-01 to I-11 inherited. |
| E3.4 | [DC-027 defect register](../evidence/dc027/defect-register.md) | End-to-end findings D-01 to D-10. |
| E3.5 | [DC-025 report](../evaluation/dc025-report.md), [label reachability](../evaluation/dc025-label-reachability.md) | Classification and voice gates NOT RUN. With the current labels, 37/60 are reachable, so the classification gate cannot pass. |
| E3.6 | [DC-028 acceptance record](../design/acceptance/README.md), [PO review page](../design/acceptance/po-review.md) | 192 view checks, 0 audit issues (web). PO review page is empty. |
| E3.7 | [DC-032 handoff](https://github.com/Project-SENG/plan_Pal_APP/blob/ahmet-dc-032/docs/evidence/dc032/handoff.md) (open branch) | Help delivered. The usability test with three people has not run. |
| E3.8 | [Staging runbook](../runbooks/staging.md) | Setup, backup and restore procedure. No deployed URL exists. |

## E4. Process practice visible in the repository

| ID | Evidence | What it shows |
|---|---|---|
| E4.1 | Every handoff in E2 | One branch and one handoff per ticket. Each handoff names the implementer group, the reviewer group, the base commit and the tested commit. |
| E4.2 | [DC-018 review follow-up](../evidence/dc018/handoff.md), [DC-010 review rounds](../evidence/dc010/handoff.md), [DC-020 review fixes](../evidence/dc020/handoff.md) | Cross-group review: findings recorded and answered in the handoff. |
| E4.3 | `verification.json` files, e.g. [DC-024](../evidence/dc024/verification.json) | Commands, exit codes, logs and tested commit per ticket. |
| E4.4 | [CI workflow](../../.github/workflows/ci.yml) | Automated build, lint, typecheck, unit, DB and e2e suites on every push. |
| E4.5 | Git history (`git log --all`), summarized in [the report §4.3](final-report.md#43-actual-delivery-from-repository-history) | Actual commit and merge dates per week. |

## E5. Live demo

There is **no live demo URL**. No staging deployment exists (DC-030, DC-031 I-05). The outcome can be shown locally with the commands in the [README](../../README.md) and `npm run test:e2e` (the DC-027 journeys). This must be stated in the presentation; no URL may be implied.

## Missing records (team input required)

These are needed by the ticket and are not in the repository. The report leaves a marked gap for each.

| ID | Record | Where it probably is | Needed for |
|---|---|---|---|
| M1 | Assignment instructions PDF (the one the grader uses) | Course page | Instruction-to-evidence mapping (report §1) |
| M2 | Blueprint Sections 3–8 and the global handoff field list | Team drive | Checking the report against the contract |
| M3 | Product backlog export with priorities and estimates | Jira `SCRUM` project | Backlog section, forecast vs actual |
| M4 | Sprint plans: dates, goals, committed tickets | Jira sprints | Sprint section |
| M5 | Daily scrum logs | Team chat or Jira | Daily scrum section |
| M6 | Sprint review notes, including PO feedback | Meeting notes | Review section |
| M7 | Retrospective notes and actions | Meeting notes | Retrospective section |
| M8 | Actual hours per person or per ticket | Jira worklog or timesheet | Forecast vs actual effort |
| M9 | Instructor or PO decision on the feasibility study's scope proposal | Email or meeting notes | Scope section |
