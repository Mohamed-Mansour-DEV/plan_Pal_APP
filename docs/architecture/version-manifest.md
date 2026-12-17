# DC-001 Part A version manifest

Status: On 7 November 2026, a temporary clean checkout of commit `8227d04` passed locked install, build, typecheck, lint, 18 foundation tests, migration, seed, two real PostgreSQL integration tests and two real-browser E2E tests. On 8 November, the [review-fix verification](../evidence/dc001/review-fix-verification-2026-11-08.md) reproduced the README sequence from `.env` and passed a real idle-disconnect/recovery test. The full DC-001 outcome remains incomplete only where explicitly blocked or awaiting external evidence.

| Component | Exact selected version | Reason / validation boundary |
|---|---|---|
| Node.js | 24.21.0 | Existing LTS-major runtime; pinned in `.nvmrc`; tested locally, no system update performed |
| npm | 11.19.0 | Existing runtime package manager; `packageManager` and lockfile |
| TypeScript | 6.0.3 | Compatible with typescript-eslint 8.72.1's declared `<6.1.0` range; not an arbitrary upgrade to incompatible TypeScript 7 |
| Fastify | 5.12.8 | Single modular API; compiled and startup tested in Part A |
| React / React DOM | 19.3.1 | Matched exact pair |
| Vite | 8.3.5 | Declared Node requirement permits tested Node 24.21.0 |
| React Vite plugin | 6.2.1 | Declared Vite 8 peer range |
| OXC React transform | 0.156.0 | Within plugin's declared optional peer range |
| React Router DOM | 7.18.5 | Web router foundation only |
| TanStack React Query | 5.105.3 | Declared React 18/19 peer range; no fake API data |
| Vitest | 5.1.0 | Declared Node range includes Node 24 |
| Playwright Test | 1.65.0 | Exact pinned browser-test runner; two real Chrome foundation flows pass locally |
| ESLint / typescript-eslint | 10.14.0 / 8.72.1 | Matched declared peer ranges; local lint verification |
| PostgreSQL | 18.6 | Healthy local server; migration, seed and real integration checks passed on 7 November 2026 |
| PostgreSQL Docker image | `postgres:18.6-alpine3.24` | Tested digest `sha256:123b17998ccaf47e53b502e8c6a1e79afd8f579c6f3eec83c563da026f957395` |
| node-postgres (`pg`) | 8.23.1 | Exact API/database dependency; build, typecheck, lint and foundation tests pass |
| `@types/pg` | 8.23.1 | Exact TypeScript declarations paired with `pg` |
| GitHub checkout action | `3d3c42e5aac5ba805825da76410c181273ba90b1` | Exact commit for `actions/checkout` v7.0.1 |
| GitHub Node setup action | `949feb2413d6458794dcd2491c4babbbce0c15c1` | Exact commit for `actions/setup-node` v7.1.0 |

Other direct pins are in the root and workspace manifests. The generated lockfile fixes transitive versions; do not replace it with floating latest tags during handoff. See [Vite's runtime requirements](https://vite.dev/guide/) and [Fastify's validation interface](https://fastify.dev/docs/latest/Reference/Validation-and-Serialization/); exact package peer metadata was checked through npm before pinning.

## External settings — not verified by Part A

- PostgreSQL 18.6, `postgres:18.6-alpine3.24`, `pg` 8.23.1, the migration runner and seed are selected, implemented and locally execution-verified. Production infrastructure, backups and high availability are separate deployment work.
- Supabase issuer/JWKS and actual identity integration: not configured; later identity task remains separate.
- Candidate `OPENAI_MODEL_ID=gpt-6.1-sol` and `OPENAI_TRANSCRIPTION_MODEL_ID=gpt-transcribe` follow current official OpenAI documentation. They remain **NOT LIVE VERIFIED** until the guarded evaluation passes with funded project access. No live-call result is fabricated.
- Native Expo/React Native/EAS/OS SDK matrix: DC-035 pins the Expo SDK 58 stack (see the DC-035 section below). Supported OS versions, physical-device results and signed builds are not certified yet.
- CI workflow and deliberate failing-test mechanism are implemented. GitHub Actions recorded the required red proof for commit `c80e5d6`; two later passing job URLs supplied by the independent reviewer are recorded in the [CI verification evidence](../evidence/dc001/ci-verification-2026-11-07.md). The latest review-fix commit still requires its own green run before merge.

Erny must update this manifest with actual tested results and source/build IDs before claiming the complete DC-001 outcome. This document does not grant publication or live provider spending authorization.

## DC-003 local dependency additions (8 November 2026)

Pinned jose 6.2.15, @fastify/cors 11.4.1 and @supabase/supabase-js 2.119.0 using npm registry metadata. Existing Node/Fastify/React/TypeScript versions are preserved. Clean install, compilation, lint and local identity boundary checks passed; actual managed-provider compatibility/recovery remains pending provider configuration and reviewer acceptance. No live provider access or model gate is claimed by this addition.

## DC-035 native dependency manifest (16 December 2026)

`apps/mobile` is a separate npm project with its own `package-lock.json`, not a root workspace: React Native 0.88.2 requires React 19.3.0 and `apps/web` pins React 19.3.1. Versions come from the Expo SDK 58 `bundledNativeModules.json` and npm registry metadata. All are exact.

| Package | Version | Role |
| --- | --- | --- |
| expo | 58.1.3 | SDK, CLI, config, prebuild, export |
| react-native | 0.88.2 | Native runtime (Hermes) |
| react / react-dom | 19.3.0 / 19.3.0 | React for React Native; react-dom is a required peer of Expo Router tooling and is not imported by app code |
| expo-router | 58.1.0 | File-based native stack and tab navigation |
| expo-dev-client | 58.0.23 | Development builds |
| react-native-safe-area-context | 5.11.1 | Safe areas |
| react-native-screens | 4.31.0 | Native screen containers |
| @expo/metro-runtime, expo-constants, expo-linking, expo-status-bar, expo-system-ui, expo-font | 58.0.19, 58.0.16, 58.0.17, 58.0.6, 58.0.7, 58.0.12 | Router peers, build info, deep links, status bar, system appearance, icon fonts |
| @expo/vector-icons | 15.1.1 | One outline icon family (Ionicons outline) |
| jest 30.5.2, jest-expo 58.0.16, @react-native/jest-preset 0.88.2, @testing-library/react-native 14.1.1, test-renderer 1.3.3 | dev | Native unit and navigation tests (iOS and Android presets) |
| typescript 6.0.3, @types/react 19.3.4, @types/jest 30.0.0, @types/node 24.19.2 | dev | Type checking |
| expo-secure-store | 58.0.4 | DC-036: Keychain/Keystore session storage (Expo SDK 58 bundled version, via `npx expo install`) |
| @supabase/supabase-js | 2.119.0 | DC-036: same identity client version as `apps/web` |
| react-native-url-polyfill | 4.0.0 | DC-036: WHATWG `URL` for supabase-js on React Native (pure JS, no native code) |

`npx expo install --check` and expo-doctor 1.21.9 (20/20 checks) passed on Windows. Android development-build compilation, iOS project generation and builds, physical devices, EAS projects and signing are not verified by DC-035; see `docs/evidence/dc035/handoff.md`.
