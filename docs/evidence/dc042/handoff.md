# DC-042 · Reproducible signed store candidates

The fields follow the blueprint handoff template (SCRUM-42).

| Field | Value |
|---|---|
| Ticket and specification version | DC-042 (SCRUM-76). Owner C, Reviewer B, estimate 16 h. Blueprint 16.1 (production artifacts, owner-held credentials) and 16.5 (build and release compatibility). |
| Single final outcome | Owner-controlled builds produce valid release IPA and AAB artifacts traceable to source. **Partly reached.** The build configuration, release guard, manifest and checksum tooling are done and tested. No build has run yet: the EAS project, Apple and Google accounts and identifiers belong to the owner and don't exist yet. |
| Repository, base commit and branch | Project-SENG/plan_Pal_APP, branch `c-dc-042`, based on `arda-dc-041` at `3ff07d6` (which contains DC-029, DC-035, DC-036 and DC-041). PR #55 targets `arda-dc-041`, so its diff is DC-042 only; retarget it one layer down as each base PR merges. |
| Upstream contract/design versions | DC-002 contract (35 operations), Expo SDK 58.1.4 (from DC-041 `3ff07d6`), React Native 0.88.2, `runtimeVersion` policy `fingerprint` |
| Changed paths and migrations | `apps/mobile/eas.json`, `apps/mobile/app.config.ts` (release guard), `apps/mobile/package.json` (scripts), `apps/mobile/.gitignore` (`/release/`). New: `apps/mobile/scripts/release-{lib,manifest,build}.mjs`, their tests, `apps/mobile/src/__tests__/release-config.test.ts`, `docs/runbooks/mobile-release-builds.md`. No migration, contract, product rule or token change. |

## Dependency note: DC-038 is not included

DC-038 (native audio, `c-dc-038`) does not merge cleanly onto DC-041. There are conflicts in `app.config.ts`, `app/_layout.tsx` and `app/settings.tsx`.

The conflict is more than text:
- DC-038 adds `expo-audio` with the microphone permission (`RECORD_AUDIO`).
- DC-041's privacy manifest and Android permission audit state that the app has no microphone yet.

Merging them needs a shared decision, with the DC-041 privacy declarations updated in the same change. So this branch is based on DC-041 only. Release candidates must be built after that integration, otherwise they ship without native voice.

## Acceptance criterion → actual evidence

| Criterion | State | Evidence |
|---|---|---|
| Two release builds install through appropriate test distribution | **NOT RUN.** No EAS project, Apple or Google account, or test devices. | Runbook §4 says how, per platform |
| Identifiers correct | **Met in config; not yet in a build.** Preview and production builds refuse to start without the owner's bundle ID, package name and EAS project ID, and refuse `app.planpal.dev` and malformed IDs. The manifest refuses a build whose identifier differs from the owner's, has no identifier, or cannot be checked because `PLAN_PAL_IOS_BUNDLE_ID` or `PLAN_PAL_ANDROID_PACKAGE` is not set. | `release-config.test.ts` (10 tests × iOS/Android presets), script tests 4, 5, `logs/expo-config.log` |
| Owner controls signing assets | **Met in config.** `credentialsSource: remote` in the owner's EAS account; no signing files in git (`.gitignore`); runbook §2 covers least-privilege roles and the keystore backup. Actual accounts: **owner action, not done.** | `eas.json`, runbook §2 |
| Build manifest links commit, model and backend versions | **Met in tooling; no real build yet.** The manifest records: commit; EAS build IDs and links; app version and build number; runtime fingerprint; artifact and symbol SHA-256; API contract hash and operation count; migration hashes; prompt, schema and policy versions; and the server model ID. It refuses builds from another commit, profile or status, and uncommitted source. | `release-manifest.mjs`, script tests 1, 3, 9, 10 |
| No secrets embedded | **Met in tooling.** Every artifact entry is scanned for OpenAI, Supabase secret and service-role, private key, AWS and Google service-account patterns. The public Supabase publishable key is allowed. An entry the reader cannot scan (over 64 MiB, or an unsupported compression method) is recorded in the manifest with the reason; if it is code or a bundle (`.dex`, `.jsbundle`, `.bundle`, `.hbc`) the manifest is refused, otherwise it is a warning. | `release-lib.mjs`, script tests 2, 6, 7, 11 |
| No auto-publication | **Met.** No `submit` profile and no auto-submit; the build driver only runs `eas build`. Tests fail if either appears. | `release-config.test.ts`, script test 13 |
| IPA/AAB build links | **None yet.** They will be in `manifest.json` after the first owner-run build. | — |

## Commands run → exact result

