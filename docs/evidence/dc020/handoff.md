# DC-020 Handoff: Voice capture and transcription

| Field | Value |
|---|---|
| Ticket | DC-020 |
| Owner | C (Marie) |
| Reviewer | B (Arda) |
| Dependencies | DC-001 (foundation), DC-002 (contract: `transcribe`, unchanged), DC-003 (identity); all merged |
| Downstream | DC-041 (AI consent), DC-056/058 (entitlements and quota: replace the allowlist), DC-045 (async jobs, if ever needed), the shell owner (entry point to `/voice`) |
| Branch | `feature/dc-020-voice-capture` |
| Verified commit | see `verification.json` → `commit` |
| Status | Ready for review. Automated evidence is complete. Live provider + real device results are pending a funded key (see `live-device-checklist.md`). |

## Outcome

Real microphone input becomes editable text on desktop and mobile browsers.

The person opens **Voice capture** (`/voice`) and presses **Start recording**. They speak for up to 30 seconds, then press **Stop and transcribe**. The page shows the text in an editable box, and **Add as task** saves it as a task.

The page never asks for the microphone until the person presses Start, and never for Free accounts. Audio stays in memory only. It is sent once to Plan Pal's API, which sends it to the provider with the server-side key, returns the text once, and keeps nothing.

## Deliverables

| Deliverable | Location |
|---|---|
| Speech capture (browser) | `apps/web/src/features/voice/`: `recorder.ts` (Web Audio capture, stop/cancel/limit/lost/hidden), `audio.ts` (16 kHz PCM16 WAV encoding, error mapping), `api.ts`, `VoicePage.tsx`, `voice.css` |
| Route wiring | `apps/web/src/features/RoutePage.tsx`: 2 added lines |
| Transcription API | `apps/api/src/modules/transcription/`: `route.ts` (`POST /api/v1/transcriptions`), `multipart.ts`, `wav.ts`, `provider.ts` (OpenAI adapter), `config.ts` |
| Wiring | `app.ts` (`transcription` option, oversized upload → 422), `server.ts` (reads config, off by default) |
| Phone test support (dev only, opt-in) | `apps/web/vite.config.ts`: `DEV_ALLOWED_HOSTS` |
| Tests | `tests/foundation/transcription.test.ts` (22), `tests/foundation/voice-audio.test.ts` (12), `tests/e2e/voice.spec.ts` (12), `tests/e2e/voice-live.spec.ts` (1, real stack), `tests/e2e/live-stack.ts` (optional `env` and `logs()`) |
| Design and shared decisions | `docs/architecture/voice-transcription.md` |
| Live-device evidence | `docs/evidence/dc020/live-device-checklist.md` (desktop + phone, filled in by hand) |
| Evidence | `docs/evidence/dc020/` (this folder) |

## Acceptance criteria → evidence

