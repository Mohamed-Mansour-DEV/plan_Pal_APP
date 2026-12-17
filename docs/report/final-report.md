# Plan Pal: Scrum report

**Ticket:** DC-033 ([SCRUM-38](https://ostimteknik-team-l4qhdkpe.atlassian.net/browse/SCRUM-38)) · Owner C · Reviewer B
**Structure:** follows the blueprint's final report outline ([SCRUM-59](https://ostimteknik-team-l4qhdkpe.atlassian.net/browse/SCRUM-59)), sections 1–12.
**Evidence baseline:**
- `main` at `72649c3`, 16 December 2026
- open branches where marked
- a Jira snapshot taken 17 Dec 2026 00:55 (+03:00): [jira-snapshot.json](../evidence/dc033/jira-snapshot.json)
- a GitHub pull-request list read 17 Dec 2026 01:00 (+03:00): [pr-list.json](../evidence/dc033/pr-list.json)
- branch tips at the same time: [baseline-refs.txt](../evidence/dc033/baseline-refs.txt) (this ticket's own branches excluded)

Every claim cites the [evidence index](evidence-index.md) as `[E…]`.

**Rules this report follows**

1. **Forecast vs actual.** A *forecast* is a number written before or during the work, such as an estimate or a capacity assumption. An *actual* is read from a record of what happened. Each figure says which it is.
2. **No invented events.** A Scrum event with no record is reported as **no record**. It is never described.
3. **No gate passed by default.** A gate that was not run is reported as NOT RUN.
4. **Recorded results only.** Results come from recorded logs, verification files, git and Jira. No product test was re-run for this report (§11.4).

**Still needed (TEAM INPUT REQUIRED):** the assignment PDF wording (M1, §0); any sprint, review or retrospective records kept outside Jira (M4–M7; §4, §5, §10); the scope decision (M9, §1.3). Missing records are listed in the [evidence index](evidence-index.md#missing-records-team-input-required).

---

## 0. Assignment instruction mapping

The PDF itself is not in the repository or Jira (M1). The blueprint's §13 card ([SCRUM-53](https://ostimteknik-team-l4qhdkpe.atlassian.net/browse/SCRUM-53)) summarizes what it requires. That summary is the basis of this table [E6.5]. Check each row against the PDF wording before submission.

| Required by the source instructions (via SCRUM-53) | Answered in | State of the evidence |
|---|---|---|
| Team formation | §2 | Recorded: 5 Jira members, PO named, groups A/B/C. Customer Representative not named. |
| Jira setup | §3, §4.1 | Recorded: project `SCRUM`, 83 issues, board, workflow |
| Sprint Planning | §4.1 | **Weak:** one sprint created with no goal and no issues |
| Developer execution | §4.2, §6–§9 | Recorded: git, PRs, handoffs, Jira comments, CI |
| PO/CR review | §10.1 | **No record** of a PO/CR sprint review. Ticket-level code reviews are recorded. |
| Retrospective | §10.2 | **No record** |
| Report | this file | Draft |
| Presentation | [presentation.md](presentation.md) | Draft content, 8 slides per [SCRUM-60](https://ostimteknik-team-l4qhdkpe.atlassian.net/browse/SCRUM-60) |

---

## 1. Vision, problem and complete product scope

### 1.1 Problem and vision

Plan Pal is an AI-assisted task manager [E1.1, E1.3]:

- A user captures tasks by typing or speaking.
- The app sorts each task into an Eisenhower quadrant (Q1–Q4) with an explanation and clarifying questions.
- It proposes a weekly schedule that the user reviews before applying.

### 1.2 Complete scope and forecasts

The blueprint asks for one complete release: web and native iOS/Android, subscriptions, advertising, institutional licensing, store-ready builds, operations and a measured scale path [E1.1, E6.4]. The estimates come from three sources, all forecasts:

| Source | Scope | Forecast |
|---|---|---:|
| Feasibility study, 7 Nov 2026 [E1.1] | Blueprint baseline | 1,126 h (1,408 h with 25% reserve) |
| Jira ticket estimates (description text, DC-001 to DC-054) [E6.2] | 54 DC tickets | 742 h |
| Jira "Historical core-only workload summary" [E6.4] | Earlier core-only subtotal | 378 h (A 122, B 134, C 122) |
| Feasibility study practical capacity, 4 weeks [E1.1] | 5 part-time students | 210 h |

The three estimates differ in scope and date. They are shown side by side and not reconciled.

### 1.3 Scope decision

The feasibility study's decision was a **conditional NO-GO** for the full blueprint within four part-time weeks. It recommended a coursework release built around one vertical slice: account → tasks → Q1–Q4 → weekly plan → responsive web, with tests and Scrum evidence [E1.1].

**TEAM INPUT REQUIRED (M9):** the study's approval table (instructor, PO, team) is empty. State whether a scope decision was made, by whom and when. If none was made, write "none".

---

## 2. Team and responsibilities

| Person | Recorded role | Source |
|---|---|---|
| Erny Nevers Nzaramba Juru | Scrum Master; Jira assignee of DC-001 | [E1.1], [E6.2] |
| Mohamed Ali | Product Owner | [E1.1] |
| Ahmet Konyar | Engineer A (design and product experience); GitHub reviewer `boostrapper-ui` for Group A | [E6.2], [E6.3] |
| Arda Fuat Gürel | Engineer B (data, scheduling, correctness) | [E6.2] |
| Marie Wido Guilavogui | Engineer C (intelligence, voice, integration, delivery) | [E6.2] |
| Auwal Ibrahim Salisu | Jira assignee of DC-043 and DC-045. Both are To Do. | [E6.2] |
| Customer Representative | **Not named in any record** | [E6.5] team record template |

Working agreement visible in the records:

- Each DC ticket has an owner group and a reviewer from a different group (A↔C, B↔A, C↔B) [E6.2].
- Reviews are posted on the PR and summarized in Jira [E6.3].

The team record card ([SCRUM-54](https://ostimteknik-team-l4qhdkpe.atlassian.net/browse/SCRUM-54)) is still an unfilled template.

---

## 3. Product Backlog and prioritization

Actual state of the Jira project on 16 Dec 2026 [E6.1, E6.2]:

| Item | Actual |
|---|---|
| Issues in project `SCRUM` | 83 |
| DC tickets | DC-001 to DC-054, all present (54). DC-005 has two cards: SCRUM-10 carries DC-006's text, SCRUM-11 has the correct DC-005 text. |
| Other cards | 28 cards copied from blueprint text: workload, workflow, handoff template, Section 12 gates, Section 13 report templates, Sections 14–17 risks and native/scale |
| Fields per DC ticket | Owner, reviewer, estimate, dependencies, outcome, acceptance and deliverables, all in the description text |
| Story points, Jira estimates, logged time | **None set on any issue** |
| Priority order | **No priority recorded** beyond ticket numbering. The source review notes that numbering is not delivery order [E1.2]. |

The advisor slide counts **74 tasks** [E1.2]. Jira holds 54 DC tickets [E6.2]. The records do not explain the difference.

---

## 4. Internal Sprint Plans and actual progress

### 4.1 Sprint plans (actual Jira state) [E6.1]

| Sprint | State on 16 Dec | Dates | Goal | Issues in sprint |
|---|---|---|---|---:|
| SCRUM Sprint 0 | **active, never closed** | 29 Oct to 12 Nov 2026 (planned end) | none | 0 |
| SCRUM Sprint 1 | future, never started | — | none | 0 |

No other sprint plan is recorded. The blueprint asks for each internal sprint to have planning, a goal, a Daily Scrum, a PO/CR review and a retrospective [E6.4]. Jira shows none of this beyond Sprint 0 itself.

**TEAM INPUT REQUIRED (M4):** if sprint plans exist outside Jira (notes, chat), attach them and add them here. Otherwise this section stands as written.

### 4.2 Actual progress from repository history [E4.5]

Counts are at snapshot time (17 Dec 2026, 01:00 +03:00) and change as the team pushes.

These figures count commits and merges, not effort.

| ISO week | Dates | Commits, all branches | Changes merged to `main` | Reached `main` | Jira comments |
|---|---|---:|---:|---|---:|
| W43 | 19–25 Oct | 1 | 1 | Repository created | 0 |
| W44 | 26 Oct–1 Nov | 0 | 0 | — | 2 |
| W45 | 2–8 Nov | 19 | 1 | DC-001 (PR [#2](https://github.com/Project-SENG/plan_Pal_APP/pull/2)) | 8 |
| W46 | 9–15 Nov | 3 | 0 | DC-003 PR [#5](https://github.com/Project-SENG/plan_Pal_APP/pull/5) merged to its branch | 3 |
| W47 | 16–22 Nov | 0 | 0 | — | 0 |
| W48 | 23–29 Nov | 6 | 0 | — | 3 |
| W49 | 30 Nov–6 Dec | 27 | 7 | DC-004 to DC-009 | 8 |
| W50 | 7–13 Dec | 56 | 6 | DC-010, 011, 013 to 016 | 22 |
| W51 | 14–17 Dec | 167 | 9 | DC-017 to DC-028, DC-030 | 29 |

Observations from these figures only:

- At snapshot time (17 Dec, 01:00), 167 of 279 commits (60%) fall in W51, the last four days.
- At snapshot time, ten ticket branches are still open: DC-029, DC-031, DC-032, DC-035 to DC-038, DC-040, DC-041 and DC-044. DC-033 and DC-034 (this work) are in review.

### 4.3 Forecast vs actual

| Item | Forecast | Actual | Source |
|---|---|---|---|
| Delivery window | 4 weeks | 23 Oct to 17 Dec 2026 in the repository (at snapshot time), about 8 weeks | [E1.1], [E4.5] |
| Capacity | 210 practical hours | **Not recorded** (no worklogs in Jira) | [E1.1], [E6.1] |
| Effort on merged tickets (29) | 332 h by Jira estimates | **Not recorded** | [E6.2] |
| Effort on open-branch tickets (10) | 166 h | **Not recorded** | [E6.2] |
| DC-033 and DC-034 (in review) | 22 h | **Not recorded** | [E6.2] |
| Tickets with no repository trace (13: DC-039, DC-042, DC-043, DC-045 to DC-054) | 222 h | 0 | [E6.2], [E2] |
| Merged forecast by owner group | A 114 h, B 114 h, C 104 h | **Not recorded** | [E6.2] |

### 4.4 Jira status vs repository state [E6.2], [E2]

Jira was not kept in step with the code:

- **19 tickets** merged to `main` are not Done in Jira. Examples: DC-001 to DC-004 are "ready"; DC-012, DC-018, DC-024 and DC-028 are "To Do".
- **DC-038** is Done in Jira but only on an open branch.
- The workflow differs from the blueprint's (Backlog → Ready → In Progress → Review → Verification → Done) [E6.4]. Its statuses are To Do, "ready", and a status named "Backlog" that counts as Done.

---

## 5. Daily Logs and adaptations

**Daily scrum logs: no record.** The Daily log card ([SCRUM-56](https://ostimteknik-team-l4qhdkpe.atlassian.net/browse/SCRUM-56)) is still the empty template [E6.5].

**TEAM INPUT REQUIRED (M5):** attach any daily logs kept elsewhere.

What does exist are asynchronous progress and review notes in Jira: **75 comments on 32 issues**, 30 Oct to 16 Dec 2026, and 61 of them concern reviews [E6.3]. They are dated records of work, not meetings.

Adaptations recorded in those notes and in handoffs:

| Date | Adaptation | Evidence |
|---|---|---|
| 7 Nov | Feasibility study presented; full blueprint judged not feasible in 4 weeks | [E1.1] |
| 7 Dec | C started DC-010 before DC-014 merged, using a mock availability format agreed with B. The real integration test was deferred to after DC-014. | [E6.3] SCRUM-17, [E2] DC-010 |
| 14–15 Dec | DC-018/DC-019 reviewed by C, who asked for proof against the real API. A added live e2e specs and screenshots before approval. | [E6.3] SCRUM-24, SCRUM-25, [E4.2] |
| 15 Dec | PR [#23](https://github.com/Project-SENG/plan_Pal_APP/pull/23) (DC-019) was merged into the DC-018 branch instead of `main`, then corrected | [E6.3] SCRUM-25 |
| 16 Dec | Stacked branches used to keep dependent work moving. This left work off `main` (release defect I-01). | [E3.3] |

---

## 6. Architecture and connected product journeys

- **Stack:** TypeScript monorepo (npm workspaces) [E7.2]:
  - **Web:** React 19, Vite, React Router, TanStack Query
  - **API:** Fastify 5 with PostgreSQL
  - **Identity:** Supabase-managed
  - **Contract:** one machine-readable contract (`docs/architecture/api.yaml`, 35 operations)
- **Native (open branches):** one React Native / Expo project for iOS and Android (DC-035), with native identity (DC-036), screens (DC-037) and audio (DC-038) [E2].
- **Connected journeys:** proven end to end on the built API and a real PostgreSQL by DC-027, all green in CI run #197 [E2]:
  1. **Manual journey:** sign in → set context → capture → prioritise → plan preview → apply → move a block → reload → sign out and back in
  2. **Isolation:** another account's data is refused on every route
  3. **Voice journey:** fake microphone → transcript → task → prioritise → schedule

---

## 7. Contextual classification policy and measured evaluation

**Design** [E7.1]:

1. The DC-009 adapter turns a task into evidence (goal matches, deadlines, flags). Every value is checked against the exact words of the task.
2. A deterministic policy (DC-010) maps that evidence to important/urgent and a quadrant.
3. Clarification, user override and refresh follow (DC-011).
4. Manual prioritisation works without AI [E2].

**Measured evaluation: NOT RUN** [E3.5]:

- **Labels:** 60 synthetic cases (20 development, 40 holdout) are not frozen. PO/CR approval is missing.
- **Holdout run:** none, because there was no funded key.
- **Reachability:** with the shipped code and current labels, only 37 of 60 labels are reachable, so **the gate cannot pass whatever the model**. Holdout clear cases: 15 of 32.
- **Connection:** DC-032 reports that automatic classification is not connected to the API server, so users can't see its explanations in the app (finding W3) [E3.7].

---

## 8. Scheduling and voice evidence

**Scheduling: planner gate PASS** [E3.1]:

- Availability, manual blocks, a deterministic plan proposal and atomic apply (DC-014 to DC-019)
- Invariants and race tests (DC-026)
- Suite results: planner-db 7, planner-race-db 40, apply-db 21, schedule-db 7

**Voice: gate NOT RUN** [E3.5]:

- Recording (30-second limit), transcription, intent drafts and confirmed execution all work against provider stand-ins (DC-020 to DC-023).
- No funded provider key.
- No recording of the 24 real spoken commands.
- No real-device result [E2] DC-020.

---

## 9. Visual design and usability evidence

**Design:** design tokens, component styles, screen specification and flow map (DC-004, DC-005) [E2].

**Web acceptance (DC-028)** [E3.6]:

- 192 view checks at 390, 768 and 1440 px, with 0 audit issues
- 104 focus walks and four keyboard-only flows
- 15 differences from the design boards still need a decision
- **PO feedback page empty**

**Help:** delivered on an open branch (DC-032). The **usability test with three people has not run** [E3.7].

**Open defect:** D31-07 (keyboard focus lost after a Matrix move) blocks release [E3.3].

---

## 10. Sprint Review Reports and Retrospectives

### 10.1 Sprint reviews

**No record of a sprint review with the PO or Customer Representative.**

- The Review report card ([SCRUM-57](https://ostimteknik-team-l4qhdkpe.atlassian.net/browse/SCRUM-57)) is the empty template [E6.5].
- DC-028's PO review page is empty [E3.6].

What is recorded are **ticket-level code reviews between groups** [E6.3]. Examples:

- DC-001: review and re-review of PR [#3](https://github.com/Project-SENG/plan_Pal_APP/pull/3) by B
- DC-009: changes requested, then re-reviewed by B
- DC-010: three rounds by B
- DC-013, DC-018, DC-019: reviewed by C
- DC-014 to DC-017: approved by A
- DC-020: changes requested, then approved by B
- DC-028: approved by B

**TEAM INPUT REQUIRED (M6):** attach any sprint review notes kept elsewhere.

### 10.2 Retrospectives

**No record.** The Retrospective card ([SCRUM-58](https://ostimteknik-team-l4qhdkpe.atlassian.net/browse/SCRUM-58)) is the empty template [E6.5].

**TEAM INPUT REQUIRED (M7):** if the team holds a retrospective, record its date, attendees, what went well, what did not, and one measurable improvement with an owner. Facts it can use:

- the empty sprint (§4.1)
- the late commit peak (§4.2)
- Jira statuses out of step with the code (§4.4)
- the release gates that need people or funding (§11)

---

## 11. Single release result, limitations and operations handoff

### 11.1 Release decision: BLOCKED (16 Dec 2026) [E3.1]

| Gate (Section 12) | Status |
|---|---|
| Functional | Not decided. Live voice and live classification unproven. |
| Classification | **NOT RUN** (§7) |
| Voice | **NOT RUN** (§8) |
| Planner | **PASS** |
| Visual and usability | **NOT ACCEPTED** (§9) |
| Reliability and operations | **PARTIAL.** Local pass; staging NOT MEASURABLE. |

### 11.2 Outcomes by capability

"Delivered" means merged to `main` with automated tests against a real PostgreSQL. It does not mean accepted for release.

| Capability | Tickets | Outcome |
|---|---|---|
| Account and private data | DC-003, 007, 008 | Delivered (web); per-owner isolation tested |
| Task capture, edit, search | DC-008, 012, 024 | Delivered (web) |
| Q1–Q4 classification | DC-009 to 011, 013 | Code delivered; gate NOT RUN; not connected to the API server (§7) |
| Weekly planning | DC-014 to 019, 026 | Delivered; gate PASS |
| Typed and spoken commands | DC-020 to 023 | Delivered with stand-ins; gate NOT RUN |
| Visual design and accessibility (web) | DC-004 to 006, 028 | Delivered; PO feedback missing |
| Help and usability | DC-032 | Open branch; usability NOT RUN |
| Privacy, erasure, AI consent | DC-029, 040, 041 | Open branches |
| Native iOS and Android | DC-035 to 038 | Open branches; no device test |
| Staging and operations | DC-030, 031 | Scripts and runbook delivered; **no deployment** |
| Infrastructure as code | DC-044 | Open branch (PR [#49](https://github.com/Project-SENG/plan_Pal_APP/pull/49)); nothing created in AWS |
| Store, scale, billing, ads, licensing | DC-039, DC-042, DC-043, DC-045 to DC-054 | Not started |

### 11.3 Quality results (actual)

These come from DC-031 at `7a1d7db` on an open branch [E3.1, E3.2]:

- 757 unit tests passed
- 319 integration tests passed
- 182 database-suite tests passed
- 39 contract database checks passed
- 90 e2e tests passed, 2 skipped (final run with one worker). Earlier runs on the same commit with 11 parallel workers had failures that moved between specs: 87 passed and 3 failed (keyboard focus timing, fake-microphone transcript) in one run, 68 passed and 7 failed in another. DC-031 records all runs.

On the local machine, the slowest API operation had a p95 of 27.2 ms against a target of 800 ms, and the slowest UI interaction a p95 of 73.7 ms against 200 ms. Neither was measured on staging.

### 11.4 Unresolved issues [E3.3, E3.4]

| ID | Issue | Class | Owner |
|---|---|---|---|
| I-01 | Work on stacked branches, not on `main` | Blocks release | — |
| I-02 | Classification gate not run; labels not frozen | Blocks release | C |
| I-03 | Voice gate not run; no funded key, no real speakers | Blocks release | C |
| I-04 | Visual and usability gate: PO feedback, 3 observed users | Blocks release | A |
| I-05 | No staging deployment, no HTTPS voice smoke, no rollback rehearsal | Blocks release | C |
| I-06 | Performance not measured on staging | Blocks release | B |
| D31-07 | Keyboard focus lost after a Matrix move | Blocks release | A |
| D31-03 | Task list makes one request per task (106 requests for 100 tasks) | Accepted, proposed | A |
| D31-04 | Request IDs repeat across restarts and instances | Accepted, proposed | B |
| I-07 | A block moved by hand is saved `manual` but not `locked`. Intended? | PO decision pending | PO |
| I-10, I-11 | Limits kept in memory per instance; clock skew between instances not tested | Accepted, single instance | B |

External blockers:
- no funded AI or transcription key
- no physical devices or Apple Developer account
- no server or domain
- missing PO/CR approvals

### 11.5 Operations handoff

- **Exists:** the staging runbook with backup and restore [E3.8], and a local Compose rehearsal that passed [E3.1].
- **Live demo:** there is **no live URL** [E5].
- **Owner handoff:** DC-034 (engineering readiness and owner handoff) is not started [E6.2].

### 11.6 Limits of this report

- **No tests re-run.** No product test was re-run for this report. The DC-033 session had Node 22, and the repository requires 24.21.0. The report's own test ([report.test.mjs](../evidence/dc033/report.test.mjs)) rechecks its figures against git and the Jira snapshot.
- **Activity, not effort.** Commit and comment counts measure activity. Some commits use the shared `Project-SENG` account and are not attributed to people.
- **Jira only.** Confluence could not be read by the connector (403).

---

## 12. Appendix: Jira, PRs, CI, demo and evidence index

- **Evidence index:** [evidence-index.md](evidence-index.md). It lists every ticket with its PRs, branch, status and handoff, and the missing records.
- **Jira snapshot:** [jira-snapshot.json](../evidence/dc033/jira-snapshot.json)
- **CI:** [workflow](../../.github/workflows/ci.yml); DC-027 run #197 [E2]
- **Demo:** local only, using the [README](../../README.md) commands and `npm run test:e2e` [E5]
