# Plan Pal: presentation content (8 slides)

**Ticket:** DC-033. This file is slide **content**: on-slide text, speaker notes and evidence for each slide. Every figure comes from [final-report.md](final-report.md) and the [evidence index](evidence-index.md).

**Check the slide order.** The assignment PDF (M1) is not in the repository, so it may prescribe a different order or set of slides. Reorder these to match it.

Slides 3 and 8 depend on Scrum records that are not in the repository. They stay marked until those records are supplied.

---

## Slide 1: Plan Pal: what we set out to build

**On slide**
- Capture tasks by typing or speaking
- Sort them into Eisenhower quadrants Q1–Q4, with reasons and clarifying questions
- Propose a weekly schedule the user reviews before applying
- Team: Scrum Master, Product Owner, three development groups (A, B, C), reviews across groups

**Speaker notes:** The blueprint also asks for native apps, billing, ads and large-scale operations. Slide 2 shows why we did not promise all of that.

**Evidence:** report §2, [E1.1], [E1.3]

---

## Slide 2: Scope: forecast vs blueprint

**On slide** (all values are forecasts)

| | Hours |
|---|---:|
| Practical capacity, 4 weeks | 210 |
| Blueprint baseline | 1,126 |
| With 25% reserve | 1,408 |

- Feasibility decision, 7 Nov: **conditional NO-GO** for the full blueprint
- Proposed core: account → tasks → quadrants → weekly plan → responsive web, with tests and Scrum evidence

**Speaker notes:** Say whether the scope proposal was approved, by whom and when. **TEAM INPUT REQUIRED (M9).** If it was never approved, say so.

**Evidence:** report §3, [E1.1]

---

## Slide 3: How we ran Scrum

**On slide**
- Backlog: 74 tickets in Jira (`SCRUM`), each with one outcome and acceptance criteria
- Sprints: **TEAM INPUT REQUIRED (M4)**: number, dates, goals
- Daily scrum, review, retrospective: **TEAM INPUT REQUIRED (M5–M7)**: how often they were held, with links
- Visible practice: one branch and one handoff per ticket; review by another group; `verification.json` per ticket; CI on every push

**Speaker notes:** Only describe meetings that have records. If an event was not held, say so.

**Evidence:** report §4.1, §4.2, §4.5, [E1.4], [E4.1]–[E4.4]

---

## Slide 4: What actually happened (repository actuals)

**On slide**

Chart: commits per ISO week, from report §4.3.

| Week | W43 | W45 | W46 | W47 | W48 | W49 | W50 | W51* |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| Commits | 1 | 19 | 3 | 0 | 6 | 27 | 56 | 155 |

\*W51 covers 14–16 Dec only.

- Forecast window: 4 weeks. Repository record: 23 Oct to 16 Dec, about 8 weeks.
- 29 tickets merged to `main`; 9 still on open branches.

**Speaker notes:** Commits measure activity, not effort. Actual hours need the Jira worklog (**M8**). The reasons behind the late peak come from the retrospective, not from this chart.

**Evidence:** report §4.3, §4.4, [E4.5]

---

## Slide 5: Product outcomes

**On slide**
- ✅ Private accounts and tasks: isolation tested on every resource
- ✅ Weekly planner: generate, review, apply atomically (**planner gate PASS**)
- ✅ Typed and spoken commands with a review step (provider stand-ins)
- ✅ Responsive web: 192 view checks, 0 audit issues
- ⚠️ Automatic classification: built, but the live gate was not run and it isn't connected to the API server
- ⏳ Native apps, privacy and erasure, help: on open branches
- ❌ Billing, ads, institutional licensing: not started

**Demo:** there is no live URL. Show the local app, or a recording of the DC-027 manual journey (sign in → capture → prioritise → plan → apply → move → reload). Say clearly that it runs locally.

**Evidence:** report §6, [E2], [E3.1], [E3.6], [E5]

---

## Slide 6: Quality evidence

**On slide** (actual results, DC-031 at `7a1d7db`)

| Suite | Passed |
|---|---:|
| Unit | 757 |
| Integration | 319 |
| Database suites | 182 |
| Contract DB checks | 39 |
| End-to-end (browser) | 90 |

- Local performance: API p95 27.2 ms (target 800), UI p95 73.7 ms (target 200)
- Defects found and fixed in verification, each with a regression test (e.g. D31-01, D31-02)

**Speaker notes:** All of these were measured on a local machine and in CI, not on staging. The DC-031 branch was not yet merged when these results were recorded.

**Evidence:** report §7.1, [E3.1]–[E3.3]

---

## Slide 7: Release decision and unresolved issues

**On slide: release BLOCKED (16 Dec)**

| Gate | Status |
|---|---|
| Planner | PASS |
| Classification | NOT RUN |
| Voice | NOT RUN |
| Visual and usability | NOT ACCEPTED |
| Operations | PARTIAL (no staging) |

Main blockers:
- no funded AI key
- no real speakers or devices
- PO/CR approvals missing
- no server
- work still on branches

**Speaker notes:** Name the owner of each blocker (report §7.3). Don't present a NOT RUN gate as nearly passed.

**Evidence:** report §7.2, §7.3, [E3.1], [E3.3], [E3.5]

---

## Slide 8: Retrospective and next steps

**On slide**
- What went well: **TEAM INPUT REQUIRED (M7)**
- What we would change: **TEAM INPUT REQUIRED (M7)**
- Next steps (from the defect records):
  1. Merge the open branches to `main` and tag a candidate
  2. Get PO/CR to freeze labels and review the screens
  3. Get a funded key, then run the classification and voice gates
  4. Deploy to staging and rerun the operations and performance checks
  5. Run the 3-person usability test

**Evidence:** report §5, §7.3, [E3.3]
