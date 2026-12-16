# Plan Pal: presentation content (8 slides)

**Ticket:** DC-033. The slide order and presenters follow the blueprint's 8-slide outline ([SCRUM-60](https://ostimteknik-team-l4qhdkpe.atlassian.net/browse/SCRUM-60)). This file is slide **content**: on-slide text, speaker notes and evidence. Every figure comes from [final-report.md](final-report.md) and the [evidence index](evidence-index.md).

---

## Slide 1: User problem and complete-product promise

**Presenter:** PO

**On slide**
- Problem: too many tasks and no clear sense of what matters this week
- Plan Pal: type or speak a task → get its Eisenhower quadrant (Q1–Q4) with a reason → get a weekly plan to review before applying
- The promise is one complete release: web plus native, private accounts and live AI

**Speaker notes:** The full blueprint also covers store release, billing, ads and scale. Slide 3 shows how much of that the team could take on.

**Evidence:** report §1, [E1.1], [E1.3]

---

## Slide 2: Team and way of working

**Presenter:** SM

**On slide**
- PO Mohamed Ali · SM Erny · A Ahmet (design and experience) · B Arda (data and scheduling) · C Marie (intelligence, voice, delivery) · Auwal (assigned DC-043, DC-045)
- Every ticket: one owner group, reviewed by another group, with a PR, a handoff and a verification file
- Jira: one project, 83 issues

**Speaker notes:** Be accurate about the Scrum events:
- Jira has **one sprint** (Sprint 0, 29 Oct to 12 Nov) with no goal and no tickets. It was never closed.
- No daily scrum, sprint review or retrospective is recorded.
- What is recorded is 75 progress and review comments in Jira.

If any of those events did happen, show the notes. Otherwise say they were not held.

**Evidence:** report §2, §4.1, §5, [E6.1], [E6.3]

---

## Slide 3: Backlog and product priorities

**Presenter:** PO

**On slide** (all values are forecasts)

| | Hours |
|---|---:|
| Practical capacity, 4 weeks (feasibility study) | 210 |
| 54 DC tickets in Jira (estimates) | 742 |
| Blueprint baseline (feasibility study) | 1,126 |

- Feasibility decision, 7 Nov: **conditional NO-GO** for the full blueprint in 4 weeks
- Proposed core: account → tasks → quadrants → weekly plan → responsive web

**Speaker notes:** No backlog priority field and no story points were used. Say whether the scope proposal was approved (report §1.3, **M9**).

**Evidence:** report §1.2, §1.3, §3, [E1.1], [E6.2]

---

## Slide 4: Progress: forecast versus actual evidence

**Presenter:** C

**On slide**

Chart: commits per ISO week (actual).

| Week | W43 | W44 | W45 | W46 | W47 | W48 | W49 | W50 | W51* |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| Commits | 1 | 0 | 19 | 3 | 0 | 6 | 27 | 56 | 167 |

\*W51 covers 14–17 Dec, counted at 01:00 on 17 Dec (snapshot time).

| | Forecast (Jira estimates) | Actual |
|---|---:|---|
| 29 tickets merged to `main` | 332 h | hours not logged |
| 10 tickets on open branches | 166 h | hours not logged |
| 2 tickets in review (DC-033, DC-034) | 22 h | hours not logged |
| 13 tickets with no repository trace | 222 h | 0 |

- Forecast window: 4 weeks. Actual: about 8 weeks (23 Oct to 17 Dec, at snapshot time).
- Jira status lags behind the code: 19 merged tickets are not marked Done.

**Evidence:** report §4.2–§4.4, [E4.5], [E6.2]

---

## Slide 5: Real demo: capture → quadrant → automatic plan

**Presenter:** A

**On slide**
- Live: sign in → add a task → set its priority on the Matrix → add availability → generate a plan → review → apply → move a block → reload
- A typed command, e.g. "add …", previewed and confirmed

**Speaker notes:**
- There is **no live URL**. Run the app locally, or play a recording of the DC-027 manual journey.
- Set the quadrant **by hand**. Automatic classification is not connected to the API server, and there is no funded AI key.
- Voice runs only with a stand-in. Don't present it as live speech recognition.

**Evidence:** report §6, §7, §11.5, [E2] DC-027, [E3.7], [E5]

---

## Slide 6: Correctness, data isolation and useful test evidence

**Presenter:** B

**On slide** (actual results, DC-031 at `7a1d7db`)

| Suite | Passed |
|---|---:|
| Unit | 757 |
| Integration | 319 |
| Database suites | 182 |
| Contract DB checks | 39 |
| End-to-end (browser) | 90 (2 skipped) |

- Another account's data is refused on every route (identity 35, security 5, e2e isolation)
- Concurrent planner writes can't both commit (planner-race 40); apply is atomic (21)
- Local p95: API 27.2 ms (target 800), UI 73.7 ms (target 200)

**Speaker notes:** All of these were measured locally and in CI, not on staging. DC-031 is still on an open branch.

**Evidence:** report §8, §11.3, [E3.1], [E3.2]

---

## Slide 7: User outcomes, classification and voice results, limitations

**Presenter:** CR + PO

**On slide: release BLOCKED (16 Dec)**

| Gate | Status |
|---|---|
| Planner | PASS |
| Classification | NOT RUN (only 37 of 60 labels reachable with the current code) |
| Voice | NOT RUN (no funded key, no 24 real spoken commands) |
| Visual and usability | NOT ACCEPTED (PO feedback and 3 observed users missing) |
| Operations | PARTIAL (no staging) |

- Native apps, privacy, erasure, consent, help and infrastructure code: on open branches
- Store, scale, billing and ads: not started

**Speaker notes:** No Customer Representative is named in the records (**M10**). Present a NOT RUN gate as not run, never as nearly passed.

**Evidence:** report §7, §8, §9, §11.1, §11.4, [E3.1], [E3.5], [E3.7]

---

## Slide 8: Lessons learned and handoff

**Presenter:** SM

**On slide**
- Lessons: **TEAM INPUT REQUIRED (M7).** Take them from a real retrospective. Facts it can use:
  - the empty sprint
  - the late commit peak
  - Jira out of step with the code
  - gates that need funding or people
- Handoff, from the defect records:
  1. Merge the open branches to `main` and tag a candidate
  2. Get PO/CR to freeze labels and review the screens
  3. Get a funded key, then run the classification and voice gates
  4. Deploy to staging; rerun the operations and performance checks
  5. Run the 3-person usability test; finish DC-034 (owner handoff)

**Evidence:** report §10.2, §11.4, §11.5, [E3.3], [E6.2]
