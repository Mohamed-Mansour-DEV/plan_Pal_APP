# PlanPal Feasibility Study

**Status:** Draft for instructor, Product Owner and team approval  
**Prepared by:** Erny Nevers Nzaramba Juru, Scrum Master  
**Assessment date:** 7 November 2026  
**Source baseline:** Plan Pal Complete Product Delivery Specification v1.0, dated 20 October 2026

## 1. Purpose

This study determines whether the complete PlanPal blueprint can be delivered with the team's current time, skills, funding and access. It does not change the approved product contract. Any reduction, deferral or replacement of a blueprint requirement needs an explicit scope decision from the Product Owner and instructor.

## 2. Product being assessed

PlanPal is an AI-powered task-management product that captures typed and spoken tasks, classifies them with a contextual Eisenhower policy, explains or clarifies its decision, and proposes a feasible weekly schedule. The complete blueprint also requires native iOS and Android clients, a web companion, secure accounts, persistent private data, subscriptions, advertising, institutional licensing, testing, store-ready release candidates, recovery, operations and a measured scale path.

The release contract requires the agreed capabilities to work together as one complete product. Internal Scrum sprints are checkpoints, not permission to silently omit required features.

## 3. Assumptions requiring confirmation

- Team size: five students.
- Availability: approximately three hours per person on a usable evening.
- Planning assumption: five evenings per week and a four-week delivery window.
- Gross capacity: `5 people × 3 hours × 5 evenings × 4 weeks = 300 hours`.
- Practical capacity at a 70% focus factor: approximately **210 hours**. The remaining time covers classes, meetings, reviews, integration, unexpected defects and absence.
- Exact availability must be confirmed through a team capacity survey before sprint commitment.

## 4. Blueprint effort comparison

The current blueprint records at least **1,126 baseline ticket hours** and says this is not a complete current quote. It also requires additional native parity, integration and re-estimation. Applying a 25% midpoint reserve produces approximately **1,408 hours**.

| Measure | Estimated hours |
|---|---:|
| Four-week gross student capacity | 300 |
| Four-week practical capacity | 210 |
| Blueprint explicit baseline | 1,126 |
| Baseline with 25% reserve | 1,408 |
| Practical four-week shortfall | 1,198 |

At 75 gross team-hours per week, 1,408 hours requires about **19 weeks** with perfect utilization. At the more realistic 52.5 productive hours per week, it requires about **27 weeks**, excluding external store-review waiting time. Therefore the complete blueprint is not schedule-feasible within four weeks.

## 5. TELOS feasibility assessment

| Area | Finding | Rating |
|---|---|---|
| Technical | The chosen TypeScript, React, Fastify and PostgreSQL foundation builds and passes 18 tests. Native apps, live AI/voice, payments, ads, tenant isolation, store builds and large-scale operations remain high-complexity integrations. | Conditional |
| Economic | Provider accounts, AI/transcription budget, hosting, Supabase, store accounts, load infrastructure and operational costs are not yet verified. The blueprint requires measured unit economics. | Not yet demonstrated |
| Legal/security | Private tasks, goals, voice processing, billing, advertising and account deletion require consent, privacy, access-control and store-policy evidence. | High risk |
| Operational | The task-to-quadrant-to-plan workflow is understandable, but it requires usability tests, accessible states, recovery procedures and owner runbooks. | Conditional |
| Schedule | Available four-week capacity is substantially below the blueprint estimate. | Not feasible |
| Resource | Five part-time students do not match the blueprint's original assumption of experienced full-time engineers. Provider, store and production access are also missing or unverified. | Not feasible for full scope |

## 6. Existing evidence

The repository foundation is useful feasibility evidence rather than wasted work:

- npm workspaces and exact dependency lockfile exist.
- The React/Vite web entry and modular Fastify API build successfully.
- Safe environment validation and liveness/readiness behavior are implemented.
- PostgreSQL Compose configuration, migration runner, seed and integration test are prepared.
- Build, type-check, lint and 18 foundation tests pass.
- The continuation is available on GitHub branch `erny-dc-001-completion` at commit `6aa33a5`.

On 7 November 2026, Docker/PostgreSQL health, the baseline migration, repeat migration, repeatable seed and two real PostgreSQL integration tests passed. This is live technical-feasibility evidence; it does not prove later domain, provider, native or production behavior.

## 7. Major risks and controls

| Risk | Probability | Impact | Control / decision needed |
|---|---|---|---|
| Complete scope exceeds available time | Very high | Critical | Instructor/owner must approve a smaller coursework release, a longer schedule or additional resources. |
| AI and transcription access or cost unavailable | High | High | Obtain funded provider accounts; set hard quotas; keep Free manual operation usable. |
| Native/store work delayed by accounts and review | High | High | Confirm Apple/Google accounts and real devices early; treat external waiting separately. |
| Part-time attendance reduces capacity | High | High | Record each member's weekly availability and limit sprint commitment to demonstrated capacity. |
| Complex integrations fail late | High | High | Prove one vertical slice early: account → task → quadrant → plan → persistence. |
| Privacy, billing or advertising non-compliance | Medium/high | Critical | Complete threat model, consent, deletion, entitlement and store-policy checks before release. |
| Ten-million-user claim is unsupported | High | High | Describe a measured scale path; do not claim capacity without load evidence. |

## 8. Feasibility decision

**Decision: conditional NO-GO for the complete current blueprint within a four-week, part-time student schedule.**

**Conditional GO is recommended only after one of these decisions is approved:**

1. Extend the schedule and fund/provide all required accounts, devices and services; or
2. Approve a formal scope change for a coursework release that demonstrates the core PlanPal vertical slice; or
3. Add sufficient experienced resources while retaining the complete release contract.

Without one of these decisions, continuing to promise the entire blueprint would create an unrealistic schedule and misleading progress reporting.

## 9. Recommended coursework scope-change proposal

This proposal is not approved merely by appearing in this study. If the instructor and Product Owner accept a four-week coursework release, prioritize:

1. Secure user account and private persisted task data.
2. Manual task capture, edit, complete/reopen and optional duration/deadline.
3. Explainable Q1-Q4 classification with clarification and user override; use manual classification when paid AI access is unavailable.
4. Availability entry and deterministic weekly plan proposal with review before apply.
5. Responsive web demonstration of Tasks, Matrix and Schedule.
6. Automated API, database and end-to-end tests plus Scrum/Jira evidence.

Native store publication, live voice, commercial billing/advertising/institutional features and ten-million-user certification would remain blueprint requirements only if the owner refuses a scope change. They cannot be silently labelled complete or replaced by mocks.

## 10. Immediate management actions

1. Present this feasibility decision before committing more feature work.
2. Confirm the instructor's required submission date and whether the assessment expects a prototype, MVP or the complete blueprint release.
3. Collect written availability from all five members and calculate weekly capacity.
4. Obtain an explicit Product Owner/instructor scope-and-schedule decision.
5. Reconcile the approved decision in the blueprint, backlog and Jira.
6. Re-estimate and prioritize the backlog; then conduct Sprint Planning.
7. Record feasibility risks in Jira and review them at least weekly.

## 11. Approval record

| Role | Name | Decision | Date |
|---|---|---|---|
| Instructor |  | Approve / revise / reject |  |
| Product Owner | Mohamed Ali | Approve / revise / reject |  |
| Scrum Master | Erny Nevers Nzaramba Juru | Presented | 7 November 2026 |
| Development team representative |  | Capacity confirmed / not confirmed |  |

