# DC-041 AI-sharing consent

Plan Pal sends user data to an AI provider (OpenAI) only after the user has read the AI-sharing notice and agreed to it. The choice is stored on the server, it has a version, and the user can turn it off at any time. The server checks it before every provider request. Manual task, list, priority, planning and profile features never depend on it.

## Contract

The routes are the DC-002 operations `getConsent` and `patchConsent`, which already existed in `packages/contracts`. The `consents` table already existed in `db/migrations/002_dc002_contract_baseline.sql`. DC-041 therefore adds no migration and does not change the contract.

| Route | Body | Result |
|---|---|---|
| `GET /api/v1/consents` | none | `200 Consent`. An owner who never chose gets `ai_sharing: false`, `version: 1` and the current `document_version`. A read writes nothing. |
| `PATCH /api/v1/consents` | `ConsentPatch` `{ expected_version, ai_sharing, document_version }` | `200 Consent`. `409 VERSION_CONFLICT` if `expected_version` is stale. `422 VALIDATION_ERROR` if a grant names a notice version other than the current one. |

- **Notice version.** `AI_SHARING_DOCUMENT_VERSION` (`apps/api/src/modules/consent/consent.ts`) is currently `ai-sharing-2026-12-v1`. The web (`apps/web/src/features/consent/disclosure.ts`) and native (`apps/mobile/src/features/consent/disclosure.ts`) apps ship the same version and text. `tests/foundation/consent.test.ts` keeps the three equal. When the text changes, change the version as well. Grants for the old version then stop allowing transmission until the user agrees to the new text.
- **Grant.** `ai_sharing: true` with the current version sets `granted_at = now()`, clears `revoked_at` and increments `version`. Granting again for the same version changes nothing.
- **Revoke.** `ai_sharing: false` is accepted whatever notice version the client shows. It sets `revoked_at = now()`, keeps `granted_at` and the agreed `document_version`, and increments `version`. In the same transaction, the owner's `queued` jobs of kind `classification` or `transcription` move to `cancelled`. Planning jobs are deterministic and are not touched. Running jobs are not touched; a running provider call is handled by the check after the call (see below).
- **Who.** The owner comes only from the verified token (DC-003). Each owner sees and changes only their own row.

## Enforcement before every provider request

`ConsentGate.allowsAiSharing(owner)` returns true only when `ai_sharing` is true and `document_version` equals the current version. The production gate reads PostgreSQL (`databaseConsentGate`). If the lookup fails, the request fails and nothing is sent.

| Path | Where consent is checked | Without consent |
|---|---|---|
| `POST /api/v1/transcriptions` (DC-020 voice) | 1. In `preParsing`, after identity, the feature switch and funding, and before any byte of the upload is read. 2. Again just before the provider call. 3. Again after the provider answers. | `422 CONSENT_REQUIRED`. The recording is neither read nor sent. If consent was revoked during the call, the text is discarded. |
| `POST /api/v1/commands/interpret` (DC-021) | 1. After identity, the feature switch and funding, and before the body is checked. 2. Again after the interpreter answers. | `422 CONSENT_REQUIRED`. Nothing is sent. If consent was revoked during the call, no draft is saved. |
| DC-009 classification adapter (`createAdapterFromEnv`) | Before every call, for `task.ownerId` (`classification/consent.ts`, import-free so the adapter keeps its no-I/O structure). | Throws `ConsentRequiredError` (status 422, code `CONSENT_REQUIRED`) before any request. |

Funding is checked before consent, so a Free account still gets `429 QUOTA_EXHAUSTED` and causes no consent lookup. `createApp({ consent })` lets tests without a database inject a gate. `server.ts` does not pass one, so production always uses the database gate.

**Revoking stops transmission at once.** The PATCH commits before it answers, and every later request reads the committed row. A request that the provider has already received cannot be recalled. Its result is discarded, and the user gets the message "AI processing was turned off while this request was in progress. It had already been sent, so its result was discarded and nothing was saved."

## Data-flow inventory (what leaves Plan Pal for the AI provider)

| Feature | Sent to OpenAI | Not sent | Stored by Plan Pal |
|---|---|---|---|
| Voice capture (web today) | One WAV recording, up to 30 s, 16 kHz mono; the model ID | Account ID, email, tasks | Nothing. The text is returned once, and the request buffer is zeroed. |
| Command preview | The command text; fixed instructions; the model ID | Task titles, IDs, dates, time zone | One `command_drafts` row with the resolved draft (owner data, not sent) |
| Automatic classification (adapter; no HTTP route yet) | Task title, notes and consequence; the owner's goal titles and descriptions; responsibilities | Account ID, email, other owners' data | Classification results through the DC-010/011 job path |

The provider key exists only on the server. The DC-029 access log records no request content. OpenAI may keep abuse-monitoring logs for up to 30 days (provider terms; see [voice-transcription.md](voice-transcription.md) and [command-interpretation.md](command-interpretation.md)).

## Clients

- **Web.** `AiConsentPanel` (`apps/web/src/features/consent/`) shows the full notice with one explicit button: "Agree and turn on AI processing" or "Turn off AI processing". It appears in the planning profile at any time. It also appears in place of the recorder on `/voice` and inside the command panel when the server answers `CONSENT_REQUIRED`. The voice availability probe treats `422 CONSENT_REQUIRED` as "consent needed", so the notice appears before the first recording and the microphone is not requested. The existing provider disclosures on the voice and command pages stay.
- **Native.** `AiConsentSection` (`apps/mobile/src/features/consent/`) is in Settings. It uses the same notice and the same API, through `AccountSession.request`. The native app has no AI feature yet, so it sends nothing to the AI provider.
- **Microphone permission is separate.** Agreeing to AI sharing never requests the microphone. The browser asks for it only after "Start recording" (`tests/e2e/voice.spec.ts` checks that agreeing makes 0 microphone requests). The native app does not declare the microphone; see [sdk-privacy-inventory.md](sdk-privacy-inventory.md).

## Verification

- `npm run test:consent:db` uses real PostgreSQL and the built API process, with loopback Supabase and OpenAI stand-ins. Without consent, the provider stand-in receives 0 requests, and tasks, priority and plans still work. After a grant it receives exactly the expected requests. After a revoke it receives no more. A revoke during a call discards the result. The classification adapter sends nothing without consent. The suite also covers the endpoint rules and job cancellation.
- `tests/foundation/consent.test.ts` checks the order of checks with no database. A refusal comes before the body is read, and even an oversized upload gets `CONSENT_REQUIRED`. A failing lookup sends nothing. The web, native and API notices are the same.
- `apps/mobile/src/features/consent/__tests__/consent.test.tsx` covers the native grant, revoke, stale notice and conflict.

## Decisions to share

- **No migration.** DC-041 uses the DC-002 `consents` and `jobs` tables. Migration number `005` stays free. DC-040 uses `004` on another branch.
- **Error code.** A refused grant for an old notice uses `422 VALIDATION_ERROR`. Missing consent on an AI route uses `422 CONSENT_REQUIRED`. Both are in the DC-002 enum.
- **No consent history table.** The row keeps the agreed notice version, `granted_at` and `revoked_at`, but not every earlier change. Add a history table if a legal review requires one.