| Command | Result | Log |
|---|---|---|
| `npx jest --ci` (apps/mobile) | 22 suites, 151 passed, 3 skipped. Before this change: 20 suites, 131 passed. | [tests.log](logs/tests.log) |
| `npm run test:release` | 13 passed, 0 failed (10 before review round 1) | [review-round-1.log](logs/review-round-1.log) |
| `npm run typecheck` (apps/mobile) | exit 0 | [tests.log](logs/tests.log) |
| `npm run lint` (repository root) | exit 0 | [lint.log](logs/lint.log) |
| `npm run security:scan` (repository root, DC-029) | 0 findings. The first push failed here: two test strings looked like a Supabase secret key and a private key. They are now assembled at run time. | [security-scan.log](logs/security-scan.log) |
| `npx expo config` with `APP_VARIANT=production` (no IDs, example IDs) and `development` | Refused without IDs; owner IDs and the commit embedded with them; development unchanged | [expo-config.log](logs/expo-config.log) |
| `node scripts/release-build.mjs --profile production --dry-run` | Without identifiers: lists the `eas build` command and refuses to start. On a clean tree with example identifiers: preconditions met, nothing sent to EAS. | [expo-config.log](logs/expo-config.log) |
| 6 deliberate errors, one at a time: AAB → APK, submit profile added, `requireCommit` off, dev-ID check removed, secret scan off, commit check removed | Every error made a test fail; files restored | [mutations.log](logs/mutations.log) |
| Review round 1: 6 more deliberate errors (owner-ID check skipped when unset, missing identifier allowed, unscanned code entry only warns, `.bundle` not treated as code, `eas-cli` unpinned, warning dropped) | Every error made a test fail; files restored | [review-round-1.log](logs/review-round-1.log) |
| `eas build` (preview and production) | **Not run.** Needs the owner's EAS project and store accounts. | — |

Node 22.23.5 was used here, with `--engine-strict=false` for installs. CI and the team use Node 24.21.0.

## CI status

| Job | Result on DC-042 | Cause |
|---|---|---|
| `verify` | Failed on the first push at the secrets scan; fixed in the second commit | DC-042 test strings (above) |
| `mobile` | Failed at `deps:check` (`expo install --check`) until DC-041 was updated | **Inherited, not DC-042, and now fixed.** Expo's servers began recommending newer patch versions than the ones pinned, so the DC-041 commit `adf49f8` failed at the same step. DC-041 commit `3ff07d6` (owner B) raised `expo` to 58.1.4, `expo-router` to 58.1.1 and `jest-expo` to 58.0.17, and passed CI (run #323). This branch is now rebuilt on `3ff07d6`: the DC-042 commits were reapplied on top of it, and the earlier merges (of `arda-dc-041` and of `main`) were dropped. With it: jest 151 passed, release tests 13 passed, typecheck clean, secrets scan 0 findings. |

## Screenshots and device tests

None. No builds or devices exist yet, and none are claimed.

## What remains incomplete

1. Owner setup from runbook §2: Expo project, identifiers, EAS environment variables, Apple and Google signing.
2. Integrate DC-038, with DC-041's microphone declarations updated.
3. Run `release-build.mjs` for `preview` and `production` on one commit.
4. Install on real devices through internal distribution, TestFlight and Play internal testing, and record the results in `install-report.md`.
5. Add the symbols, then commit `manifest.json` and `SHA256SUMS` under `docs/evidence/dc042/candidates/`.

## External access and configuration blockers

- Expo/EAS account and project
- Apple Developer team membership
- Google Play Console account
- Physical iPhone and Android phone
- The owner's choice of bundle ID and package name

## Reviewer and review outcome

Reviewer B. **Round 1: code approved** (`4f761d2`, `0931805`), with one condition before merge and four non-blocking points. Acceptance stays partial until the builds run; DC-042 stays open.

| Review point | Change |
|---|---|
| Condition: do not merge into `main`; retarget to `arda-dc-041` and rebase onto `3ff07d6` | Branch rebuilt on `3ff07d6` with the DC-042 commits only (the 18 commits from DC-029, DC-035, DC-036 and DC-041 are no longer in the PR diff, and neither is the `main` merge pushed at 03:25). PR #55 base: `arda-dc-041`. |
| `release-manifest.mjs`: owner-ID check silently skipped when the variables are unset | Now an error per platform. A build with no recorded identifier is also refused, and the manifest records the build's own identifier only (no fallback to the expected one). Script test 5. |
| `release-build.mjs`: `npx --yes eas-cli` unpinned | Pinned to `eas-cli@18`, the major that `eas.json` `cli.version` requires; the runbook uses the same. A test checks the two agree. Script test 13. |
| `release-lib.mjs`: skipped entries only counted | Each skipped entry now carries its reason and is listed in the manifest. A skipped code or bundle entry fails the manifest; any other prints a warning. Script tests 6, 7. |
| Handoff CI section out of date | Updated (above). |

## Next concrete action

B re-reviews round 1 on PR #55 (base `arda-dc-041`). Owner completes runbook §2. Then C runs `node scripts/release-build.mjs --profile preview` on the commit that contains DC-038.
