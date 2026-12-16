# Plan Pal: Scrum report

**Ticket:** DC-033 · Owner C · Reviewer B
**Status:** DRAFT. The product, quality and delivery sections are complete from repository evidence. The Scrum-ceremony sections (§4.1, §4.2, §5) and the instruction mapping (§1) wait for records that are not in the repository. Each gap is marked **TEAM INPUT REQUIRED**. Nothing in those sections may be filled from memory or estimated.
**Evidence baseline:** `main` at `72649c3` (16 December 2026), plus open branches where marked. Every claim cites an entry in the [evidence index](evidence-index.md) as `[E…]`.

Rules this report follows:

- **Forecast** means a number written before or during the work, such as an estimate or a capacity assumption. **Actual** means a number read from a record of what happened. Each figure is labelled as one or the other.
- A gate that was not run is reported as NOT RUN. It is never reported as passing.
- Results come only from recorded logs and verification files. No test was re-run for this report (see §8).

---

## 1. Assignment instruction mapping

**TEAM INPUT REQUIRED (M1).** The assignment PDF is not in the repository. The [source review](../architecture/source-review.md) lists an instructor PDF (`DOC-20261020-WA0002.pdf`), but only its hash and a two-line summary. Once the PDF is supplied, fill this table with one row per instruction. Every row must point to a section of this report or to an evidence ID.

| Instruction (quote the PDF) | Where it is answered | Evidence | Status |
|---|---|---|---|
| *(to be filled from the PDF)* | | | |

---

## 2. Product and team

### 2.1 Product

Plan Pal is an AI-assisted task manager. A user captures tasks by typing or speaking. The app sorts them into Eisenhower quadrants (Q1–Q4) with an explanation and clarifying questions, then proposes a weekly schedule that the user reviews before applying it [E1.1, E1.3]. The full blueprint also includes:

- native iOS and Android apps
- subscriptions, advertising and institutional licensing
- store-ready releases
- operations at large scale

### 2.2 Team and roles (as recorded)

| Role | Recorded as | Source |
|---|---|---|
| Scrum Master | Erny Nevers Nzaramba Juru | [E1.1] |
| Product Owner | Mohamed Ali | [E1.1] approval table |
| Development groups | A, B and C. Group A handoffs name Ahmet. Group B handoffs name Arda. Group C handoffs name Marie. | handoffs in [E2] |

Each ticket has one implementing group and a reviewer from a different group [E4.1].

**TEAM INPUT REQUIRED:** the full member list with each person's group, if the assignment asks for it.

---

## 3. Scope: forecast and decision

### 3.1 Forecast (feasibility study, 7 Nov 2026) [E1.1]

| Measure | Forecast |
|---|---:|
| Team | 5 part-time students |
| Gross capacity, 4 weeks | 300 h |
| Practical capacity (70% focus) | 210 h |
| Blueprint baseline estimate | 1,126 h |
| Baseline with 25% reserve | 1,408 h |
| Shortfall over 4 weeks | 1,198 h |

The study's decision was a **conditional NO-GO** for the full blueprint within four part-time weeks. It recommended a smaller coursework release built around one vertical slice:

1. account
2. tasks
3. Q1–Q4 classification with a manual fallback
4. availability and weekly plan
5. responsive web
6. automated tests and Scrum/Jira evidence

### 3.2 Scope decision

**TEAM INPUT REQUIRED (M9).** In the feasibility study, the approval table for the instructor, PO and team representative is empty. The report must state whether the coursework scope was approved, by whom and when. If no decision was made, the report must say so.

---

## 4. Scrum process

### 4.1 Product backlog

What the repository shows [E1.2, E1.4]:

- The backlog has **74 tasks**, numbered DC-001 onward, with A/B/C ownership.
- The tasks are tracked in the Jira project `SCRUM`. For example, DC-004 is SCRUM-9, DC-014 is SCRUM-20 and DC-025 is SCRUM-30.
- Each ticket defines a single final outcome, implementation instructions, acceptance criteria and expected deliverables.
- The ticket number is not the delivery order [E1.2].

**TEAM INPUT REQUIRED (M3):** a backlog export with priority, estimate and final status for each item. Use it to fill §4.4.

### 4.2 Sprints and events

**TEAM INPUT REQUIRED (M4–M7).** None of the following are in the repository:

- sprint dates
- sprint goals
- committed tickets
- daily scrum logs
- sprint review notes
- retrospective notes

Fill one block per sprint, from the records only:

```text
Sprint <n>: <start> to <end>
Goal (as written at planning):
Committed (planning): DC-…, DC-…
Done at review (actual):
Not done, and why (actual):
Daily scrums: <count held> — link to log
Review: <date>, attendees, PO feedback (quote) — link
Retrospective: <date>, what went well / what to change / actions with owners — link
```

