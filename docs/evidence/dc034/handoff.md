# DC-034 · Engineering readiness and owner handoff

The fields follow the blueprint handoff template (SCRUM-42).

| Field | Value |
|---|---|
| Ticket and specification version | DC-034 (SCRUM-39). Owner C, Reviewer B, estimate 12 h. Blueprint Sections 12, 16.1–16.5 and 17 as copied into Jira cards SCRUM-46 to SCRUM-52 and SCRUM-63 to SCRUM-89. |
| Single final outcome | The owner receives reproducible signed release candidates and every verified material needed to publish. **Not reached:** no candidate exists. This PR delivers the readiness audit and the handoff package as far as the dependencies allow. |
| Repository, base commit and branch | Project-SENG/plan_Pal_APP. Branch `c-dc-034`, stacked on `c-dc-033` (DC-033), which is based on `main` `72649c3`. |
| Upstream contract/design versions | `api.yaml` with 35 operations, contracts 0.1.0. The four specifications by recorded SHA-256. Branch tips in `docs/evidence/dc033/baseline-refs.txt`. |
| Changed paths and migrations | New: `docs/handoff/` (5 files) and `docs/evidence/dc034/`. Changed: `docs/evidence/dc033/check-links.mjs` now also accepts file paths as arguments; its default behaviour is unchanged. No product code, migration, contract, token or threshold changed. |

## Acceptance criterion → actual evidence

| Criterion | State | Evidence |
|---|---|---|
| Both native candidates install and pass real-device core flows | **NOT RUN** | No candidates (DC-042), no devices |
| Build manifest matches source and backend compatibility | **PARTIAL** | `manifest.json` reproduced from git (test 1), 20 checksums verified (test 2), compatibility matrix (test 6). There are no build IDs to match. |
| Owner access works | **NOT RUN** | Owner accounts not set up or not recorded |
| Release assets and declarations have evidence | **PARTIAL** | `store-dossier.md`: privacy inventory present; listing assets missing (DC-043) |
| All critical defects closed | **NOT RUN** at release scope | DC-031: 0 critical in tested scope; 7 release-blocking items open |
| Four specs, visual references, requirement/test matrix | **PARTIAL** | README §4 (owner confirms the hashes are current); `requirement-test-matrix.md` (36 rows) |
| Free-core, paid-AI, ad and budget evidence | **PARTIAL** | Free core proven (DC-027). Paid AI, ads and budget: no ticket or evidence. |
| Signed readiness record | **NOT SIGNED** | Correct while not ready; test 7 enforces it |
| Owner handoff exercise | **NOT RUN** | Belongs to DC-054 |
| No claim that stores approved or published | Met | Test 3 |

## Commands run → exact result

| Command | Result | Log |
|---|---|---|
| `node docs/evidence/dc034/build-manifest.mjs --check` | PASS | [build-manifest.log](logs/build-manifest.log) |
| `node --test docs/evidence/dc034/handoff.test.mjs` | 7 passed, 0 failed | [handoff-test.log](logs/handoff-test.log) |
| 6 deliberate errors, one at a time: summary count, checksum, `engineeringReady: true`, a gate marked PASS, a store-approval claim, a filled signature | Every error made the test fail; files restored afterwards | [handoff-test-mutations.log](logs/handoff-test-mutations.log) |
| `node --test docs/evidence/dc033/report.test.mjs` (regression for the shared link script) | 7 passed, 0 failed | [handoff-test.log](logs/handoff-test.log) |
| The same two tests on a copy converted to Windows CRLF line endings | 7 + 7 passed | [handoff-test.log](logs/handoff-test.log) |
| `npm ci` and `npm run lint` | Not run here: this session has Node 22 and the repository needs 24.21.0 | — |

## Screenshots and device tests

None. No devices were available, and none are claimed.

## What remains incomplete

Everything in README §8:
- **Open branches:** DC-031, DC-032, DC-035 to DC-038, DC-040 and DC-041
- **Not started:** DC-039 and DC-042 to DC-054
- **Not in Jira:** DC-055 to DC-074, which are listed as dependencies
- **Not yet possible:** build IDs and binary hashes, device runs, production and upload rehearsal, the owner walkthrough, and signatures

## External access and configuration blockers

See README §7. In short: Apple and Google accounts, EAS project, devices, Supabase project and keys, domain, mail relay, funded AI key, servers, a monetization decision, PO/CR approvals.

## Reviewer and review outcome

Reviewer B. Not yet reviewed.

## Next concrete action

1. Merge DC-033, then this PR.
2. Ask the owner for the README §7 inputs.
3. Rerun `build-manifest.mjs` once a release tag exists.
