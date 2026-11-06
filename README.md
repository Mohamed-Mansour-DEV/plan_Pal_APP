# Plan Pal — DC-001 shared foundation, Part A

**Partial handoff to Erny. DC-001 is not complete.** This branch implements the web/API workspace and local quality commands. PostgreSQL, migration/seed, infrastructure and CI are still assigned to the continuation described in [the handoff](docs/evidence/dc001/part-a-handoff.md).

## Requirements

Tested runtime: Node.js **24.21.0**, npm **11.19.0**. Use `.nvmrc` or your existing Node version manager. All direct dependencies are exact versions; commit and retain `package-lock.json`. The [version manifest](docs/architecture/version-manifest.md) records the compatibility decisions and unverified external dependencies.

## Install and start

```powershell
npm ci
Copy-Item .env.example .env
npm run dev
```

On macOS/Linux copy with `cp .env.example .env`. Web: `http://127.0.0.1:5173`. API liveness: `http://127.0.0.1:3001/health/live`.

The web application is a buildable entry point with React Router and TanStack Query providers. It does not claim implemented task screens or finalized design. The API has real liveness/error handling but no task/auth/provider services. It makes no database/provider requests. `/health/ready` intentionally returns **503** until Erny wires real dependency readiness.

The API reads `.env` through Node at root startup. Missing/invalid `NODE_ENV`, `API_HOST` or `API_PORT` stops the process with variable names only. Secrets and malformed values are not printed. Database/auth/provider settings are intentionally blank and unused by Part A. Never put secrets or model IDs in `VITE_*` variables.

## Commands implemented by Part A

```powershell
npm run build
npm run typecheck
npm run lint
npm test
npm run test:startup
npm run start:api
```

`npm test` rebuilds the API first and runs only the DC-001 foundation checks. The startup tests launch the **built API process** on a loopback port and verify real HTTP responses, safe missing-env failure and shutdown. This is not proof of database, provider, native or complete-product operation.

## Commands Erny must finish

```text
npm run db:migrate
npm run db:seed
npm run test:integration
npm run test:e2e
```

These commands currently exit **2** with an explicit `NOT IMPLEMENTED` message. They are visible handoff points, not passing placeholder tests. Erny must replace them with real commands, integrate PostgreSQL/Docker and add the GitHub Actions workflow and failing-test CI proof. Do not mark DC-001 Done until all original acceptance criteria pass together.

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

Only `apps/api` and `apps/web` are executable npm workspaces in this part. The other directories are clearly reserved for their assigned tickets; no empty package is advertised as a working native client or worker.

Follow the supplied Execution Blueprint Sections 3–8 and its latest appended requirements. [Source review](docs/architecture/source-review.md) records all seven supplied files and the difference between the modular API baseline and the GitHub issue's gateway/service wording. No independent microservices or push-notification feature is introduced.
