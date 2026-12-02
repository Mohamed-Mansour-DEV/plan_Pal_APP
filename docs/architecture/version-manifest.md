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
- Native Expo/React Native/EAS/OS SDK matrix: reserved for DC-035 and native tasks; not installed or certified by this slice.
- CI workflow and deliberate failing-test mechanism are implemented. GitHub Actions recorded the required red proof for commit `c80e5d6`; two later passing job URLs supplied by the independent reviewer are recorded in the [CI verification evidence](../evidence/dc001/ci-verification-2026-11-07.md). The latest review-fix commit still requires its own green run before merge.

Erny must update this manifest with actual tested results and source/build IDs before claiming the complete DC-001 outcome. This document does not grant publication or live provider spending authorization.

## DC-003 local dependency additions (8 November 2026)

Pinned jose 6.2.15, @fastify/cors 11.4.1 and @supabase/supabase-js 2.119.0 using npm registry metadata. Existing Node/Fastify/React/TypeScript versions are preserved. Clean install, compilation, lint and local identity boundary checks passed; actual managed-provider compatibility/recovery remains pending provider configuration and reviewer acceptance. No live provider access or model gate is claimed by this addition.
