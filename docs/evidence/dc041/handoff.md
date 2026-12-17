# DC-041 — AI consent and SDK privacy manifest

Owner B implementation, by one session. Reviewer A. Dependencies DC-009, DC-020, DC-029 and DC-036 are all present at base `3306e0f73ddb53de4650d666a69a2e36929b79f0` (DC-036 branch with DC-029 merged). Tested code commit: `2e086e6578dae4cc7807d4d2a9b0ea1de8d5588b`. The code commits are `bde57b4`, `15ad071` and `2e086e6`. Evidence is in a separate commit.

## Behavior

- **Consent API.** `GET /api/v1/consents` and `PATCH /api/v1/consents` use the existing DC-002 operations `getConsent` and `patchConsent` and the existing `consents` table (`apps/api/src/modules/consent/consent.ts`). The default is no AI sharing, and a read writes nothing. A grant is accepted only for the current notice version `ai-sharing-2026-12-v1`. Every change increments `version`, and a stale `expected_version` gets `409`. A revoke always works. It cancels the owner's queued classification and transcription jobs in the same transaction.
- **Server enforcement.** `ConsentGate` reads PostgreSQL before every provider transmission. It fails closed when the lookup fails.
  - Voice: the upload is refused in `preParsing`, before it is read. Consent is read again before the provider call and after it.
  - Commands: consent is checked before the body is checked, and again after the interpreter answers.
  - DC-009 classification adapter: `createAdapterFromEnv` now requires a gate and checks it before every call.
  - Without consent the routes answer `422 CONSENT_REQUIRED`. If consent is revoked during a call, the result is discarded and nothing is saved.
  - Manual paths never read consent.
- **Web UI.** `AiConsentPanel` shows the full notice with an explicit "Agree and turn on AI processing" or "Turn off AI processing". It is in the planning profile at any time. It also appears on `/voice` when the availability probe returns `CONSENT_REQUIRED`, before the first recording and without requesting the microphone. It appears in the command panel when interpretation is refused for consent. It uses the existing `pp-card`, `pp-btn` and `Banner` components and tokens.
- **Native UI.** `AiConsentSection` in Settings has the same notice and the same API, through `AccountSession.request`. It uses the existing `Surface`, `Button` and `Notice` components and tokens. The native app has no AI feature, so it sends nothing to the AI provider.
- **Privacy manifest and permissions.**
  - `apps/mobile/app.config.ts` declares `ios.privacyManifests`. The required-reason APIs are the union of what the linked SDKs declare. The collected data is email and user ID only. There is no tracking.
  - `android.blockedPermissions` removes `SYSTEM_ALERT_WINDOW`, `VIBRATE` and `READ/WRITE_EXTERNAL_STORAGE`. `INTERNET` is the only permission that stays, and there is no `RECORD_AUDIO`.
  - The inventory, data-flow table and store answers are in [ai-consent.md](../../architecture/ai-consent.md) and [sdk-privacy-inventory.md](../../architecture/sdk-privacy-inventory.md).

No product rule, token, threshold, contract or migration changed. Existing tests that exercise provider routes now give their owner consent. Tests without a database use an injected gate; DB and e2e tests grant consent through the real endpoint. No assertion was removed or weakened. One DC-009 structural test (adapter has no non-local imports) failed on the first commit. The code was fixed in `15ad071`; the test was not changed.

## Verification (all at `2e086e6`)

| Check | Result |
| --- | --- |
| Root `lint`, `typecheck`, `build` | Pass |
| `npm test` | 37 files passed, 1 skipped. 678 tests passed, 3 skipped (681). Includes `tests/foundation/consent.test.ts` (8). |
| `security:scan` | 593 files, 0 findings |
| `contracts:check`, `test:contracts`, `test:contracts:db`, `verify:contracts` | Pass. 77 schemas and 35 operations unchanged. 50 tests. 39 DB checks. `docs/evidence/dc002` restored after `verify:contracts`. |
| `test:integration` | 13 files, 319 tests passed |
| `test:identity` / `test:identity:db` | 72 / 35 passed |
| `test:security:db` / `test:commands:db` / `test:classification:db` | 5 / 17 / 23 passed |
| **`test:consent:db` (new)** | 9 passed |
| `typecheck:mobile`, mobile Jest | Pass. 20 suites. 131 passed, 3 skipped (134). New: consent 4 and privacy-manifest 4, each counted once per platform preset. |
| `expo install --check`, expo-doctor 1.21.9 | Up to date. 20/20. |
| `verify:mobile:native` | Android prebuild is deterministic and the fingerprint matches. iOS is skipped on Windows. |
| `test:e2e` | 61 passed, with no retries. Includes the new consent flow in `voice.spec.ts`. |

Mutation checks:

- With `requireAiConsent` turned into a no-op, the consent DB suite failed 4 of 9.
- With one required reason removed from the manifest, the privacy test failed.
- Both changes were reverted.

