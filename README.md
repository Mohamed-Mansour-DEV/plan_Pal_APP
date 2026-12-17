# Plan Pal — DC-001 shared foundation

**Erny's continuation is in progress; DC-001 is not complete yet.** This branch implements the web/API workspace, PostgreSQL connection and readiness logic, versioned migrations, an idempotent seed command, database integration tests and real-browser foundation tests. Local Docker/PostgreSQL, Chrome E2E and a complete temporary clean-checkout acceptance passed on 7 November 2026. Live provider/model evidence remains a release blocker.

## Requirements

Tested runtime: Node.js **24.21.0**, npm **11.19.0**. Use `.nvmrc` or your existing Node version manager. All direct dependencies are exact versions; commit and retain `package-lock.json`. The [version manifest](docs/architecture/version-manifest.md) records the compatibility decisions and unverified external dependencies.

## Install dependencies

```powershell
npm ci
Copy-Item .env.example .env
```

On macOS/Linux copy with `cp .env.example .env`.

## Start PostgreSQL and prepare the database

Install and start Docker Desktop, then run these commands from the repository root:

```powershell
docker compose up -d postgres
docker compose ps
npm run db:migrate
npm run db:seed
npm run test:integration
npm run test:e2e
```

The Compose service binds PostgreSQL only to `127.0.0.1:5432` and persists local data in the `planpal-postgres-data` volume. `db:migrate`, `db:seed` and `test:integration` all load the repository-root `.env` when it exists, while CI and shell-provided environment variables remain supported. The migration runner records each migration and checksum in `schema_migrations`; it rejects a changed migration that has already been applied. The seed is synthetic and safe to run repeatedly.

## Start the application

```powershell
npm run dev
```

Web: `http://127.0.0.1:5173`. API liveness: `http://127.0.0.1:3001/health/live`. API readiness: `http://127.0.0.1:3001/health/ready`.

The web application is a buildable entry point with React Router and TanStack Query providers. It does not claim implemented task screens or finalized design. The API has real liveness/error handling and checks PostgreSQL for readiness, but it has no task/auth/provider services yet. `/health/ready` returns **200** only when the database responds; otherwise it safely returns **503**.

The API and database maintenance commands read `.env` through Node from the repository root. Missing/invalid `NODE_ENV`, `API_HOST`, `API_PORT` or `DATABASE_URL` stops API startup with variable names only. Database command failures and background pool failures are reported without connection details or credentials. A failed readiness check returns **503** instead of crashing the API. Auth/provider settings remain unverified. Never put secrets or model IDs in `VITE_*` variables.

## Implemented commands

```powershell
npm run build
npm run typecheck
npm run lint
npm test
npm run test:startup
npm run start:api
npm run db:migrate
npm run db:seed
npm run test:integration
```

`npm test` rebuilds the API first and runs only the DC-001 foundation checks. The startup tests launch the **built API process** on a loopback port and verify real HTTP responses, safe missing-env failure and shutdown. This is not proof of database, provider, native or complete-product operation.

## Verification commands

```powershell
npm run test:intentional-failure # expected to exit nonzero; CI proof only
npm run verify:models            # requires funded access and explicit approval
npm run verify:dc001             # clean-checkout repository acceptance
```

Normal CI runs locked install, build, typecheck, lint, foundation tests, migrations, seed, PostgreSQL integration tests and Chromium E2E tests; it never spends AI credits. The deliberate failure was recorded in the [CI verification evidence](docs/evidence/dc001/ci-verification-2026-11-07.md). The separate live model workflow is manually dispatched and requires both the `OPENAI_API_KEY` repository secret and the exact `I_APPROVE` confirmation. Do not mark DC-001 Done until the latest review-fix commit is green, reviewer approval is recorded, live model evaluation passes (or its external blocker is formally accepted), and final acceptance evidence is updated.

The [simulated OpenAI API setup](docs/evidence/dc001/simulated-openai-api-setup.md) defines placeholder ownership, access and budget roles for mock development. It creates no account, credential, funding or live usage and must not be reported as live verification.

## Canonical structure

```text
apps/api/src/modules/{identity,profile,tasks,classification,scheduling,commands}
apps/web/src/{components,features,styles}
apps/mobile/{app,src/components,src/features}
apps/workers/src
packages/{contracts,domain,design-tokens}
db/migrations
tests/{foundation,integration,e2e,evaluation}
docs/{architecture,design,evidence,runbooks}
infra
```

The executable application workspaces are `apps/api` and `apps/web`. DC-002 adds the `packages/contracts` asset workspace. Remaining reserved directories are not working native clients or workers.

Follow the supplied Execution Blueprint Sections 3–8 and its latest appended requirements. [Source review](docs/architecture/source-review.md) records all seven supplied files and the difference between the modular API baseline and the GitHub issue's gateway/service wording. No independent microservices or push-notification feature is introduced.

## DC-002 contract package

The contracts workspace adds the source-backed JSON Schemas/OpenAPI, synthetic fixtures, migration 002 and acceptance checks. Run npm run contracts:check and npm run test:contracts. With a loopback test DATABASE_URL configured, npm run test:contracts:db creates and removes its own isolated database through the shared runner. npm run verify:contracts verifies a fresh Git checkout and saves evidence. See docs/evidence/dc002/handoff.md for scope and reviewer acceptance. No product endpoint is implemented by this contract ticket.

## DC-046 large-data access
Owner-first indexes (migration 007), pool bounds, owner routing, retention (`npm run jobs:retention`) and an owner move rehearsal. Run `npm run test:scale:db` (loopback `DATABASE_URL`) and `npm run measure:dc046` (about 2.8M tasks, takes about an hour). Design: docs/architecture/dc046-data-access.md; runbook: docs/runbooks/data-growth-and-migration.md; evidence: docs/evidence/dc046/handoff.md. No target-scale claim is made.
