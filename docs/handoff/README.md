# Plan Pal engineering readiness record and owner handoff

**Ticket:** DC-034 ([SCRUM-39](https://ostimteknik-team-l4qhdkpe.atlassian.net/browse/SCRUM-39)) · Owner C · Reviewer B
**Date:** 16 December 2026
**Baseline:** `main` at `72649c3`, plus open branch tips (listed in [manifest.json](manifest.json))

## 1. Decision

**Plan Pal is NOT engineering-ready.** There is no release candidate to hand over.

| State | Reached? |
|---|---|
| Engineering-ready | **No** |
| Store-submitted | No |
| Store-approved | No |
| Publicly live | No |

This record is the gate audit and the handoff package as far as the finished dependencies allow. Every part that needs a later ticket, a device, an account or the owner is marked and left for later (§8).

## 2. Release candidate

| Component | Candidate | Why none |
|---|---|---|
| Backend and web | none | No release commit or tag. Work is still on stacked branches (DC-031 I-01). No staging deployment (I-05). |
| iOS | none | No signed build (DC-042 not started). No Apple Developer account or Mac build. |
| Android | none | No signed AAB (DC-042). DC-035's CI APKs use a public debug key and are for testing only. |

Build IDs, binary checksums and build links: **none exist**. The manifest's `buildArtifacts` list is empty on purpose.

## 3. Gate audit (summary)

The full requirement/test matrix is in [requirement-test-matrix.md](requirement-test-matrix.md) (36 rows).

| Area | PASS | PARTIAL | NOT RUN | BLOCKED | NOT STARTED | MISSING |
|---|---:|---:|---:|---:|---:|---:|
| A. Product gates (Section 12) | 2 | 1 | 4 | 0 | 0 | 0 |
| B. Native delivery (16.1) | 0 | 4 | 1 | 1 | 2 | 1 |
| C. Scale, compatibility, operations (16.2–16.5) | 0 | 1 | 0 | 0 | 8 | 0 |
| D. DC-034 acceptance | 0 | 4 | 5 | 0 | 0 | 0 |

B10 (owner decides release) and D9 (signature) have their own status and are not counted above.

Only the planner gate and the release decision record pass. A release decision of **BLOCKED** is on record (DC-031, 16 Dec 2026).

## 4. Specifications and visual references

These are the four current specifications. The SHA-256 values are as recorded in [source-review.md](../architecture/source-review.md) on 3 Nov 2026. The files are not in the repository, so **the owner confirms they are still current**.

| Specification | SHA-256 |
|---|---|
| Plan-Pal-Execution-Blueprint-2.md | `2eb0820b…3e08e` |
| Plan-Pal-Product-Backlog-2.md | `9bd6dfc6…cdf7a` |
| Plan-Pal-Engineering-Contents-and-Task-Index-1.md | `613abb95…2e561` |
| Plan-Pal-Visual-Identity-and-Interface-Specification-2.md | `a8acf92f…bf768` |

Full hashes are in [manifest.json](manifest.json).

Visual references in the repository:
- [tokens.json](../design/tokens.json)
- [screen-spec.md](../design/screen-spec.md)
- [screen-flows.md](../design/screen-flows.md)
- [component-reference.html](../design/component-reference.html)
- [board comparison](../design/acceptance/board-comparison.md)

The reference boards themselves are outside the repository (linked from the DC-005 Jira card, SCRUM-10). There is no recorded PO visual approval of the implementation: the [PO review page](../design/acceptance/po-review.md) is empty.

## 5. Package contents

| Deliverable (ticket) | File | State |
|---|---|---|
| Engineering-handoff manifest | [manifest.json](manifest.json), reproduced from git by `build-manifest.mjs` | Done for source. No builds. |
| Release binaries and build links | — | None exist (§2) |
| Checksums | `manifest.json`: SHA-256 of the contract, 4 migrations, 11 operator files and 4 store-evidence files | Done for what exists |
| Compatibility matrix | [compatibility-matrix.md](compatibility-matrix.md) | Partial (no mobile release to test) |
| Operator scripts | Existing DC-030 scripts, listed with hashes (backup, restore-verify, smoke, Caddy, Compose, Dockerfile, runbooks) | Present. Proven only in the local rehearsal. |
| Store dossier | [store-dossier.md](store-dossier.md) | Partial (privacy inventory only) |
| Requirement/test matrix | [requirement-test-matrix.md](requirement-test-matrix.md) | Done |
| Evidence index | §10 below and the [DC-033 evidence index](../report/evidence-index.md) | Done |
| Defect list | §6 | Done |

## 6. Defects

From the DC-031 defect register, open branch.

- **Critical open:** none found in the tested scope. That covers only the suites DC-031 ran; it is not proof that none exist.
- **Release-blocking:**

| ID | Issue | Owner |
|---|---|---|
| I-01 | Work not on `main`; no candidate commit | — |
| I-02 | Classification gate not run | C, PO/CR |
| I-03 | Voice gate not run | C |
| I-04 | Visual and usability gate not accepted | A, PO/CR |
| I-05 | No staging deployment | C |
| I-06 | Performance not measured on staging | B |
| D31-07 | Keyboard focus lost after a Matrix move | A |

- **Accepted, proposed:** D31-03 to D31-06 and I-07 to I-11 (DC-031 register).
- **Added by this audit:** the native app calls `GET /api/v1/identity/session`, which is outside the 35-operation contract. It needs a contract entry or a recorded shared decision ([compatibility matrix](compatibility-matrix.md)).

## 7. What the owner must supply

These are inputs, not credentials. Credentials never go into this repository.

| Input | Needed by |
|---|---|
| Apple Developer account, App Store Connect roles, bundle ID | DC-035, DC-042, DC-043 |
| Google Play Console account, package name, upload key | DC-035, DC-042, DC-043 |
| EAS project ID (or a Mac with Xcode for local iOS builds) | DC-035, DC-042 |
| Physical iPhone and Android phone for testing | DC-035, DC-036, DC-038, DC-053 |
| Supabase project URL, publishable key, secret key; redirect URLs | DC-036, DC-040 |
| Public domain, verified-link files, privacy policy URL | DC-036, DC-040, DC-041, DC-043 |
| Mail relay and sender for deletion email | DC-040 |
| Funded AI and transcription key, with a budget | DC-025, A2, A3 |
| Server or cloud account for staging and production | DC-030, DC-044 |
| Decision on paid tiers, ads and referrals (blueprint Sections 19–21) | B9 (no ticket yet) |
| PO/CR: freeze labels, review screens, name a Customer Representative | A2, A5 |
| Decision on DC-055 to DC-074, listed as dependencies but absent from Jira | This ticket |

## 8. Left for later

**Dependencies still to deliver:**

| Group | Tickets | What's needed |
|---|---|---|
| Open branches | DC-031, DC-032, DC-035 to DC-038, DC-040, DC-041 | Merge to `main`, then device checks |
| Not started | DC-039, DC-042 to DC-054 | Start them |
| Not in Jira | DC-055 to DC-074 | Create them or remove them from the dependency list |

**DC-034 steps that wait for those:**

1. **Release candidate.** Cut a release commit and tag on `main`, then run `build-manifest.mjs` again and add build IDs, IPA/AAB links and binary SHA-256 (DC-042).
2. **Device testing.** Install both candidates on real devices and run the core flows (DC-053).
3. **Deployment rehearsal.** Rehearse the production deployment (DC-044) and the store upload, without submitting (DC-054).
4. **Owner walkthrough.** Hold the handoff exercise with the owner (DC-054), check that owner access works, and fill §9.

## 9. Signatures

The record is signed only when §1 says engineering-ready. The signature lines are left empty on purpose.

| Role | Name | Decision | Date |
|---|---|---|---|
| Engineer C (owner of DC-034) | | | |
| Engineer B (reviewer) | | | |
| Product Owner | | | |

## 10. Evidence index

| Evidence | Where |
|---|---|
| Release decision, gates, defects | DC-031 release-quality report and defect register (branch `arda-dc-031`) |
| Device checklists (NOT RUN) | `docs/evidence/dc035/device-smoke.md` (branch `arda-dc-035`), `docs/evidence/dc038/device-report.md` (branch `c-dc-038`) |
| Native identity, erasure, consent handoffs | `docs/evidence/dc036`, `dc040`, `dc041` on their branches |
| Staging runbook and scripts | [staging.md](../runbooks/staging.md), `infra/scripts/` |
| Jira state | [jira-snapshot.json](../evidence/dc033/jira-snapshot.json) |
| Product evidence per ticket | [DC-033 evidence index](../report/evidence-index.md) |