## Acceptance mapping

| Acceptance item | Proof |
| --- | --- |
| Explicit disclosure before first transfer | Web: `voice.spec.ts` "AI processing off (DC-041)…": the notice comes first, there is no recorder and 0 microphone requests, and agreeing sends one PATCH. Native: `consent.test.tsx`. The server refuses a voice upload before it is read (`consent.test.ts`, oversized upload still gets `CONSENT_REQUIRED`). |
| Consent version and revoke endpoints | `consent-db`: default deny, stale-notice grant refused, grant and revoke versioned, 409 conflict, owner isolation, old-notice grant no longer allows. Revoke cancels queued AI jobs only. |
| Deny/revoke blocks new provider requests while manual paths work | Built API process with a loopback OpenAI stand-in. Without consent: 0 requests, while tasks, priority and plans succeed. After grant: 2 requests. After revoke: still 2, and manual task creation works. |
| Revocation is immediate and covers in-flight work | `consent-db`: a revoke during an interpretation or transcription discards the result and saves no draft. Queued AI jobs are cancelled. |
| Classification covered | The adapter with the DB gate sends 0 requests without consent, sends after a grant, and stops after a revoke. |
| Microphone permission is separate | Agreeing makes 0 microphone requests (e2e). There is no `NSMicrophoneUsageDescription` or `RECORD_AUDIO` (`privacy-manifest.test.ts`). |
| No unnecessary permissions | The introspected manifest keeps only `INTERNET`; four permissions are removed (`tools:node="remove"`). Test asserts. |
| iOS privacy manifest and required-reason APIs | `privacy-manifest.test.ts` reads every `PrivacyInfo.xcprivacy` of the linked iOS packages and requires each reason to be declared. Tracking is false. The data types are exact. The dependency list is pinned to the reviewed inventory. |
| Declarations match network observation | Native traffic was checked in code: Supabase Auth and the API only. The built-API test observes the only provider traffic. `sdk-privacy-inventory.md` lists the same destinations. |

## Owner-blocked

1. Submit App Store Connect App Privacy (Section 5 of `sdk-privacy-inventory.md`).
2. Submit the Play Console Data safety form. The deletion answer waits for DC-040.
3. Publish a privacy policy URL naming Supabase and OpenAI, and enter it in both consoles.
4. Review the provider terms and DPAs.

Nothing was submitted or declared in any console.

## Shared decisions

- **No migration.** DC-002 already has `consents` and `jobs`, so `005` stays free. DC-040 uses `004` on another branch.
- The notice version constant is shared by the API, web and native apps, and a test keeps them equal. Changing the text requires a new version and re-consent.
- `createApp({ consent })` lets tests inject a gate. Production (`server.ts`) always uses the database gate.
- `createAdapterFromEnv` now takes `{ consent }`. The job path (DC-010/011) must pass `databaseConsentGate`. The opt-in live classification demo uses fixture data with an allow-all gate.

## Limits

- iOS prebuild and Xcode privacy report: macOS or EAS required.
- Merged Android manifest from a real APK build: no Android SDK here, and DC-035 CI is unavailable (GitHub Actions billing). Check on a device that the dev menu works without `SYSTEM_ALERT_WINDOW`.
- No real OpenAI or Supabase traffic. All provider traffic used loopback stand-ins.
- There is no consent history table; only the current row is kept.
- The native app has no AI feature yet. When native tasks, voice or AI ship, update the manifest, the inventory and the privacy test together.

## Review round 1

Code commit `46a39ed`. Four reviewer findings, all fixed:

1. **Consent before every provider attempt.** `commands/route.ts` now reads consent inside the retry loop, right before each provider call. A revoked choice sends nothing further and answers `CONSENT_REQUIRED`. The voice route makes one attempt only and checks right before it. The classification adapter checks on every call, so a job-runner retry is checked too. Tests: `tests/foundation/consent-retry.test.ts` (4; 2 fail without the fix).
2. **/voice after agreeing in the command panel.** `CommandPanel` has `onConsentGranted`; `VoicePage` passes its availability check, so "Start recording" appears once the text is cleared. E2E test fails without the fix.
3. **Notice shown twice.** Cancel clears the command panel's own notice, so only the page's notice remains. E2E test fails without the fix.
4. **CI.** `.github/workflows/ci.yml` runs `npm run test:consent:db` after `test:security:db`, with the job's existing `DATABASE_URL`.

Also: `tests/foundation/consent.test.ts` compares the web and native notice text after CRLF normalisation (no effect on Linux CI; a Windows checkout failed it). It still imports no mobile code.

Results: `npm test` 682 passed, consent DB 9, integration 319, commands DB 17, classification DB 23, security DB 5, e2e 63 passed. Logs: `logs/round1-*.log`; details in `verification.json` under `reviewRound1`.