The ticket forbids inventing meetings. If an event did not happen, record it as **not held**.

### 4.3 Actual delivery from repository history

These figures are actuals, read from `git log` on 16 Dec 2026 [E4.5]. They count commits and merges, not effort.

| ISO week | Dates (Mon–Sun) | Commits, all branches | Changes merged to `main` | What reached `main` |
|---|---|---:|---:|---|
| 2026-W43 | 19–25 Oct | 1 | 1 | Repository created |
| 2026-W45 | 2–8 Nov | 19 | 1 | DC-001 foundation (PR #2) |
| 2026-W46 | 9–15 Nov | 3 | 0 | DC-003 identity merged to its branch (PR #5) |
| 2026-W47 | 16–22 Nov | 0 | 0 | — |
| 2026-W48 | 23–29 Nov | 6 | 0 | — |
| 2026-W49 | 30 Nov–6 Dec | 27 | 7 | DC-004, DC-005, DC-006, DC-007, DC-008, DC-009 |
| 2026-W50 | 7–13 Dec | 56 | 6 | DC-010, DC-011, DC-013, DC-014, DC-015, DC-016 |
| 2026-W51 | 14–16 Dec (to date) | 155 | 9 | DC-017 to DC-028, DC-030 |

Observations from these figures only:

- 155 of 267 commits (58%) fall in the last three days.
- On 16 Dec, nine ticket branches were still open: DC-029, DC-031, DC-032, DC-035 to DC-038, DC-040 and DC-041 [E2].

The figures do not explain why. Any explanation needs the retrospective records (M7).

### 4.4 Forecast vs actual

| Item | Forecast | Actual | Source |
|---|---|---|---|
| Delivery window | 4 weeks (feasibility assumption) | 23 Oct to 16 Dec 2026 in the repository, about 8 weeks | [E1.1], [E4.5] |
| Capacity | 210 practical hours | **TEAM INPUT REQUIRED (M8)** | |
| Effort on delivered tickets | Ticket estimates in the backlog (M3) | **TEAM INPUT REQUIRED (M8)** | |
| Tickets merged to `main` | — | 29 (DC-001 to DC-028, DC-030) | [E2] |
| Tickets on open branches | — | 9 | [E2] |
| Backlog tasks with no repository trace | — | 35 of 74 (not counting DC-033) | [E1.2], [E2] |

### 4.5 Working agreements visible in the repository

These are practices the records show. They are not meeting outcomes.

- **One branch, one handoff per ticket.** Each handoff states the base commit, the tested commit, inputs, behavior, commands and limits [E4.1].
- **Cross-group review with recorded rounds.** For example: DC-010 went through three review rounds by B; DC-020 had 12 review points, all addressed; DC-018's follow-up answered Group C's two blocking points with a new live e2e spec and screenshots [E4.2].
- **Machine-readable verification.** Each `verification.json` records the commands, exit codes, the tested commit and the logs [E4.3].
- **Continuous integration.** Build, lint, typecheck, unit, PostgreSQL and Playwright suites run in CI [E4.4].
- **Stacked pull requests** were used when tickets depended on unmerged work, e.g. DC-019 on DC-018 and DC-021 on DC-020. This created release defect I-01: work sitting on branches instead of `main` [E3.3].

---

## 5. Retrospective and lessons

**TEAM INPUT REQUIRED (M7).** Lessons must come from the team's retrospectives. Two inputs the retrospective may use, both factual:

1. The feasibility forecast said the full blueprint could not fit in four weeks [E1.1]. At the end of the repository record, every release gate that needs live providers, people or a server is still open [E3.1].
2. Most commits came in the last week (§4.3).

---

## 6. Outcomes by core capability

"Delivered" means merged to `main` with automated tests against a real PostgreSQL. It does **not** mean accepted for release; see §7.

| Capability | Tickets | Outcome | Evidence | Still open |
|---|---|---|---|---|
| Account and private data | DC-003, 007, 008 | Delivered (web). Per-owner isolation tested on every resource. | [E2], [E3.1] `test:identity:db` 35 passed | Real Supabase sign-in not verified on a server (I-05) |
| Task capture, edit, complete, search | DC-008, 012, 024 | Delivered (web) | [E2] DC-012, DC-024 | — |
| Q1–Q4 classification, explanation, clarification, override | DC-009, 010, 011, 013 | Code and policy delivered. Manual priority works without AI. | [E2] | Classification gate **NOT RUN** [E3.5]. DC-032 reports that automatic classification is not connected to the API server, so users can't see its explanations (finding W3) [E3.7]. |
| Availability and weekly plan, review before apply | DC-014 to 019, 026 | Delivered. **Planner gate PASS.** | [E3.1] planner-db 7, planner-race-db 40, apply-db 21 | — |
| Typed and spoken commands | DC-020 to 023 | Delivered with provider stand-ins | [E2] | Voice gate **NOT RUN** (no live provider, no 24 real spoken commands) [E3.5] |
| End-to-end journeys | DC-027 | Manual, isolation and voice journeys green in CI run #197 | [E2] DC-027 | Voice journey uses a fake microphone |
| Visual design and accessibility (web) | DC-004 to 006, 028 | 192 view checks, 0 audit issues, 104 focus walks | [E3.6] | PO feedback missing. 15 board differences need a decision. D31-07 keyboard focus [E3.3]. |
| Help and usability | DC-032 | Help delivered (open branch) | [E3.7] | Usability test with 3 people **NOT RUN** |
| Privacy and hardening | DC-029, 040, 041 | Implemented (open branches) | [E2] | Not on `main`. Owner-blocked settings. |
| Native iOS and Android | DC-035 to 038 | Foundation, identity, screens and audio (open branches) | [E2] | No physical device tested. Not on `main`. |
| Staging and operations | DC-030, 031 | Scripts and runbook delivered. Local Compose rehearsal passed. | [E3.8], [E3.1] | **No staging deployment, no live URL** |
| Subscriptions, advertising, institutional licensing | — | Not started (no repository trace) | — | Whole area |

**Live demo:** none exists [E5]. The presentation must demonstrate locally or with recorded evidence.

---

## 7. Quality and release decision

### 7.1 Automated results (actual)

These come from DC-031 at `7a1d7db` on an open branch, recorded 16 Dec 2026 [E3.1]:

- 757 unit tests passed
- 319 integration tests passed
- 182 database-suite tests passed
- 39 contract database checks passed
- 90 e2e tests passed (2 skipped by design)

On the local machine, the slowest API operation had a p95 of 27.2 ms against a target of 800 ms, and the slowest UI interaction a p95 of 73.7 ms against 200 ms [E3.2]. These were not measured on staging.

### 7.2 Release gates (Section 12), as recorded

| Gate | Status | Source |
|---|---|---|
| Functional | Not decided. Live voice and live classification unproven. | [E3.1] |
| Classification | **NOT RUN.** Cannot pass with the current labels (37/60 reachable). | [E3.5] |
| Voice | **NOT RUN** | [E3.5] |
| Planner | **PASS** | [E3.1] |
| Visual and usability | **NOT ACCEPTED** (PO feedback and observed users missing) | [E3.6], [E3.7] |
| Reliability and operations | **PARTIAL.** Local pass; staging NOT MEASURABLE. | [E3.1] |
| **Release decision** | **BLOCKED**, 16 Dec 2026 | [E3.1] |

### 7.3 Unresolved issues

All of these appear in the defect records [E3.3, E3.4]. Owners are as recorded there.

| ID | Issue | Class | Owner |
|---|---|---|---|
| I-01 | Delivered work on stacked branches, not on `main` | Blocks release | — |
| I-02 | Classification gate not run; labels not frozen (PO/CR) | Blocks release | C |
| I-03 | Voice gate not run; no funded key, no real speakers | Blocks release | C |
| I-04 | Visual and usability gate: PO feedback, 3 observed users | Blocks release | A |
| I-05 | No staging deployment, no HTTPS voice smoke, no rollback rehearsal | Blocks release | C |
| I-06 | Performance not measured on staging | Blocks release | B |
| D31-07 | Keyboard focus lost after a Matrix move | Blocks release | A |
| D31-03 | Task list makes one request per task (106 requests for 100 tasks) | Accepted, proposed | A |
| D31-04 | Request IDs repeat across restarts and instances | Accepted, proposed | B |
| I-07 | A block moved by hand is saved `manual` but not `locked`. Intended? | PO decision pending | PO |
| I-10, I-11 | Limits kept in memory per instance; clock skew between instances not tested | Accepted, single instance | B |

External blockers recorded across tickets:

- no funded AI or transcription key
- no physical iOS or Android devices and no Apple Developer account
- no server or domain for staging
- missing PO/CR approvals (labels, screens)

---

## 8. Limits of this report

- **No tests re-run.** No test was re-run for this report. The figures in §7 come from DC-031's recorded run on its open branch. The DC-033 session had Node 22. The repository requires Node 24.21.0, so `npm ci` refused to run.
- **Open branches.** Results recorded on open branches (DC-029, DC-031, DC-032, DC-035 to DC-041) are not on `main` and are not accepted.
- **Activity, not effort.** Commit counts measure repository activity, not hours or individual contribution. Some commits use the shared `Project-SENG` account, so they are not attributed to people here.
- **Missing records.** Every **TEAM INPUT REQUIRED** item is listed in the [evidence index](evidence-index.md#missing-records-team-input-required).