| Acceptance criterion | Verified by |
|---|---|
| Live desktop and mobile recordings transcribe | **Automated:** `voice.spec.ts` › "records the microphone…" (Chrome's fake microphone produces a real audio signal through the real page), and `voice-live.spec.ts` (built API + PostgreSQL + real OpenAI adapter → task saved). **Live provider and real devices:** `live-device-checklist.md` D1–D4 and M1–M2. These are BLOCKED until a funded key is available, and are not claimed. |
| Denied permission is explicit | `voice.spec.ts` › "denied microphone permission…", "a missing or busy microphone…", "a browser without microphone support…"; unit tests › capture problems; checklist D7/M5 |
| Network outage is explicit | `voice.spec.ts` › "a network outage during upload…" (Retry sends it exactly once), "a transcription failure…"; server tests › provider timeout/failure → 503; checklist D8/M6 |
| Cancel stops all tracks | `voice.spec.ts` › "cancel stops every microphone track…" (every track `ended`, AudioContext `closed`, nothing sent), "hiding the page…"; checklist D5/M3/M7 |
| Timeout stops capture | `voice.spec.ts` › "capture stops by itself at 30 seconds…" (page clock); server tests › real duration > 30 s → 422; checklist D6/M4 |
| No raw audio in app storage/logs | `voice.spec.ts` (local/session storage, IndexedDB, caches unchanged); `voice-live.spec.ts` (no binary column holds data; the API process output contains no audio, transcript or key); server tests (upload buffer zeroed after the call; upload object has no enumerable fields); `voice-audio.test.ts` (no logging or storage calls in the voice code) |
| Key absent from frontend | `voice-audio.test.ts` scans `apps/web/src` and the built `apps/web/dist` for the key name, the provider host and `sk-` keys; `voice.spec.ts` checks the browser only talks to Plan Pal and the sign-in service; the live spec proves the key is sent by the server only |
| Max 30 seconds, bounded upload, supported media types | `wav.ts` + server tests: only 16 kHz mono PCM16 WAV, 0.25–30 s measured from the bytes, ≤ 1 MiB + 16 KiB, one `audio` part |
| Authenticated upload; Free never triggers provider calls | server tests: 401 before anything; off by default (503); not allowlisted (429) **before the body is read**; provider call count 0 |

## Test commands

```
npm run build
npm run typecheck
npm run lint
npm test
npx vitest run tests/foundation/transcription.test.ts --reporter=verbose
npx vitest run tests/foundation/voice-audio.test.ts --reporter=verbose
node --import tsx docs/evidence/dc020/outcome-demo.ts
npm run test:e2e          # voice-live.spec.ts needs DATABASE_URL (CI); skipped locally without it
```

The actual results are in the `*.log` files and `verification.json` (written by `collect-evidence.ps1`), in the CI run for the PR, and in `sandbox-precheck-2026-12-15.md` (including mutation checks).

## Shared decisions (to confirm with B)

1. Off by default, plus an owner allowlist, until entitlements and consent exist. Not allowed means `429 QUOTA_EXHAUSTED` (Free has zero funded voice).
2. The page checks readiness with an empty upload (503 off / 429 paid / 422 ready), so no contract change and no microphone prompt for Free accounts.
3. The only upload format is 16 kHz mono PCM16 WAV.
4. Synchronous 200 only (no 202 job).
5. The in-flight limit is per instance, in memory.
6. The entry point to `/voice` (nav link or mic button in Add task) is the shell owner's change.
7. `live-stack.ts` gains an optional `env` option and `logs()` (additive).

Full text: `docs/architecture/voice-transcription.md`.

## Limitations

- **Real provider and real devices:** not yet run (no funded key). The checklist is ready, and results will be recorded as they happen, never assumed.
- **Phones need https** (or `localhost` via USB port forwarding). A tunnel must be added to `ALLOWED_ORIGINS` and `DEV_ALLOWED_HOSTS` for the test.
- **Not built yet:** AI consent (DC-041) and plan entitlements and quota (DC-056/058). That is why voice is off by default and uses an allowlist.
- **In-flight limit:** in memory per API instance.
- **Content-Security-Policy:** any future CSP must allow `blob:` for the AudioWorklet module.
- **Transcript and messages:** the transcript is not stored by DC-020, only what the person saves as a task. Messages are English only.

## Handoff fields

| Field | Value |
|---|---|
| What changed | New transcription module + route, the voice page, a 413 → 422 mapping, 2 lines in RoutePage, an opt-in dev setting in vite.config, an additive option in live-stack |
| Contracts changed | No (`git diff origin/main -- packages/contracts db/migrations` is empty; logged as "Contracts and migrations unchanged") |
| Migration | None |
| New env vars | `TRANSCRIPTION_ENABLED` (default off), `TRANSCRIPTION_ALLOWED_OWNERS`; existing `OPENAI_API_KEY`, `OPENAI_TRANSCRIPTION_MODEL_ID` are now used when enabled; `DEV_ALLOWED_HOSTS` (dev server only) |
| New npm scripts | None |
| CI | No workflow change: the new unit tests run in `npm test`, the new e2e specs in `npm run test:e2e` (the live one uses the existing `DATABASE_URL`) |
| Risks | Turning voice on in an environment sends audio to the provider for listed owners. Keep it off until DC-041 and DC-056/058 land. |
| Follow-ups | Live provider + device checklist (needs a funded key); entry point to `/voice`; replace the allowlist with entitlements; shared in-flight limit |
